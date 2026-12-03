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

// "1", "T2", "T2", "4" for a list already sorted by money.
export function ranks(rows) {
  return rows.map((row) => {
    const first = rows.findIndex((r) => r.money === row.money);
    const tied = rows.filter((r) => r.money === row.money).length > 1;
    return `${tied ? 'T' : ''}${first + 1}`;
  });
}

// Team standings; each team opens to show its golfers.
export function teamList(teams, myTeamId, showMoney) {
  const places = showMoney ? ranks(teams) : teams.map(() => '–');
  return teams.map((t, i) => h('details', { class: `entry ${t.teamId === myTeamId ? 'mine' : ''}`, 'data-team': String(t.teamId) },
    h('summary', {},
      h('span', {}, h('b', { class: 'place' }, places[i]), t.teamName),
      h('span', {}, showMoney ? money(t.money) : '')),
    t.golfers.length
      ? h('ul', {}, t.golfers.map((g) => h('li', {},
        h('span', {}, [g.position, g.name, g.toPar].filter(Boolean).join('  ')),
        h('span', {}, g.money === null || !showMoney ? '' : money(g.money)))))
      : h('p', { class: 'muted' }, 'No lineup submitted.')));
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

// Fetches the live view into `box` now and every minute until the page changes.
function watch(box, tournamentId, draw, unavailable) {
  let shown = false;
  let loaded = false;
  async function refresh() {
    if (shown && !box.isConnected) return; // the page changed, so stop
    if (!loaded || !document.hidden) {
      // Keep any team the reader has opened.
      const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.team));
      try {
        const data = await api(`/api/tournaments/${tournamentId}/live`);
        if (data.available) {
          draw(data);
          for (const d of box.querySelectorAll('details[data-team]')) d.open = open.has(d.dataset.team);
        } else {
          unavailable(data.reason);
        }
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
  let showAll = false;
  function draw(data) {
    const players = showAll ? data.players : data.players.filter((p, i) => i < 10 || p.mine);
    box.replaceChildren(h('section', { class: 'card' },
      h('h2', {}, 'Live leaderboard'),
      h('p', { class: 'muted' }, status(data)),
      data.teams && [h('h3', {}, isFinalMoney(data) ? 'Teams this week' : 'Teams right now'), teamList(data.teams, myTeamId, data.source !== null), h('h3', {}, 'Golfers')],
      golferTable(data, players),
      data.players.length > 10 && h('button', { class: 'secondary', onclick: () => { showAll = !showAll; draw(data); } },
        showAll ? 'Show fewer' : `Show all ${data.players.length}`),
      h('small', {}, note(data))));
  }
  return watch(box, tournament.id, draw, (reason) => box.replaceChildren(message('Live leaderboard', reason)));
}

// Fantasy teams first, then the whole tournament field.
export function liveBoard(tournament, myTeamId) {
  const box = h('div', {}, message('Leaderboard', 'Loading…'));
  function draw(data) {
    const hasMoney = data.source !== null;
    const mine = data.players.filter((p) => p.mine);
    let teams;
    if (data.teams) {
      let intro = 'Projected earnings appear once play starts and prize money is known.';
      if (hasMoney) {
        intro = isFinalMoney(data)
          ? 'What each team earned.'
          : 'What each team would earn if the tournament ended right now. Tap a team to see its golfers.';
      }
      teams = [
        h('p', { class: 'muted' }, intro),
        data.teams.length ? teamList(data.teams, myTeamId, hasMoney) : h('p', {}, 'No teams to show.'),
      ];
    } else {
      const total = mine.reduce((a, p) => a + (p.money ?? 0), 0);
      const names = mine.map((p) => p.name).join(', ');
      teams = [
        h('p', { class: 'muted' }, `Other teams stay hidden until picks lock, ${when(tournament.lockAt)}.`),
        mine.length
          ? h('p', {}, hasMoney
            ? ['Your team right now: ', h('strong', {}, money(total)), ` from ${names}.`]
            : `Your golfers: ${names}.`)
          : h('p', {}, h('a', { href: `#/t/${tournament.id}` }, 'Make your picks'), ' to see your team here.'),
      ];
    }
    box.replaceChildren(
      h('section', { class: 'card' }, h('h2', {}, isFinalMoney(data) ? 'Fantasy teams' : 'Fantasy teams: projected'), teams),
      h('section', { class: 'card' },
        h('h2', {}, 'Tournament leaderboard'),
        h('p', { class: 'muted' }, status(data)),
        golferTable(data, data.players),
        h('small', {}, note(data))));
  }
  return watch(box, tournament.id, draw, (reason) => box.replaceChildren(message('Live scores aren’t available', reason)));
}
