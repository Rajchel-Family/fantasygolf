import { h, api, money, when, stageName, toast, attempt, field, input, form, dataTable } from './ui.js';
import { commissionerPage } from './admin.js';
import { liveCard } from './live.js';
import { leaderboardPage } from './board.js';

const root = document.getElementById('app');
let state;

const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

async function reload(hash = '#/') {
  state = await api('/api/state');
  go(hash);
}

// ---------- signed out ----------

const accountFields = () => [
  field('Your name', input('ownerName', { autocomplete: 'name' })),
  field('Team name', input('teamName', { maxlength: 40 })),
  field('Username', input('username', { autocomplete: 'username', minlength: 3 })),
  field('Password', input('password', { type: 'password', autocomplete: 'new-password', minlength: 8 }), 'At least 8 characters'),
];

function setupPage() {
  return h('section', { class: 'card narrow' },
    h('h1', {}, 'Create your league'),
    h('p', { class: 'muted' }, 'You will be the commissioner. The setup code is shown in the window where the server was started.'),
    form([
      field('Setup code', input('setupCode', { autocomplete: 'off' })),
      field('League name', input('leagueName')),
      accountFields(),
    ], 'Create league', async (values) => {
      await api('/api/setup', 'POST', values);
      await reload('#/commissioner');
    }));
}

function welcomePage(mode) {
  const tab = (id, label) => h('a', { href: `#/${id}`, class: mode === id ? 'active' : '' }, label);
  const login = form([
    field('Username', input('username', { autocomplete: 'username' })),
    field('Password', input('password', { type: 'password', autocomplete: 'current-password' })),
  ], 'Sign in', async (values) => {
    await api('/api/login', 'POST', values);
    await reload();
  });
  const join = form([
    field('Invite code', input('inviteCode', { autocomplete: 'off' }), 'Ask your commissioner'),
    accountFields(),
  ], 'Join league', async (values) => {
    await api('/api/join', 'POST', values);
    await reload('#/tournaments');
  });
  return h('section', { class: 'card narrow' },
    h('h1', {}, state.league.name),
    h('div', { class: 'tabs' }, tab('login', 'Sign in'), tab('join', 'Join with invite')),
    mode === 'join' ? join : login);
}

// ---------- money list ----------

async function moneyListPage() {
  const [data, events] = await Promise.all([api('/api/standings'), api('/api/tournaments')]);
  const regular = events.filter((t) => t.stage === 0);
  const done = regular.filter((t) => t.isFinal).length;
  const next = events.find((t) => !t.locked);
  const spots = data.playoffSpots;
  return [
    data.champion && h('section', { class: 'card champion' },
      h('h2', {}, `🏆 ${data.champion.teamName}`), h('p', {}, `${data.champion.ownerName} is the FedEx Cup champion.`)),
    next && h('section', { class: 'card next' },
      h('div', {}, h('small', {}, 'Next up'), h('h2', {}, next.name), h('p', { class: 'muted' }, `Picks lock ${when(next.lockAt)}`)),
      h('a', { class: 'button', href: `#/t/${next.id}` }, 'Go to tournament')),
    h('section', { class: 'card' },
      h('h1', {}, 'Money list'),
      h('p', { class: 'muted' }, `${done} of ${regular.length} regular season tournaments final. The top ${spots} make the playoffs.`),
      dataTable(
        [['#', 'num'], ['Team', ''], ['Best week', 'num wide-only'], ['Money', 'num strong']],
        data.moneyList.map((r) => [
          r.rank,
          h('div', {}, h('strong', {}, r.teamName), h('small', {}, r.ownerName)),
          money(r.bestWeek),
          money(r.money),
        ]),
        data.moneyList.map((r) => [r.id === state.me.id ? 'mine' : '', r.rank === spots ? 'cutline' : ''].join(' ')),
      )),
  ];
}

// ---------- tournaments ----------

function statusBadge(t) {
  if (t.isFinal) return h('span', { class: 'badge done' }, 'Final');
  if (t.locked) return h('span', { class: 'badge live' }, 'Locked');
  if (!t.fieldSize) return h('span', { class: 'badge' }, 'Field not posted');
  if (!t.eligible) return h('span', { class: 'badge' }, 'Not open');
  if (t.needsAttention) return h('span', { class: 'badge warn' }, 'Make picks');
  return h('span', { class: 'badge ok' }, 'Picks in');
}

