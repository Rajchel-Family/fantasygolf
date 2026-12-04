import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openDb } from '../lib/db.js';
import { createFeed, readLeaderboard, readEarnings } from '../lib/feed.js';
import { splitByPlace, leaderboardMoney, matchEvent } from '../lib/payouts.js';
import { parsePayoutTable } from '../lib/parse.js';
import { currentTournament } from '../public/board.js';
import { ranks } from '../public/live.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const heroTable = parsePayoutTable(readFileSync(new URL('../events/hero-world-challenge-payouts-2025.txt', import.meta.url), 'utf8')).amounts;

// Shaped like the published Slash Golf API description.
const row = (name, position, { status = 'active', total = '-1' } = {}) => {
  const [firstName, ...rest] = name.split(' ');
  return { playerId: name, firstName, lastName: rest.join(' '), position, status, total, roundComplete: false };
};
const board = (status, rows) => ({ status, roundId: { $numberInt: '1' }, roundStatus: status, leaderboardRows: rows });
const schedule = {
  schedule: [{ tournId: '478', name: 'Hero World Challenge', purse: { $numberInt: '5000000' },
    date: { start: { $date: { $numberLong: String(Date.parse('2026-12-03T00:00:00Z')) } }, end: '2026-12-06T00:00:00Z' } }],
};

test('payout table reads common formats and rejects mistakes', () => {
  assert.equal(heroTable.length, 20);
  assert.equal(heroTable.reduce((a, b) => a + b, 0), 5_000_000);
  assert.deepEqual(parsePayoutTable('1000000\n2nd, 450,000\n3 $300,000.00').amounts, [1000000, 450000, 300000]);
  assert.match(parsePayoutTable('1st $5\n2nd $10').error, /highest to lowest/);
  assert.match(parsePayoutTable('first place').error, /Could not read/);
});

test('tied golfers split the places they cover, and cut golfers get nothing', () => {
  const players = [1, 2, 3, 4, 4].map((place) => ({ place, out: false, amateur: false }));
  players.push({ place: null, out: true, amateur: false });
  assert.deepEqual(splitByPlace(players, heroTable), [1000000, 450000, 300000, 237500, 237500, 0]);
});

test('leaderboard is read, and money is labelled by where it came from', () => {
  const live = readLeaderboard(board('In Progress', [row('A One', '1'), row('B Two', '-', { status: 'cut' })]));
  assert.equal(live.state, 'in');
  assert.equal(live.statusText, 'Round 1 - In Progress');
  assert.equal(live.players[1].out, true);
  assert.equal(live.players[1].position, 'CUT');
  assert.equal(live.players[0].toPar, '-1');
  const withPurse = { ...live, purse: 5000000 };
  assert.deepEqual(leaderboardMoney(withPurse, []), { source: 'estimate', amounts: [900000, 0] });
  assert.equal(leaderboardMoney(withPurse, heroTable).source, 'table');
  const done = readLeaderboard(board('Official', [row('A One', '1')]));
  done.players[0].earnings = readEarnings({ leaderboard: [{ playerId: 'A One', earnings: { $numberInt: '4500000' } }] }).get('A One');
  assert.deepEqual(leaderboardMoney(done, heroTable), { source: 'official', amounts: [4500000] });
  assert.throws(() => readLeaderboard({ message: 'nope' }), /Unexpected/);
});

test('events are matched by name only when the match is clear', () => {
  const events = [{ id: '1', name: 'the Memorial Tournament pres. by Workday' }, { id: '2', name: 'ISCO Championship' }, { id: '3', name: 'The Open' }];
  assert.equal(matchEvent('the Memorial Tournament', events).id, '1');
  assert.equal(matchEvent('The Open Championship', events).id, '3');
  assert.equal(matchEvent('Championship', [...events, { id: '4', name: 'PGA Championship' }]), null);
  assert.equal(matchEvent('Masters Tournament', events), null);
});

test('requests are saved, capped, and sent with the key', async () => {
  let clock = Date.parse('2026-12-03T18:00:00Z');
  const sent = [];
  let broken = false;
  const db = openDb(':memory:');
  const make = (limit) => createFeed({ db, key: 'test-key', limit, now: () => clock, fetchJson: async (url, headers) => {
    sent.push(url);
    assert.equal(headers['x-rapidapi-key'], 'test-key');
    if (broken) throw new Error('down');
    return url.includes('/schedule') ? schedule : board('In Progress', [row('A One', '1')]);
  } });
  const feed = make(3);
  assert.deepEqual((await feed.events('2026-12-04T12:00:00Z')).map((e) => e.id), ['2026-478']);
  await Promise.all([feed.leaderboard('2026-478'), feed.leaderboard('2026-478')]);
  assert.equal(sent.length, 2, 'one schedule and one leaderboard request');
  await make(3).leaderboard('2026-478'); // as after a restart
  assert.equal(sent.length, 2);
  clock += 21 * 60_000;
  broken = true;
  const old = await feed.leaderboard('2026-478');
  assert.equal(old.fetchedAt, '2026-12-03T18:00:00.000Z', 'the last good answer is kept');
  assert.equal(sent.length, 3);
  await feed.leaderboard('2026-478');
  assert.equal(sent.length, 3, 'a failure is not retried at once');
  clock += 60 * 60_000;
  await feed.leaderboard('2026-478');
  assert.equal(sent.length, 3, 'nothing is sent past the cap');
  assert.equal(feed.usage().used, 3);
  await assert.rejects(feed.leaderboard('../x'));
  await assert.rejects(createFeed({ db: openDb(':memory:') }).events('2026-12-04T12:00:00Z'), /GOLF_API_KEY/);
});

