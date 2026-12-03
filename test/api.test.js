import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, databasePath } from '../server.js';

test('Railway refuses to run without a volume for the data', () => {
  assert.throws(() => databasePath({ RAILWAY_ENVIRONMENT_ID: 'x' }), /volume/);
  assert.equal(databasePath({ RAILWAY_ENVIRONMENT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: '/data' }), '/data/league.db');
  assert.match(databasePath({}), /data\/league\.db$/);
});

test('a season from setup to money list', async (t) => {
  let clock = Date.parse('2027-01-01T00:00:00Z');
  const { server } = createApp({ dbPath: ':memory:', setupCode: 'SETUP123', now: () => clock });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', body, headers = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      });
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: res.status, data: await res.json() };
    };
  };
  const boss = client();
  const rival = client();
  const account = (n) => ({ username: `user${n}`, ownerName: `Owner ${n}`, teamName: `Team ${n}`, password: 'test-password-1' });

  assert.equal((await boss('/api/setup', 'POST', { ...account(1), leagueName: 'L', setupCode: 'WRONG' })).status, 403);
  assert.equal((await boss('/api/setup', 'POST', { ...account(1), leagueName: 'L', setupCode: 'setup123' })).status, 200);
  const { inviteCode } = (await boss('/api/state')).data.league;
  assert.equal((await rival('/api/join', 'POST', { ...account(2), inviteCode: 'NOPE' })).status, 403);
  assert.equal((await rival('/api/join', 'POST', { ...account(2), inviteCode })).status, 200);
  assert.equal((await rival('/api/state')).data.league.inviteCode, undefined);
  assert.equal((await rival('/api/admin/members')).status, 403);
  assert.equal((await client()('/api/standings')).status, 401);
  assert.equal((await boss('/api/admin/invite-code', 'POST', {}, { origin: 'https://evil.example' })).status, 403);

  const events = (await boss('/api/tournaments')).data;
  assert.equal(events.filter((e) => e.stage === 0).length, 12);
  assert.equal(events.filter((e) => e.stage > 0).length, 3);
  const id = events[0].id;
  assert.equal((await boss(`/api/admin/tournaments/${id}/field`, 'PUT', { useAll: true })).status, 200);
  const { field } = (await boss(`/api/tournaments/${id}`)).data;
  const cheap = field.slice(-4).map((g) => g.golferId);
  const pricey = field.slice(0, 4).map((g) => g.golferId);
  assert.equal((await boss(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: pricey })).status, 400);
  assert.equal((await boss(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: cheap })).status, 200);
  assert.equal((await rival(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: cheap })).status, 200);

  const before = (await rival(`/api/tournaments/${id}`)).data;
  assert.equal(before.entries, null, 'picks stay hidden before the lock');
  const text = `${field.at(-1).name}  $1,000,000`;
  assert.equal((await boss(`/api/admin/tournaments/${id}/results`, 'PUT', { text })).status, 409);

  clock = Date.parse(events[0].lockAt) + 1000;
  assert.equal((await rival(`/api/tournaments/${id}/lineup`, 'PUT', { golferIds: cheap })).status, 409);
  assert.equal((await rival(`/api/tournaments/${id}`)).data.entries.length, 2);
  assert.equal((await boss(`/api/admin/tournaments/${id}/results`, 'PUT', { text })).status, 200);
  const table = (await rival('/api/standings')).data;
  assert.deepEqual(table.moneyList.map((r) => r.money), [1000000, 1000000]);

  await boss(`/api/admin/tournaments/${id}/reopen`, 'POST', {});
  assert.equal((await rival('/api/standings')).data.moneyList[0].money, 0);

  const members = (await boss('/api/admin/members')).data;
  const other = members.find((m) => m.username === 'user2');
  const { temporary } = (await boss(`/api/admin/members/${other.id}/reset-password`, 'POST', {})).data;
  assert.equal((await rival('/api/standings')).status, 401);
  assert.equal((await rival('/api/login', 'POST', { username: 'user2', password: temporary })).status, 200);
});
