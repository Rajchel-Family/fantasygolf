// Works out what each golfer on a leaderboard earns.
import { nameKey } from './parse.js';

// The usual PGA TOUR split of a purse, in percent, for places 1-65. Used only to
// estimate money during play when nothing better is available.
const STANDARD = [
  18, 10.9, 6.9, 4.9, 4.1, 3.625, 3.375, 3.125, 2.925, 2.725,
  2.525, 2.325, 2.125, 1.925, 1.825, 1.725, 1.625, 1.525, 1.425, 1.325,
  1.225, 1.125, 1.045, 0.965, 0.885, 0.805, 0.775, 0.745, 0.715, 0.685,
  0.655, 0.625, 0.595, 0.57, 0.545, 0.52, 0.495, 0.475, 0.455, 0.435,
  0.415, 0.395, 0.375, 0.355, 0.335, 0.315, 0.295, 0.279, 0.265, 0.257,
  0.251, 0.245, 0.241, 0.237, 0.235, 0.233, 0.231, 0.229, 0.227, 0.225,
  0.223, 0.221, 0.219, 0.217, 0.215,
];

// table[0] is first place. Tied golfers share the money for the places they cover.
export function splitByPlace(players, table) {
  const paid = (p) => p.place !== null && !p.out && !p.amateur;
  const tied = new Map();
  for (const p of players.filter(paid)) tied.set(p.place, (tied.get(p.place) ?? 0) + 1);
  return players.map((p) => {
    if (!paid(p)) return 0;
    const count = tied.get(p.place);
    let total = 0;
    for (let i = 0; i < count; i++) total += table[p.place - 1 + i] ?? 0;
    return Math.round(total / count);
  });
}

// Picks the best available numbers: the feed's final prize money, then the
// commissioner's table, then (only as an estimate) the usual split of the purse.
export function leaderboardMoney(board, table) {
  if (board.state === 'post' && board.players.some((p) => p.earnings > 0)) {
    return { source: 'official', amounts: board.players.map((p) => p.earnings) };
  }
  if (board.state !== 'pre' && table?.length) {
    return { source: 'table', amounts: splitByPlace(board.players, table) };
  }
  if (board.state !== 'pre' && board.purse > 0) {
    return { source: 'estimate', amounts: splitByPlace(board.players, STANDARD.map((pct) => (pct / 100) * board.purse)) };
  }
  return { source: null, amounts: board.players.map(() => null) };
}

// Builds the text for the results box from a finished leaderboard.
export function resultsFromLeaderboard(board, table, field) {
  if (board.state !== 'post') return { error: `Slash Golf does not show ${board.name} as finished yet (${board.statusText}).` };
  const { source, amounts } = leaderboardMoney(board, table);
  if (source !== 'official' && source !== 'table') {
    return { error: 'Slash Golf has no prize money for this event yet. It usually appears a few hours after the finish. You can also save a payout table below, or paste the results.' };
  }
  const byName = new Map(board.players.map((p, i) => [nameKey(p.name), amounts[i]]));
  const found = field.filter((g) => byName.has(nameKey(g.name)));
  if (!found.length) return { error: `None of this field is on the ${board.name} leaderboard. Check which event is selected.` };
  const lines = found
    .map((g) => ({ name: g.name, money: byName.get(nameKey(g.name)) }))
    .sort((a, b) => b.money - a.money)
    .map((g) => `${g.name}  $${g.money.toLocaleString('en-US')}`);
  const warnings = field.filter((g) => !byName.has(nameKey(g.name)))
    .map((g) => `${g.name} is not on the Slash Golf leaderboard, so they get $0.`);
  return { text: lines.join('\n'), warnings, source, eventName: board.name };
}

// The one feed event whose name fits the tournament, or null if unsure.
export function matchEvent(name, events) {
  const want = ` ${nameKey(name)} `;
  const exact = events.filter((e) => ` ${nameKey(e.name)} ` === want);
  if (exact.length === 1) return exact[0];
  const close = events.filter((e) => {
    const have = ` ${nameKey(e.name)} `;
    return have.includes(want) || want.includes(have);
  });
  return close.length === 1 ? close[0] : null;
}