async function tournamentsPage() {
  const events = await api('/api/tournaments');
  const list = (items) => h('ul', { class: 'events' }, items.map((t) => h('li', {},
    h('a', { href: `#/t/${t.id}` },
      h('div', {}, h('strong', {}, t.name), h('small', {}, [when(t.lockAt), t.course].filter(Boolean).join(' · '))),
      h('div', { class: 'right' }, statusBadge(t), t.isFinal && h('strong', {}, money(t.myMoney)))))));
  return [
    h('section', { class: 'card' }, h('h1', {}, 'Regular season'), list(events.filter((t) => t.stage === 0))),
    h('section', { class: 'card' }, h('h1', {}, 'FedEx playoffs'), list(events.filter((t) => t.stage > 0))),
  ];
}

function lineupEditor(t) {
  const { salaryCap, rosterSize } = state.league;
  const inField = new Set(t.field.map((g) => g.golferId));
  const chosen = new Set(t.myPicks.map((p) => p.golferId).filter((id) => inField.has(id)));
  const dropped = t.myPicks.filter((p) => !p.inField);
  const summary = h('div', { class: 'summary' });
  const list = h('ul', { class: 'golfers' });
  const search = h('input', { type: 'search', placeholder: 'Search golfers', 'aria-label': 'Search golfers', oninput: () => draw() });

  function draw() {
    const picked = t.field.filter((g) => chosen.has(g.golferId));
    const spent = picked.reduce((a, g) => a + g.price, 0);
    const left = salaryCap - spent;
    const save = h('button', {
      disabled: picked.length !== rosterSize || left < 0,
      onclick: () => attempt(async () => {
        await api(`/api/tournaments/${t.id}/lineup`, 'PUT', { golferIds: [...chosen] });
        toast('Lineup saved.');
        render();
      }),
    }, 'Save lineup');
    summary.replaceChildren(
      h('div', { class: 'meters' },
        h('div', {}, h('small', {}, 'Golfers'), h('strong', {}, `${picked.length}/${rosterSize}`)),
        h('div', {}, h('small', {}, 'Salary left'), h('strong', { class: left < 0 ? 'over' : '' }, left < 0 ? `-$${-left}` : `$${left}`)),
        save),
      h('div', { class: 'chips' }, picked.map((g) => h('button', {
        class: 'chip', title: 'Remove', onclick: () => { chosen.delete(g.golferId); draw(); },
      }, `${g.name} $${g.price} ✕`))));

    const term = search.value.trim().toLowerCase();
    list.replaceChildren(...t.field.filter((g) => g.name.toLowerCase().includes(term)).map((g) => {
      const on = chosen.has(g.golferId);
      const unavailable = !on && (chosen.size >= rosterSize || g.price > left);
      return h('li', { class: on ? 'on' : '' },
        h('span', {}, g.name),
        h('span', { class: 'price' }, `$${g.price}`),
        h('button', {
          class: on ? 'secondary' : '', disabled: unavailable,
          'aria-label': `${on ? 'Remove' : 'Add'} ${g.name}`,
          onclick: () => { if (on) chosen.delete(g.golferId); else chosen.add(g.golferId); draw(); },
        }, on ? 'Remove' : 'Add'));
    }));
  }
  draw();
  return h('section', { class: 'card' },
    h('h2', {}, 'Your lineup'),
    h('p', { class: 'muted' }, `Pick ${rosterSize} golfers for $${salaryCap} or less. You can change them until the lock.`),
    dropped.length > 0 && h('p', { class: 'notice' }, `No longer in the field, please replace: ${dropped.map((p) => p.name).join(', ')}`),
    summary, search, list);
}

function entriesView(t) {
  return h('section', { class: 'card' },
    h('h2', {}, t.isFinal ? 'Results' : 'Everyone’s picks'),
    !t.entries.length && h('p', { class: 'muted' }, 'No teams to show.'),
    t.entries.map((e, i) => h('div', { class: `entry ${e.teamId === state.me.id ? 'mine' : ''}` },
      h('header', {},
        h('div', {}, h('strong', {}, t.isFinal ? `${i + 1}. ${e.teamName}` : e.teamName), h('small', {}, e.ownerName)),
        t.isFinal && h('strong', {}, money(e.money))),
      e.picks.length
        ? h('ul', {}, e.picks.map((p) => h('li', {},
          h('span', {}, p.name), h('span', {}, t.isFinal ? money(p.payout) : `$${p.price}`))))
        : h('p', { class: 'muted' }, 'No lineup submitted.'))));
}

