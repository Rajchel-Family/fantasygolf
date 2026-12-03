import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openDb } from '../lib/db.js';
import { createFeed, readLeaderboard } from '../lib/feed.js';
import { splitByPlace, leaderboardMoney, matchEvent } from '../lib/payouts.js';
import { parsePayoutTable } from '../lib/parse.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const heroTable = parsePayoutTable(readFileSync(new URL('../events/hero-world-challenge-payouts-2025.txt', import.meta.url), 'utf8')).amounts;

// Same shape as ESPN's answers, trimmed to what the app reads.
const competitor = (name, position, order, { earnings = 0, type = 'STATUS_IN_PROGRESS', state = 'in', toPar = '-1' } = {}) => ({
  athlete: { displayName: name }, sortOrder: order, earnings,
  status: { type: { name: type, state, shortDetail: type === 'STATUS_CUT' ? 'CUT' : '' }, position: { displayName: position }, displayThru: '13' },
  statistics: [{ name: 'scoreToPar', displayValue: toPar }],
});
const board = (state, competitors) => ({
  events: [{ id: '900', name: 'Hero World Challenge', purse: 5000000, competitions: [{ status: { type: { state, detail: state === 'post' ? 'Final' : 'Round 1 - In Progress' } }, competitors }] }],
});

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
  const live = readLeaderboard(board('in', [competitor('A One', '1', 1), competitor('B Two', '-', 2, { type: 'STATUS_CUT' })]));
  assert.equal(live.players[1].out, true);
  assert.equal(live.players[1].position, 'CUT');
  assert.equal(live.players[0].toPar, '-1');
  assert.deepEqual(leaderboardMoney(live, []), { source: 'estimate', amounts: [900000, 0] });
  assert.equal(leaderboardMoney(live, heroTable).source, 'table');
  const done = readLeaderboard(board('post', [competitor('A One', '1', 1, { earnings: 4500000 })]));
  assert.deepEqual(leaderboardMoney(done, heroTable), { source: 'official', amounts: [4500000] });
});

test('events are matched by name only when the match is clear', () => {
  const events = [{ id: '1', name: 'the Memorial Tournament pres. by Workday' }, { id: '2', name: 'ISCO Championship' }, { id: '3', name: 'The Open' }];
  assert.equal(matchEvent('the Memorial Tournament', events).id, '1');
  assert.equal(matchEvent('The Open Championship', events).id, '3');
  assert.equal(matchEvent('Championship', [...events, { id: '4', name: 'PGA Championship' }]), null);
  assert.equal(matchEvent('Masters Tournament', events), null);
});

test('the feed reuses answers and keeps the last good one if ESPN fails', async () => {
  let clock = 0;
  let calls = 0;
  let broken = false;
  const feed = createFeed({ now: () => clock, fetchJson: async () => { calls++; if (broken) throw new Error('down'); return board('in', []); } });
  await Promise.all([feed.leaderboard('900'), feed.leaderboard('900')]);
  await feed.leaderboard('900');
  assert.equal(calls, 1);
  broken = true;
  clock = 120_000;
  const old = await feed.leaderboard('900');
  assert.equal(old.fetchedAt, new Date(0).toISOString());
  await assert.rejects(feed.leaderboard('901'));
  await assert.rejects(feed.leaderboard('../x'));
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
  assert.deepEqual({ ...db.prepare('SELECT name, espn_id, payout_table FROM tournaments').get() }, { name: 'Kept', espn_id: null, payout_table: null });
  db.close();
  rmSync(dir, { recursive: true });
});

test('live scores, hidden picks, and loading results', async (t) => {
  let clock = Date.parse('2026-12-03T18:00:00Z');
  let state = 'in';
  const names = ['Alpha Ace', 'Bravo Birdie', 'Charlie Chip', 'Delta Draw', 'Echo Eagle'];
  const feed = createFeed({
    now: () => clock,
    fetchJson: async (url) => (url.includes('scoreboard')
      ? { events: [{ id: '900', name: 'Hero World Challenge', date: '2026-12-03T05:00Z' }] }
      : board(state, names.slice(0, 4).map((n, i) => competitor(n, String(i + 1), i + 1, { state })))),
  });
  const { server } = createApp({ dbPath: ':memory:', setupCode: 'S', now: () => clock, feed });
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
  await call(`/api/admin/tournaments/${id}/field`, 'PUT', { text: names.map((n) => `${n}, 20`).join('\n') });
  const { field } = (await call(`/api/tournaments/${id}`)).data;
  const picks = ['Alpha Ace', 'Bravo Birdie', 'Charlie Chip', 'Echo Eagle'].map((n) => field.find((g) => g.name === n).golferId);
  await call(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: picks });

  let live = (await call(`/api/tournaments/${id}/live`)).data;
  assert.equal(live.available, true);
  assert.equal(live.teams, null, 'team totals stay hidden before the lock');
  assert.equal(live.players.filter((p) => p.mine).length, 3);
  assert.equal((await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).status, 409);

  clock = Date.parse('2026-12-04T13:00:00Z');
  await call(`/api/admin/tournaments/${id}/payout-table`, 'PUT', { text: '1000\n500\n300\n200' });
  live = (await call(`/api/tournaments/${id}/live`)).data;
  assert.equal(live.teams[0].money, 1800);
  assert.match((await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).data.error, /finished/);

  state = 'post';
  clock = Date.parse('2026-12-07T00:00:00Z');
  const loaded = (await call(`/api/admin/tournaments/${id}/feed-results`, 'POST', {})).data;
  assert.equal(loaded.warnings.length, 1);
  assert.equal((await call('/api/standings')).data.moneyList[0].money, 0, 'loading alone posts nothing');
  assert.equal((await call(`/api/admin/tournaments/${id}/results`, 'PUT', { text: loaded.text })).status, 200);
  assert.equal((await call('/api/standings')).data.moneyList[0].money, 1800);

  await call(`/api/admin/tournaments/${id}/reopen`, 'POST', {});
  await call(`/api/admin/tournaments/${id}/feed`, 'PUT', { espnId: '' });
  assert.equal((await call(`/api/tournaments/${id}/live`)).data.available, false);
  assert.equal((await call(`/api/admin/tournaments/${id}/feed`, 'PUT', { espnId: 'http://x' })).status, 400);
});
