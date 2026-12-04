// The Leaderboard page: one tournament at a time, the current one by default.
import { h, api, money, when, dataTable } from './ui.js';
import { liveBoard, teamTable } from './live.js';

const DAY = 86_400_000;
const TABS = [['fantasy', 'Fantasy'], ['tournament', 'Tournament']];
let activeTab = 'fantasy'; // remembered while the app is open

// Switching tabs only changes which section shows, so nothing reloads.
function tabbed(body) {
  const panels = h('div', { class: 'panels', 'data-tab': activeTab }, body);
  const buttons = TABS.map(([id, label]) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(id === activeTab),
    onclick: () => {
      activeTab = id;
      panels.dataset.tab = id;
      for (const [i, b] of buttons.entries()) b.setAttribute('aria-selected', String(TABS[i][0] === id));
    },
  }, label));
  return [h('div', { class: 'switch', role: 'tablist' }, buttons), panels];
}

// The tournament being played, else the next one this week, else the latest played.
export function currentTournament(events, now = Date.now()) {
  const at = (t) => Date.parse(t.lockAt);
  const sorted = [...events].sort((a, b) => at(a) - at(b));
  const open = sorted.filter((t) => !t.isFinal);
  return open.findLast((t) => at(t) <= now && now - at(t) < 5 * DAY)
    ?? open.find((t) => at(t) > now && at(t) - now < 7 * DAY)
    ?? open.findLast((t) => at(t) <= now) // finished but not posted yet
    ?? sorted.findLast((t) => t.isFinal)
    ?? open[0];
}

// Posted results, which no longer come from the live feed.
async function finalBoard(id, myTeamId) {
  const t = await api(`/api/tournaments/${id}`);
  const teams = t.entries.map((e) => ({
    teamId: e.teamId, teamName: e.teamName, money: e.money,
    golfers: [...e.picks].sort((a, b) => b.payout - a.payout).map((p) => ({ name: p.name, money: p.payout })),
  }));
  const mine = new Set(t.myPicks.map((p) => p.golferId));
  const paid = t.field.filter((g) => g.payout > 0).sort((a, b) => b.payout - a.payout);
  return [
    h('section', { class: 'card', 'data-panel': 'fantasy' },
      h('h2', {}, 'Fantasy leaderboard: final'),
      h('p', { class: 'muted' }, 'Click a team to see its golfers.'),
      teamTable(teams, { myTeamId, heading: 'Total', ranked: true, open: new Set() })),
    h('section', { class: 'card', 'data-panel': 'tournament' },
      h('h2', {}, 'Tournament prize money'),
      dataTable([['Golfer', ''], ['Money', 'num strong']], paid.map((g) => [g.name, money(g.payout)]),
        paid.map((g) => (mine.has(g.golferId) ? 'mine' : '')))),
  ];
}

export async function leaderboardPage(id, myTeamId) {
  const events = await api('/api/tournaments');
  const chosen = events.find((t) => String(t.id) === id) ?? currentTournament(events);
  if (!chosen) return h('section', { class: 'card' }, h('h1', {}, 'Leaderboard'), h('p', {}, 'No tournaments yet.'));

  // Tournaments with something to show, plus whichever is on screen.
  const listed = events.filter((t) => t.id === chosen.id || t.isFinal || t.locked || Date.parse(t.lockAt) - Date.now() < 7 * DAY);
  const picker = h('select', {
    'aria-label': 'Tournament', value: String(chosen.id),
    onchange: (e) => { location.hash = `#/leaderboard/${e.target.value}`; },
  }, listed.map((t) => h('option', { value: String(t.id) }, `${t.name}${t.isFinal ? ' (final)' : ''}`)));

  const upcoming = !chosen.isFinal && Date.parse(chosen.lockAt) - Date.now() >= 7 * DAY;
  let body;
  if (chosen.isFinal) body = await finalBoard(chosen.id, myTeamId);
  else if (upcoming) body = h('section', { class: 'card' }, h('p', {}, 'The leaderboard appears during tournament week.'));
  else body = liveBoard(chosen, myTeamId);

  return [
    h('section', { class: 'card' },
      h('h1', {}, 'Leaderboard'),
      listed.length > 1 ? picker : h('h2', {}, chosen.name),
      h('p', { class: 'muted' }, `${chosen.locked ? 'Picks locked' : 'Picks lock'} ${when(chosen.lockAt)}`),
      h('a', { href: `#/t/${chosen.id}` }, chosen.locked ? 'View tournament' : 'Edit your lineup')),
    upcoming ? body : tabbed(body),
  ];
}