async function tournamentPage(id) {
  const t = await api(`/api/tournaments/${id}`);
  let body;
  if (t.locked) body = entriesView(t);
  else if (t.blocked) body = h('section', { class: 'card' }, h('p', {}, t.blocked));
  else if (!t.field.length) body = h('section', { class: 'card' }, h('p', {}, 'The commissioner has not posted the field yet.'));
  else body = lineupEditor(t);
  return [
    h('section', { class: 'card' },
      h('small', {}, stageName(t.stage)),
      h('h1', {}, t.name),
      h('p', { class: 'muted' }, [t.course, `${t.locked ? 'Locked' : 'Picks lock'} ${when(t.lockAt)}`].filter(Boolean).join(' · ')),
      state.me.isCommissioner && h('a', { class: 'button secondary', href: `#/commissioner/t/${t.id}` }, 'Manage field and results')),
    !t.isFinal && Date.parse(t.lockAt) - Date.now() < 7 * 86_400_000 && liveCard(t, state.me.id),
    body,
  ];
}

// ---------- playoffs ----------

async function playoffsPage() {
  const [data, events] = await Promise.all([api('/api/standings'), api('/api/tournaments')]);
  const { championBy } = state.league;
  const rounds = data.rounds.map((round) => {
    const names = events.filter((t) => t.stage === round.stage).map((t) => t.name).join(', ') || 'No tournament scheduled';
    const rule = round.stage < 3
      ? `Top ${round.advancing} in playoff money advance.`
      : championBy === 'final_event' ? 'The biggest earner this week wins the championship.' : 'The most total playoff money wins the championship.';
    return h('section', { class: 'card' },
      h('small', {}, stageName(round.stage)), h('h2', {}, names), h('p', { class: 'muted' }, rule),
      round.teams
        ? dataTable(
          [['Seed', 'num'], ['Team', ''], ['Event', 'num'], ['Total', 'num strong']],
          round.teams.map((r) => [r.seed, r.teamName, money(r.week), money(r.total)]),
          round.teams.map((r, i) => [
            r.id === state.me.id ? 'mine' : '',
            round.complete && i >= round.advancing ? 'out' : '',
            i === round.advancing - 1 ? 'cutline' : '',
          ].join(' ')))
        : h('p', {}, 'Teams are set once the earlier results are final.'));
  });
  return [
    h('section', { class: 'card' },
      h('h1', {}, 'FedEx playoffs'),
      h('p', {}, data.champion
        ? `🏆 Champion: ${data.champion.teamName} (${data.champion.ownerName})`
        : `The top ${data.playoffSpots} teams on the money list qualify. Playoff money starts at zero.`)),
    rounds,
  ];
}

// ---------- account ----------

function accountPage() {
  return h('section', { class: 'card narrow' },
    h('h1', {}, state.me.teamName),
    h('p', { class: 'muted' }, `${state.me.ownerName} · @${state.me.username}`),
    h('h2', {}, 'Change password'),
    form([
      field('Current password', input('current', { type: 'password', autocomplete: 'current-password' })),
      field('New password', input('next', { type: 'password', autocomplete: 'new-password', minlength: 8 })),
    ], 'Change password', async (values) => {
      await api('/api/password', 'POST', values);
      toast('Password changed.');
      render();
    }),
    h('button', {
      class: 'secondary',
      onclick: () => attempt(async () => { await api('/api/logout', 'POST'); await reload('#/login'); }),
    }, 'Sign out'));
}

// ---------- shell ----------

function header(section) {
  const link = (href, label, id) => h('a', { href, class: section === id ? 'active' : '' }, label);
  return h('header', { class: 'top' },
    h('a', { href: '#/', class: 'brand' }, '⛳ ', state.league?.name ?? 'Fantasy Golf'),
    state.me && h('nav', {},
      link('#/', 'Money list', ''),
      link('#/leaderboard', 'Leaderboard', 'leaderboard'),
      link('#/tournaments', 'Tournaments', 'tournaments'),
      link('#/playoffs', 'Playoffs', 'playoffs'),
      state.me.isCommissioner && link('#/commissioner', 'Commissioner', 'commissioner'),
      link('#/account', 'My team', 'account')));
}

let latest = 0;
async function render() {
  const turn = ++latest;
  const [section = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    let page;
    if (state.setupNeeded) page = setupPage();
    else if (!state.me) page = welcomePage(section === 'join' ? 'join' : 'login');
    else if (section === 'leaderboard') page = await leaderboardPage(rest[0], state.me.id);
    else if (section === 'tournaments') page = await tournamentsPage();
    else if (section === 't') page = await tournamentPage(rest[0]);
    else if (section === 'playoffs') page = await playoffsPage();
    else if (section === 'commissioner' && state.me.isCommissioner) page = await commissionerPage(rest, { state, render, reload });
    else if (section === 'account') page = accountPage();
    else page = await moneyListPage();
    if (turn !== latest) return;
    const active = section === 't' ? 'tournaments' : section;
    root.replaceChildren(header(active), h('main', {}, page));
  } catch (err) {
    if (err.status === 401) return reload('#/login');
    toast(err.message, true);
  }
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
attempt(async () => { state = await api('/api/state'); await render(); });