test('a league saved before the live feed gains the new columns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'golf-'));
  const path = join(dir, 'league.db');
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE tournaments (id INTEGER PRIMARY KEY, name TEXT NOT NULL, course TEXT NOT NULL DEFAULT '', lock_at TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0, is_final INTEGER NOT NULL DEFAULT 0)");
  old.exec("INSERT INTO tournaments (name, lock_at) VALUES ('Kept', '2027-01-01T00:00:00Z')");
  old.close();
  openDb(path).close();
  const db = openDb(path);
  assert.deepEqual({ ...db.prepare('SELECT name, feed_id, payout_table FROM tournaments').get() }, { name: 'Kept', feed_id: null, payout_table: null });
  db.close();
  rmSync(dir, { recursive: true });
});

test('live scores, hidden picks, and loading results', async (t) => {
  let clock = Date.parse('2026-12-03T18:00:00Z');
  let status = 'In Progress';
  const names = ['Alpha Ace', 'Bravo Birdie', 'Charlie Chip', 'Delta Draw', 'Echo Eagle'];
  const fetchJson = async (url) => {
    if (url.includes('/schedule')) return schedule;
    if (url.includes('/earnings')) return { leaderboard: [] }; // not published yet
    return board(status, names.slice(0, 4).map((n, i) => row(n, String(i + 1))));
  };
  const { server } = createApp({ dbPath: ':memory:', setupCode: 'S', now: () => clock, feedOptions: { key: 'test-key', fetchJson } });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  let cookie = '';
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
  await call('/api/setup', 'POST', { setupCode: 'S', leagueName: 'L', ownerName: 'O', teamName: 'T', username: 'user1', password: 'test-password-1' });
  const { id } = (await call('/api/admin/tournaments', 'POST', { name: 'Hero World Challenge', lockAt: '2026-12-04T12:00:00Z', stage: 0 })).data;
  const boss = cookie;
  const { inviteCode } = (await call('/api/state')).data.league;
  cookie = '';
  await call('/api/join', 'POST', { inviteCode, ownerName: 'P', teamName: 'Other', username: 'user2', password: 'test-password-1' });
  const rival = cookie;
  cookie = boss;
  await call(`/api/admin/tournaments/${id}/field`, 'PUT', { text: names.map((n) => `${n}, 20`).join('\n') });
  const { field } = (await call(`/api/tournaments/${id}`)).data;
  const picks = ['Alpha Ace', 'Bravo Birdie', 'Charlie Chip', 'Echo Eagle'].map((n) => field.find((g) => g.name === n).golferId);
  await call(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: picks });

  let live = (await call(`/api/tournaments/${id}/live`)).data;
  assert.equal(live.available, true);
  assert.equal(live.locked, false);
  assert.ok(live.teams.find((x) => x.teamName === 'T').money > 0, 'your own projection shows before the lock');
  const asOther = live.teams.find((x) => x.teamName === 'Other');
  assert.deepEqual([asOther.hidden, asOther.golfers, asOther.money], [true, [], null], 'rivals stay hidden before the lock');
  assert.equal(live.players.filter((p) => p.mine).length, 3);
  assert.equal((await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).status, 409);

  // The rival picks too; nothing of it may reach the first team before the lock.
  cookie = rival;
  await call(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: picks });
  cookie = boss;
  const hidden = (await call(`/api/tournaments/${id}/live`)).data.teams.find((x) => x.teamName === 'Other');
  assert.deepEqual([hidden.golfers, hidden.money], [[], null]);

  clock = Date.parse('2026-12-04T13:00:00Z');
  await call(`/api/admin/tournaments/${id}/payout-table`, 'PUT', { text: '1000\n500\n300\n200' });
  live = (await call(`/api/tournaments/${id}/live`)).data;
  assert.deepEqual(live.teams.map((x) => [x.hidden, x.money]), [[false, 1800], [false, 1800]]);
  assert.match((await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).data.error, /finished/);

  status = 'Official';
  clock = Date.parse('2026-12-07T00:00:00Z');
  const loaded = (await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).data;
  assert.equal(loaded.warnings.length, 1);
  assert.equal((await call('/api/standings')).data.moneyList[0].money, 0, 'loading alone posts nothing');
  assert.equal((await call(`/api/admin/tournaments/${id}/results`, 'PUT', { text: loaded.text })).status, 200);
  assert.equal((await call('/api/standings')).data.moneyList[0].money, 1800);

  await call(`/api/admin/tournaments/${id}/reopen`, 'POST', {});
  await call(`/api/admin/tournaments/${id}/feed`, 'PUT', { eventId: '' });
  assert.equal((await call(`/api/tournaments/${id}/live`)).data.available, false);
  assert.equal((await call(`/api/admin/tournaments/${id}/feed`, 'PUT', { eventId: 'http://x' })).status, 400);
});

test('the leaderboard page opens on the right tournament', () => {
  const now = Date.parse('2027-03-12T12:00:00Z');
  const t = (id, lockAt, isFinal = false) => ({ id, lockAt, isFinal });
  const played = t(1, '2027-02-18T00:00:00Z', true);
  const playing = t(2, '2027-03-11T12:00:00Z');
  const next = t(3, '2027-03-18T11:00:00Z');
  const later = t(4, '2027-04-08T11:00:00Z');
  assert.equal(currentTournament([later, next, playing, played], now).id, 2, 'in play beats next week');
  assert.equal(currentTournament([played, next, later], now).id, 3);
  assert.equal(currentTournament([played, later], now).id, 1);
  assert.equal(currentTournament([later], now).id, 4);
  assert.equal(currentTournament([], now), undefined);
});

test('teams with equal projected money share a place', () => {
  assert.deepEqual(ranks([{ money: 9 }, { money: 5 }, { money: 5 }, { money: 1 }]), ['1', 'T2', 'T2', '4']);
});
