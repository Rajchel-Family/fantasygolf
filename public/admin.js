import { h, api, money, when, stageName, toast, attempt, field, input, form, dataTable } from './ui.js';

const toLocalInput = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const stageSelect = (value) => h('select', { name: 'stage', value: String(value) },
  [0, 1, 2, 3].map((s) => h('option', { value: String(s) }, stageName(s))));

const tournamentFields = (t) => [
  field('Name', input('name', { value: t.name ?? '' })),
  field('Course', input('course', { value: t.course ?? '', required: false })),
  field('Picks lock (your local time)', input('lockAt', { type: 'datetime-local', value: t.lockAt ? toLocalInput(t.lockAt) : '' })),
  field('Type', stageSelect(t.stage ?? 0)),
];

const tournamentBody = (values) => ({ ...values, stage: Number(values.stage), lockAt: new Date(values.lockAt).toISOString() });

async function overview({ state, render, reload }) {
  const [members, events] = await Promise.all([api('/api/admin/members'), api('/api/tournaments')]);
  const l = state.league;
  const number = (name, label) => field(label, input(name, { type: 'number', min: 1, value: l[name] }));

  const invite = h('section', { class: 'card' },
    h('h1', {}, 'Invite your league'),
    h('p', {}, 'Send members this site’s address and the invite code:'),
    h('p', { class: 'code' }, l.inviteCode),
    h('button', {
      class: 'secondary',
      onclick: () => attempt(async () => {
        if (!confirm('Make a new code? The old one will stop working.')) return;
        await api('/api/admin/invite-code', 'POST');
        await reload('#/commissioner');
      }),
    }, 'New code'));

  const schedule = h('section', { class: 'card' },
    h('h2', {}, 'Schedule, fields and results'),
    h('p', { class: 'muted' }, 'Check dates and lock times against the official schedule before the season.'),
    h('ul', { class: 'events' }, events.map((t) => h('li', {}, h('a', { href: `#/commissioner/t/${t.id}` },
      h('div', {}, h('strong', {}, t.name), h('small', {}, `${stageName(t.stage)} · ${when(t.lockAt)}`)),
      h('div', { class: 'right' }, h('span', { class: `badge ${t.isFinal ? 'done' : ''}` },
        t.isFinal ? 'Final' : t.fieldSize ? `${t.fieldSize} golfers` : 'No field')))))),
    h('details', {}, h('summary', {}, 'Add a tournament'),
      form(tournamentFields({}), 'Add tournament', async (values) => {
        await api('/api/admin/tournaments', 'POST', tournamentBody(values));
        toast('Tournament added.');
        render();
      })));

  const rules = h('section', { class: 'card' },
    h('h2', {}, 'League rules'),
    form([
      field('League name', input('name', { value: l.name })),
      number('salaryCap', 'Salary cap ($)'),
      number('rosterSize', 'Golfers per lineup'),
      number('playoffTeams', 'Teams that make the playoffs'),
      number('advanceAfter1', 'Teams advancing after playoff event 1'),
      number('advanceAfter2', 'Teams advancing after playoff event 2'),
      field('Champion is decided by', h('select', { name: 'championBy', value: l.championBy },
        h('option', { value: 'final_event' }, 'Money won at the final event'),
        h('option', { value: 'playoff_total' }, 'Total money across all playoff events'))),
    ], 'Save rules', async (values) => {
      await api('/api/admin/settings', 'PUT', values);
      toast('Rules saved.');
      await reload('#/commissioner');
    }));

  const roster = h('section', { class: 'card' },
    h('h2', {}, `Members (${members.filter((m) => m.active).length})`),
    dataTable([['Team', ''], ['Owner', ''], ['', 'num']], members.map((m) => [
      h('div', {}, h('strong', {}, m.teamName), !m.active && h('small', {}, 'Removed')),
      h('div', {}, m.ownerName, h('small', {}, `@${m.username}`)),
      m.id !== state.me.id && h('div', { class: 'actions' },
        h('button', {
          class: 'secondary',
          onclick: () => attempt(async () => {
            if (!confirm(`Reset the password for ${m.teamName}?`)) return;
            const { temporary } = await api(`/api/admin/members/${m.id}/reset-password`, 'POST');
            prompt('Temporary password. Send it to the owner:', temporary);
          }),
        }, 'Reset password'),
        h('button', {
          class: 'secondary',
          onclick: () => attempt(async () => {
            if (m.active && !confirm(`Remove ${m.teamName} from the league?`)) return;
            await api(`/api/admin/members/${m.id}/active`, 'PUT', { active: !m.active });
            render();
          }),
        }, m.active ? 'Remove' : 'Restore')),
    ])));

  return [invite, schedule, rules, roster];
}

