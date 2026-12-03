import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standings, eligibilityProblem, lineupProblem } from '../lib/rules.js';
import { parseField, parseResults } from '../lib/parse.js';

const league = { playoffTeams: 4, advanceAfter1: 3, advanceAfter2: 2, championBy: 'final_event', salaryCap: 100, rosterSize: 4 };
const teams = [1, 2, 3, 4, 5].map((id) => ({ id, teamName: `T${id}`, ownerName: `O${id}` }));
const events = (finals) => [0, 0, 1, 2, 3].map((stage, i) => ({ id: i + 1, stage, isFinal: finals > i }));
const earnings = (rows) => new Map(rows.flatMap((weeks, t) => weeks.map((money, e) => [`${t + 1}:${e + 1}`, money])));
//                       reg  reg  p1  p2  p3
const season = earnings([[500, 500, 10, 10, 50],
                         [400, 400, 90, 10, 60],
                         [300, 300, 50, 80, 55],
                         [200, 200, 70, 70, 0],
                         [100, 100, 999, 999, 999]]);
const ids = (rows) => rows.map((r) => r.id);

test('money list ranks teams and holds playoffs until the regular season ends', () => {
  const t = standings(teams, events(1), season, league);
  assert.deepEqual(ids(t.moneyList), [1, 2, 3, 4, 5]);
  assert.equal(t.moneyList[0].money, 500);
  assert.equal(t.regularComplete, false);
  assert.equal(t.rounds[0].teams, null);
  assert.match(eligibilityProblem(t, 1, 1), /regular season/);
  assert.equal(eligibilityProblem(t, 0, 5), null);
});

test('top teams qualify and playoff money starts at zero', () => {
  const t = standings(teams, events(2), season, league);
  assert.deepEqual(ids(t.rounds[0].teams), [1, 2, 3, 4]);
  assert.ok(t.rounds[0].teams.every((r) => r.total === 0));
  assert.match(eligibilityProblem(t, 1, 5), /not in this playoff/);
  assert.match(eligibilityProblem(t, 2, 1), /previous playoff/);
});

test('field shrinks after each event and the final week decides', () => {
  const t = standings(teams, events(5), season, league);
  assert.deepEqual(ids(t.rounds[1].teams).sort(), [2, 3, 4]);
  assert.deepEqual(ids(t.rounds[2].teams).sort(), [3, 4]);
  assert.equal(t.champion.id, 3);
  assert.equal(t.moneyList[0].money, 1000, 'playoff money stays off the money list');
});

test('champion can be decided on total playoff money', () => {
  const rows = earnings([[5, 5, 0, 0, 0], [4, 4, 0, 0, 0], [3, 3, 100, 100, 1], [2, 2, 10, 10, 50]]);
  assert.equal(standings(teams, events(5), rows, league).champion.id, 4);
  assert.equal(standings(teams, events(5), rows, { ...league, championBy: 'playoff_total' }).champion.id, 3);
});

test('ties go to the better regular season finish', () => {
  const rows = earnings([[5, 5, 0, 0, 0], [4, 4, 0, 0, 0], [3, 3, 0, 0, 0], [2, 2, 0, 0, 0]]);
  const t = standings(teams, events(5), rows, league);
  assert.deepEqual(ids(t.rounds[1].teams), [1, 2, 3]);
  assert.equal(t.champion.id, 1);
});

test('lineup rules', () => {
  const field = new Map([[1, 40], [2, 30], [3, 20], [4, 10], [5, 50]]);
  assert.equal(lineupProblem([1, 2, 3, 4], field, league), null);
  assert.match(lineupProblem([1, 2, 3], field, league), /exactly 4/);
  assert.match(lineupProblem([1, 1, 3, 4], field, league), /once/);
  assert.match(lineupProblem([1, 2, 3, 9], field, league), /not in this field/);
  assert.match(lineupProblem([5, 1, 2, 3], field, league), /over the \$100 cap/);
});

test('field text accepts common formats', () => {
  const r = parseField('Scottie Scheffler, 46\nRory McIlroy\t$39\nLudvig Åberg 29\nTom Kim\nBig Price, 9,500');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.rows.map((x) => [x.name, x.price]),
    [['Scottie Scheffler', 46], ['Rory McIlroy', 39], ['Ludvig Åberg', 29], ['Tom Kim', null], ['Big Price', 9500]]);
});

test('results text reads leaderboard lines', () => {
  const field = ['Scottie Scheffler', 'Nicolai Hojgaard', 'Tom Kim', 'Rory McIlroy', 'J.J. Spaun']
    .map((name, i) => ({ golferId: i + 1, name }));
  const r = parseResults([
    '1  Scottie Scheffler  -15  68 66 70 69 273  $3,600,000',
    'T2\tNicolai Højgaard (a)\t-12\t$1,760,000.00',
    'JJ Spaun, 500000',
    'CUT Rory McIlroy +4 74 72 146',
    '9  Tom Kimball  -3  $200,000',
  ].join('\n'), field);
  assert.deepEqual(r.rows.map((x) => [x.golferId, x.payout]), [[1, 3600000], [2, 1760000], [5, 500000]]);
  assert.equal(r.unmatched.length, 1);
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(r.errors, []);
});
