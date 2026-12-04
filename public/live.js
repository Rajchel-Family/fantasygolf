// Live scoring: the card on a tournament page and the full Leaderboard page.
// Both refresh themselves while open.
import { h, api, money, when, dataTable } from './ui.js';

const REFRESH = 60_000;
const SOURCE = {
  official: 'Official prize money.',
  table: 'Money based on the commissioner’s payout table.',
  estimate: 'Money is an estimate based on a typical split of the purse.',
};

const time = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const isFinalMoney = (data) => data.state === 'post' && data.source !== null && data.source !== 'estimate';
const note = (data) => `${data.source ? `${SOURCE[data.source]} ` : ''}${isFinalMoney(data) ? '' : 'Nothing counts until the commissioner posts results. '}Scores from Slash Golf, refreshed about every 20 minutes.`;
const status = (data) => `${data.eventName} · ${data.statusText} · updated ${time(data.fetchedAt)}`;
const amount = (value) => (value === null || value === undefined ? '–' : money(value));

// "1", "T2", "T2", "4" for a list already sorted by money.
export function ranks(rows) {
  return rows.map((row) => {
    const first = rows.findIndex((r) => r.money === row.money);
    const tied = rows.filter((r) => r.money === row.money).length > 1;
    return `${tied ? 'T' : ''}${first + 1}`;
  });
}

function rosterTable(golfers, heading) {
  // Posted results have no positions or scores, only money.
  const scored = golfers.some((g) => g.position !== undefined);
  return dataTable(
    [...(scored ? [['Pos', 'num']] : []), ['Golfer', ''], ...(scored ? [['Score', 'num']] : []), [heading, 'num']],
    golfers.map((g) => [...(scored ? [g.position] : []), g.name, ...(scored ? [g.toPar] : []), amount(g.money)]),
  );
}

// The fantasy leaderboard. Clicking a team's name shows its golfers.
// `open` is a Set of team ids, kept by the caller so a refresh leaves them open.
export function teamTable(teams, { myTeamId, heading, ranked, open, lockAt }) {
  const places = ranked ? ranks(teams) : teams.map(() => '–');
  const rows = teams.flatMap((team, i) => {
    const mine = team.teamId === myTeamId;
    let roster;
    if (team.hidden) roster = h('p', { class: 'muted' }, `Golfers are hidden until picks lock, ${when(lockAt)}.`);
    else if (!team.golfers.length) roster = h('p', { class: 'muted' }, 'No lineup submitted.');
    else roster = rosterTable(team.golfers, heading === 'Total' ? 'Money' : heading);
    const detail = h('tr', { class: 'roster', hidden: !open.has(team.teamId) }, h('td', { colspan: 3 }, roster));
    const name = h('button', {
      type: 'button', class: 'team-name', 'aria-expanded': String(open.has(team.teamId)),
      onclick: () => {
        const show = detail.hidden;
        detail.hidden = !show;
        name.setAttribute('aria-expanded', String(show));
        if (show) open.add(team.teamId); else open.delete(team.teamId);
      },
    }, team.teamName);
    return [
      h('tr', { class: mine ? 'mine' : '' },
        h('td', { class: 'num' }, places[i]), h('td', {}, name), h('td', { class: 'num strong' }, amount(team.money))),
      detail,
    ];
  });
  return h('div', { class: 'scroll' }, h('table', { class: 'teams' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, 'Team'), h('th', { class: 'num' }, heading))),
    h('tbody', {}, rows)));
}

function golferTable(data, players) {
  const hasMoney = data.source !== null;
  return dataTable(
    [['Pos', 'num'], ['Golfer', ''], ['Score', 'num'], ['Thru', 'num wide-only'],
      ...(hasMoney ? [[isFinalMoney(data) ? 'Money' : 'Projected', 'num strong']] : [])],
    players.map((p) => [p.position, p.name, p.toPar, p.thru, ...(hasMoney ? [money(p.money)] : [])]),
    players.map((p) => (p.mine ? 'mine' : '')),
  );
}

function liveTeams(data, tournament, myTeamId, open) {
  if (!data.teams.length) return h('p', {}, 'No teams to show.');
  return teamTable(data.teams, {
    myTeamId, open, lockAt: tournament.lockAt,
    heading: isFinalMoney(data) ? 'Total' : 'Projected',
    ranked: data.locked && data.source !== null,
  });
}

// Fetches the live view into `box` now and every minute until the page changes.
function watch(box, tournamentId, draw, unavailable) {
  let shown = false;
  let loaded = false;
  async function refresh() {
    if (shown && !box.isConnected) return; // the page changed, so stop
    if (!loaded || !document.hidden) {
      try {
        const data = await api(`/api/tournaments/${tournamentId}/live`);
        if (data.available) draw(data);
        else unavailable(data.reason);
        loaded = true;
      } catch (err) {
        if (!loaded) unavailable(err.message);
      }
    }
    shown = true;
    setTimeout(refresh, REFRESH);
  }
  refresh();
  return box;
}

const message = (title, text) => h('section', { class: 'card' }, h('h2', {}, title), h('p', { class: 'muted' }, text));

// The compact card on a tournament page.
export function liveCard(tournament, myTeamId) {
  const box = h('div', {}, message('Live leaderboard', 'Loading…'));
  const open = new Set();
  let showAll = false;
  function draw(data) {
    const players = showAll ? data.players : data.players.filter((p, i) => i < 10 || p.mine);
    box.replaceChildren(h('section', { class: 'card' },
      h('h2', {}, 'Live leaderboard'),
      h('p', { class: 'muted' }, status(data)),
      data.locked && [h('h3', {}, 'Fantasy teams'), liveTeams(data, tournament, myTeamId, open), h('h3', {}, 'Golfers')],
      golferTable(data, players),
      data.players.length > 10 && h('button', { class: 'secondary', onclick: () => { showAll = !showAll; draw(data); } },
        showAll ? 'Show fewer' : `Show all ${data.players.length}`),
      h('small', {}, note(data))));
  }
  return watch(box, tournament.id, draw, (reason) => box.replaceChildren(message('Live leaderboard', reason)));
}

// Both tabs of the Leaderboard page. Each section is marked with its tab.
export function liveBoard(tournament, myTeamId) {
  const box = h('div', {}, message('Leaderboard', 'Loading…'));
  const open = new Set();
  function draw(data) {
    let intro = 'Click a team to see its golfers.';
    if (!data.locked) intro = `Other teams’ golfers and totals stay hidden until picks lock, ${when(tournament.lockAt)}. Click your team to see yours.`;
    else if (data.source === null) intro = 'Totals appear once play starts and prize money is known. Click a team to see its golfers.';
    else if (!isFinalMoney(data)) intro = 'What each team would earn if the tournament ended right now. Click a team to see its golfers.';
    box.replaceChildren(
      h('section', { class: 'card', 'data-panel': 'fantasy' },
        h('h2', {}, 'Fantasy leaderboard'),
        h('p', { class: 'muted' }, intro),
        liveTeams(data, tournament, myTeamId, open),
        h('small', {}, note(data))),
      h('section', { class: 'card', 'data-panel': 'tournament' },
        h('h2', {}, 'Tournament leaderboard'),
        h('p', { class: 'muted' }, status(data)),
        golferTable(data, data.players),
        h('small', {}, note(data))));
  }
  return watch(box, tournament.id, draw, (reason) => box.replaceChildren(message('Live scores aren’t available', reason)));
}