function feedCards(id, feed, render) {
  const matched = feed.matched ? `Automatic (${feed.matched.name})` : 'Automatic (no match by name)';
  const options = [...feed.events];
  if (feed.eventId && !options.some((e) => e.id === feed.eventId)) options.push({ id: feed.eventId, name: `Event ${feed.eventId}`, date: '' });
  const choice = h('select', { 'aria-label': 'Live scoring event', value: feed.eventId ?? 'auto' },
    h('option', { value: 'auto' }, matched),
    options.map((e) => h('option', { value: e.id }, `${e.name} ${e.date}`)),
    h('option', { value: '' }, 'Off'));

  const tableText = h('textarea', {
    rows: 8, 'aria-label': 'Payout table', placeholder: '1st  $1,000,000\n2nd  $450,000\n3rd  $300,000',
    value: feed.payoutTable.map((a, i) => `${i + 1}  ${money(a)}`).join('\n'),
  });

  return h('section', { class: 'card' },
    h('h2', {}, 'Live leaderboard (Slash Golf)'),
    h('p', { class: 'muted' }, 'Choose which event this is. The list shows events near the lock date.'),
    feed.usage.configured && h('p', { class: 'muted' }, `${feed.usage.used} of ${feed.usage.limit} requests used in the last 31 days.`),
    feed.error && h('p', { class: 'notice' }, feed.error),
    choice,
    h('div', { class: 'actions' }, h('button', {
      onclick: () => attempt(async () => {
        await api(`/api/admin/tournaments/${id}/feed`, 'PUT', { eventId: choice.value === 'auto' ? null : choice.value });
        toast('Saved.');
        render();
      }),
    }, 'Save event')),
    h('details', {}, h('summary', {}, `Payout table${feed.payoutTable.length ? ` (${feed.payoutTable.length} places)` : ' (optional)'}`),
      h('p', { class: 'muted' }, 'Needed when the feed has no prize money for an event. One amount per line, first place first. Ties are split for you.'),
      tableText,
      h('div', { class: 'actions' }, h('button', {
        onclick: () => attempt(async () => {
          const r = await api(`/api/admin/tournaments/${id}/payout-table`, 'PUT', { text: tableText.value });
          toast(r.places ? `Saved ${r.places} places, ${money(r.total)} in all.` : 'Payout table cleared.');
          render();
        }),
      }, 'Save payout table'))));
}

