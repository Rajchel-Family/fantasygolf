// The live leaderboard card on a tournament page. It refreshes itself while open.
import { h, api, money, dataTable } from './ui.js';

const REFRESH = 60_000;
const SOURCE = {
  official: 'Prize money from ESPN.',
  table: 'Money based on the commissioner’s payout table.',
  estimate: 'Money is an estimate based on a typical split of the purse.',
};

const time = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const progress = (p) => (p.teeTime ? time(p.teeTime) : p.thru);

export function liveCard(tournament, myTeamId) {
  const card = h('section', { class: 'card' }, h('h2', {}, 'Live leaderboard'), h('p', { class: 'muted' }, 'Loading…'));
  let showAll = false;
  let data = null;
  let shown = false;

  function draw() {
    if (!data.available) {
      card.replaceChildren(h('h2', {}, 'Live leaderboard'), h('p', { class: 'muted' }, data.reason));
      return;
    }
    const final = data.state === 'post' && data.source !== 'estimate';
    const moneyHeading = final ? 'Money' : 'Projected';
    const hasMoney = data.source !== null;
    const players = showAll ? data.players : data.players.filter((p, i) => i < 10 || p.mine);
    card.replaceChildren(...[
      h('h2', {}, 'Live leaderboard'),
      h('p', { class: 'muted' }, `${data.eventName} · ${data.statusText} · updated ${time(data.fetchedAt)}`),
      data.teams && h('div', {},
        h('h3', {}, final ? 'Teams this week' : 'Teams right now'),
        data.teams.map((t, i) => h('details', { class: `entry ${t.teamId === myTeamId ? 'mine' : ''}` },
          h('summary', {}, h('span', {}, `${i + 1}. ${t.teamName}`), hasMoney && h('span', {}, money(t.money))),
          t.golfers.length
            ? h('ul', {}, t.golfers.map((g) => h('li', {},
              h('span', {}, `${g.position}  ${g.name}  ${g.toPar}`),
              h('span', {}, g.money === null ? '' : money(g.money)))))
            : h('p', { class: 'muted' }, 'No lineup submitted.'))),
        h('h3', {}, 'Golfers')),
      dataTable(
        [['Pos', 'num'], ['Golfer', ''], ['Score', 'num'], ['Thru', 'num wide-only'], ...(hasMoney ? [[moneyHeading, 'num strong']] : [])],
        players.map((p) => [p.position, p.name, p.toPar, progress(p), ...(hasMoney ? [money(p.money)] : [])]),
        players.map((p) => (p.mine ? 'mine' : '')),
      ),
      data.players.length > 10 && h('button', { class: 'secondary', onclick: () => { showAll = !showAll; draw(); } },
        showAll ? 'Show fewer' : `Show all ${data.players.length}`),
      h('small', {}, `${hasMoney ? `${SOURCE[data.source]} ` : ''}${final ? '' : 'Nothing counts until the commissioner posts results. '}Scores from ESPN.`),
    ].filter(Boolean));
  }

  async function refresh() {
    if (shown && !card.isConnected) return; // the page changed, so stop
    if (!data || !document.hidden) {
      // Keep any team the reader has opened.
      const open = new Set([...card.querySelectorAll('details[open] summary span:first-child')].map((s) => s.textContent.replace(/^\d+\. /, '')));
      try {
        data = await api(`/api/tournaments/${tournament.id}/live`);
        draw();
        for (const d of card.querySelectorAll('details')) {
          d.open = open.has(d.querySelector('summary span').textContent.replace(/^\d+\. /, ''));
        }
      } catch (err) {
        if (!data) card.replaceChildren(h('h2', {}, 'Live leaderboard'), h('p', { class: 'muted' }, err.message));
      }
    }
    shown = true;
    setTimeout(refresh, REFRESH);
  }
  refresh();
  return card;
}