async function manage(id, { render }) {
  const [t, feed] = await Promise.all([api(`/api/tournaments/${id}`), api(`/api/admin/tournaments/${id}/feed`)]);

  const fieldText = h('textarea', {
    rows: 12, 'aria-label': 'Field list', placeholder: 'Scottie Scheffler, 46\nRory McIlroy, 39',
    value: t.field.map((g) => `${g.name}, ${g.price}`).join('\n'),
  });
  const saveField = (body) => attempt(async () => {
    const { count } = await api(`/api/admin/tournaments/${id}/field`, 'PUT', body);
    toast(`Field saved: ${count} golfers.`);
    render();
  });
  const fieldCard = h('section', { class: 'card' },
    h('h2', {}, `1. Field and salaries (${t.field.length})`),
    t.isFinal
      ? h('p', { class: 'muted' }, 'Results are final. Reopen them to change the field.')
      : [
        h('p', { class: 'muted' }, 'One golfer per line: name, salary. The starter list uses sample salaries.'),
        fieldText,
        h('div', { class: 'actions' },
          h('button', { onclick: () => saveField({ text: fieldText.value }) }, 'Save field'),
          h('button', {
            class: 'secondary',
            onclick: () => { if (!t.field.length || confirm('Replace this field with the full golfer list?')) saveField({ useAll: true }); },
          }, 'Load golfer list')),
      ]);

  const resultText = h('textarea', {
    rows: 12, 'aria-label': 'Payouts', placeholder: 'Scottie Scheffler  $3,600,000\nRory McIlroy  $2,160,000',
    value: t.isFinal ? t.field.filter((g) => g.payout).sort((a, b) => b.payout - a.payout).map((g) => `${g.name}  ${money(g.payout)}`).join('\n') : '',
    oninput: () => { preview.replaceChildren(); },
  });
  const preview = h('div', {});
  const check = (notes = []) => attempt(async () => {
    const r = await api(`/api/admin/tournaments/${id}/results/preview`, 'POST', { text: resultText.value });
    preview.replaceChildren(...[
      r.errors.length && h('p', { class: 'notice' }, r.errors.join(' ')),
      (notes.length || r.warnings.length) && h('ul', { class: 'notice' }, [...notes, ...r.warnings].map((w) => h('li', {}, w))),
      r.unmatched.length && h('details', {},
        h('summary', {}, `${r.unmatched.length} paid lines match nobody in this field`),
        h('pre', {}, r.unmatched.join('\n'))),
      h('p', {}, `${r.rows.length} golfers matched. Everyone else in the field gets $0.`),
      r.rows.length && dataTable([['Golfer', ''], ['Payout', 'num']], r.rows.map((x) => [x.name, money(x.payout)])),
      !r.errors.length && r.rows.length && h('button', {
        onclick: () => attempt(async () => {
          await api(`/api/admin/tournaments/${id}/results`, 'PUT', { text: resultText.value });
          toast('Results posted. Money list updated.');
          render();
        }),
      }, 'Post these results'),
    ].filter(Boolean));
  });
  const resultCard = h('section', { class: 'card' },
    h('h2', {}, `2. Payouts${t.isFinal ? ' (final)' : ''}`),
    !t.locked
      ? h('p', { class: 'muted' }, `Available after picks lock, ${when(t.lockAt)}.`)
      : [
        h('p', { class: 'muted' }, 'Load the finished results from Slash Golf, or paste names and prize money. Check them before posting.'),
        h('div', { class: 'actions' }, h('button', {
          onclick: () => attempt(async () => {
            const r = await api(`/api/admin/tournaments/${id}/feed-results`, 'POST');
            resultText.value = r.text;
            await check([`Loaded from Slash Golf: ${r.eventName}.`, ...r.warnings]);
          }),
        }, 'Load from Slash Golf')),
        resultText,
        h('div', { class: 'actions' },
          h('button', { class: 'secondary', onclick: () => check() }, 'Check results'),
          t.isFinal && h('button', {
            class: 'secondary',
            onclick: () => attempt(async () => {
              if (!confirm('Reopen? This tournament’s money comes off the money list until you post results again.')) return;
              await api(`/api/admin/tournaments/${id}/reopen`, 'POST');
              render();
            }),
          }, 'Reopen')),
        preview,
      ]);

  const details = h('section', { class: 'card' },
    h('h2', {}, 'Tournament details'),
    form(tournamentFields(t), 'Save details', async (values) => {
      await api(`/api/admin/tournaments/${id}`, 'PUT', tournamentBody(values));
      toast('Saved.');
      render();
    }),
    !t.isFinal && h('button', {
      class: 'secondary danger',
      onclick: () => attempt(async () => {
        if (!confirm(`Delete ${t.name} and all picks for it?`)) return;
        await api(`/api/admin/tournaments/${id}`, 'DELETE');
        location.hash = '#/commissioner';
      }),
    }, 'Delete tournament'));

  return [
    h('section', { class: 'card' },
      h('a', { href: '#/commissioner' }, '← Commissioner'),
      h('h1', {}, t.name),
      h('p', { class: 'muted' }, `${stageName(t.stage)} · ${t.locked ? 'Locked' : 'Locks'} ${when(t.lockAt)}`)),
    fieldCard, feedCards(id, feed, render), resultCard, details,
  ];
}

export function commissionerPage(path, app) {
  return path[0] === 't' ? manage(Number(path[1]), app) : overview(app);
}
