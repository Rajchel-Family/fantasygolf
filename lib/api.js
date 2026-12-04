import { transaction, seedLeague } from './db.js';
import { standings, eligibilityProblem, lineupProblem } from './rules.js';
import { parseField, parseResults, parsePayoutTable, nameKey } from './parse.js';
import { leaderboardMoney, resultsFromLeaderboard, matchEvent } from './payouts.js';
import { FeedError } from './feed.js';
import * as auth from './auth.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function text(body, key, label, { min = 1, max = 60 } = {}) {
  const value = typeof body[key] === 'string' ? body[key].trim() : '';
  if (value.length < min) fail(400, min > 1 ? `${label} needs at least ${min} characters.` : `${label} is required.`);
  if (value.length > max) fail(400, `${label} is too long.`);
  return value;
}

function password(body, key = 'password') {
  const value = typeof body[key] === 'string' ? body[key] : '';
  if (value.length < 8) fail(400, 'Password needs at least 8 characters.');
  if (value.length > 200) fail(400, 'Password is too long.');
  return value;
}

function integer(value, label, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

export function buildRoutes({ db, now, setupCode, feed }) {
  const limiter = auth.rateLimiter();
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  const league = () => {
    const r = get('SELECT * FROM league WHERE id = 1');
    return r && {
      name: r.name, inviteCode: r.invite_code, salaryCap: r.salary_cap, rosterSize: r.roster_size,
      playoffTeams: r.playoff_teams, advanceAfter1: r.advance_after_1, advanceAfter2: r.advance_after_2,
      championBy: r.champion_by,
    };
  };

  const toTournament = (r) => ({
    id: r.id, name: r.name, course: r.course, lockAt: r.lock_at, stage: r.stage,
    isFinal: !!r.is_final, locked: !!r.is_final || Date.parse(r.lock_at) <= now(),
  });
  const tournaments = () => all('SELECT * FROM tournaments ORDER BY lock_at, id').map(toTournament);
  const tournament = (id) => {
    const row = get('SELECT * FROM tournaments WHERE id = ?', Number(id));
    return row ? toTournament(row) : fail(404, 'Tournament not found.');
  };

  const teams = () => all('SELECT id, team_name AS teamName, owner_name AS ownerName FROM users WHERE active = 1');

  const earnings = () => new Map(all(`
    SELECT p.user_id AS u, p.tournament_id AS t, SUM(COALESCE(f.payout, 0)) AS money
    FROM picks p
    JOIN tournaments x ON x.id = p.tournament_id AND x.is_final = 1
    LEFT JOIN field f ON f.tournament_id = p.tournament_id AND f.golfer_id = p.golfer_id
    GROUP BY p.user_id, p.tournament_id`).map((r) => [`${r.u}:${r.t}`, r.money]));

  const table = () => standings(teams(), tournaments(), earnings(), league());

  const fieldOf = (tId) => all(`
    SELECT g.id AS golferId, g.name, f.price, f.payout FROM field f JOIN golfers g ON g.id = f.golfer_id
    WHERE f.tournament_id = ? ORDER BY f.price DESC, g.name`, tId);

  const picksOf = (tId, userId) => all(`
    SELECT g.id AS golferId, g.name, p.price, f.golfer_id IS NOT NULL AS inField, COALESCE(f.payout, 0) AS payout
    FROM picks p JOIN golfers g ON g.id = p.golfer_id
    LEFT JOIN field f ON f.tournament_id = p.tournament_id AND f.golfer_id = p.golfer_id
    WHERE p.tournament_id = ? AND p.user_id = ? ORDER BY p.price DESC, g.name`, tId, userId)
    .map((r) => ({ ...r, inField: !!r.inField }));

  const publicUser = (u) => u && {
    id: u.id, username: u.username, ownerName: u.owner_name, teamName: u.team_name,
    isCommissioner: !!u.is_commissioner,
  };

  async function addUser(body, isCommissioner) {
    const username = text(body, 'username', 'Username', { min: 3, max: 30 });
    const ownerName = text(body, 'ownerName', 'Your name');
    const teamName = text(body, 'teamName', 'Team name', { max: 40 });
    const hash = await auth.hashPassword(password(body));
    return () => {
      if (get('SELECT 1 FROM users WHERE username = ?', username)) fail(409, 'That username is taken.');
      if (get('SELECT 1 FROM users WHERE team_name = ?', teamName)) fail(409, 'That team name is taken.');
      return Number(run('INSERT INTO users (username, owner_name, team_name, pw_hash, is_commissioner) VALUES (?, ?, ?, ?, ?)',
        username, ownerName, teamName, hash, isCommissioner ? 1 : 0).lastInsertRowid);
    };
  }

  const signIn = (ctx, userId) => ctx.setSession(auth.createSession(db, userId, now()));
  const guard = (key) => {
    if (!limiter.allow(key, now())) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  };

  const feedSettings = (tId) => {
    const r = get('SELECT feed_id, payout_table FROM tournaments WHERE id = ?', tId);
    return { eventId: r.feed_id, payoutTable: r.payout_table ? JSON.parse(r.payout_table) : [] };
  };

  const feedProblem = (err) => {
    console.error('Slash Golf:', err.message);
    return err instanceof FeedError ? err.message : 'The live leaderboard could not be loaded. Try again later.';
  };

  // The feed's event for a tournament: the commissioner's choice, else a match by name.
  async function leaderboardFor(t, options) {
    let { eventId } = feedSettings(t.id);
    if (eventId === '') return { reason: 'Live scoring is turned off for this tournament.' };
    try {
      eventId ??= matchEvent(t.name, await feed.events(t.lockAt))?.id;
      if (!eventId) return { reason: 'Slash Golf lists no matching event. The commissioner can choose one.' };
      return { board: await feed.leaderboard(eventId, options) };
    } catch (err) {
      return { reason: feedProblem(err) };
    }
  }

  async function liveView(t, userId) {
    if (t.isFinal) return { available: false, reason: 'Results are final.' };
    if (Date.parse(t.lockAt) - now() > 7 * 86_400_000) {
      return { available: false, reason: 'The leaderboard appears during tournament week.' };
    }
    const { board, reason } = await leaderboardFor(t);
    if (!board) return { available: false, reason };
    const { source, amounts } = leaderboardMoney(board, feedSettings(t.id).payoutTable);
    const field = new Map(fieldOf(t.id).map((g) => [nameKey(g.name), g.golferId]));
    const mine = new Set(picksOf(t.id, userId).map((p) => p.golferId));
    const players = board.players.map((p, i) => ({
      name: p.name, position: p.position, toPar: p.toPar, thru: p.thru,
      money: amounts[i], mine: mine.has(field.get(nameKey(p.name))),
    }));
    const byGolfer = new Map(board.players.map((p, i) => [field.get(nameKey(p.name)), players[i]]));
    const shown = t.stage === 0 ? teams() : table().rounds[t.stage - 1].teams ?? [];
    const standingsNow = shown.map((team) => {
      const base = { teamId: team.id, teamName: team.teamName };
      // Another team's golfers, or even its total, would give picks away early.
      if (!t.locked && team.id !== userId) return { ...base, hidden: true, golfers: [], money: null };
      const golfers = picksOf(t.id, team.id).map((p) => {
        const live = byGolfer.get(p.golferId);
        return { name: p.name, position: live?.position ?? '-', toPar: live?.toPar ?? '', money: source ? live?.money ?? 0 : null };
      }).sort((a, b) => (b.money ?? 0) - (a.money ?? 0));
      return { ...base, hidden: false, golfers, money: source ? golfers.reduce((a, g) => a + g.money, 0) : null };
    }).sort((a, b) => (t.locked ? (b.money ?? 0) - (a.money ?? 0) : 0) || a.teamName.localeCompare(b.teamName));
    return {
      available: true, eventName: board.name, state: board.state, statusText: board.statusText,
      fetchedAt: board.fetchedAt, source, locked: t.locked, players, teams: standingsNow,
    };
  }

  // [method, path, access, handler]; access is 'open', 'member' or 'commissioner'.
  return [
    ['GET', '/api/health', 'open', () => ({ ok: !!get('SELECT 1 AS one') })],

    ['GET', '/api/state', 'open', (ctx) => {
      const l = league();
      if (!l) return { setupNeeded: true, me: null, league: null };
      const { inviteCode, ...rest } = l;
      return {
        setupNeeded: false,
        me: publicUser(ctx.user),
        league: ctx.user?.is_commissioner ? l : ctx.user ? rest : { name: l.name },
      };
    }],

    ['POST', '/api/setup', 'open', async (ctx) => {
      if (league()) fail(409, 'This league is already set up.');
      guard('setup');
      if (!auth.safeEqual(String(ctx.body.setupCode ?? '').trim().toUpperCase(), setupCode.toUpperCase())) {
        fail(403, 'That setup code is not right. It is shown where the server was started.');
      }
      const leagueName = text(ctx.body, 'leagueName', 'League name');
      const insert = await addUser(ctx.body, true);
      const id = transaction(db, () => {
        if (league()) fail(409, 'This league is already set up.');
        run('INSERT INTO league (id, name, invite_code) VALUES (1, ?, ?)', leagueName, auth.randomCode(8));
        seedLeague(db);
        return insert();
      });
      signIn(ctx, id);
      return { ok: true };
    }],

    ['POST', '/api/join', 'open', async (ctx) => {
      const l = league() ?? fail(409, 'The league has not been set up yet.');
      guard(`join:${ctx.ip}`);
      if (!auth.safeEqual(String(ctx.body.inviteCode ?? '').trim().toUpperCase(), l.inviteCode)) {
        fail(403, 'That invite code is not right.');
      }
      limiter.clear(`join:${ctx.ip}`); // only wrong codes count against the limit
      const insert = await addUser(ctx.body, false);
      signIn(ctx, transaction(db, insert));
      return { ok: true };
    }],

    ['POST', '/api/login', 'open', async (ctx) => {
      const username = String(ctx.body.username ?? '').trim();
      const key = `login:${ctx.ip}:${username.toLowerCase()}`;
      guard(key);
      const user = get('SELECT * FROM users WHERE username = ? AND active = 1', username);
      if (!user || !(await auth.checkPassword(String(ctx.body.password ?? ''), user.pw_hash))) {
        fail(401, 'Wrong username or password.');
      }
      limiter.clear(key);
      signIn(ctx, user.id);
      return { ok: true };
    }],

    ['POST', '/api/logout', 'open', (ctx) => {
      auth.endSession(db, ctx.token);
      ctx.setSession(null);
      return { ok: true };
    }],

    ['POST', '/api/password', 'member', async (ctx) => {
      guard(`password:${ctx.user.id}`);
      if (!(await auth.checkPassword(String(ctx.body.current ?? ''), ctx.user.pw_hash))) {
        fail(403, 'Your current password is not right.');
      }
      const hash = await auth.hashPassword(password(ctx.body, 'next'));
      run('UPDATE users SET pw_hash = ? WHERE id = ?', hash, ctx.user.id);
      run('DELETE FROM sessions WHERE user_id = ?', ctx.user.id);
      signIn(ctx, ctx.user.id);
      return { ok: true };
    }],

    ['GET', '/api/standings', 'member', () => table()],

    ['GET', '/api/tournaments', 'member', (ctx) => {
      const money = earnings();
      const current = table();
      const l = league();
      return tournaments().map((t) => {
        const picks = picksOf(t.id, ctx.user.id);
        return {
          ...t,
          fieldSize: get('SELECT COUNT(*) AS n FROM field WHERE tournament_id = ?', t.id).n,
          pickCount: picks.length,
          needsAttention: picks.some((p) => !p.inField) || picks.length !== l.rosterSize,
          eligible: !eligibilityProblem(current, t.stage, ctx.user.id),
          myMoney: t.isFinal ? money.get(`${ctx.user.id}:${t.id}`) ?? 0 : null,
        };
      });
    }],

    ['GET', '/api/tournaments/:id', 'member', (ctx) => {
      const t = tournament(ctx.params.id);
      const current = table();
      let entries = null;
      if (t.locked) {
        const shown = t.stage === 0 ? teams() : current.rounds[t.stage - 1].teams ?? [];
        entries = shown.map((team) => {
          const picks = picksOf(t.id, team.id);
          return {
            teamId: team.id, teamName: team.teamName, ownerName: team.ownerName, picks,
            money: t.isFinal ? picks.reduce((a, p) => a + p.payout, 0) : null,
          };
        }).sort((a, b) => (b.money ?? 0) - (a.money ?? 0) || a.teamName.localeCompare(b.teamName));
      }
      return {
        ...t,
        field: fieldOf(t.id),
        myPicks: picksOf(t.id, ctx.user.id),
        blocked: eligibilityProblem(current, t.stage, ctx.user.id),
        entries, // other teams' picks stay hidden until the tournament locks
      };
    }],

    ['GET', '/api/tournaments/:id/live', 'member', (ctx) => liveView(tournament(ctx.params.id), ctx.user.id)],

    ['GET', '/api/admin/tournaments/:id/feed', 'commissioner', async (ctx) => {
      const t = tournament(ctx.params.id);
      let events = [];
      let error = null;
      try {
        events = await feed.events(t.lockAt);
      } catch (err) {
        error = feedProblem(err);
      }
      return { ...feedSettings(t.id), events, matched: matchEvent(t.name, events), error, usage: feed.usage() };
    }],

    ['PUT', '/api/admin/tournaments/:id/feed', 'commissioner', (ctx) => {
      const t = tournament(ctx.params.id);
      const id = ctx.body.eventId;
      if (id !== null && !(typeof id === 'string' && /^(|\d{4}-\d{1,6})$/.test(id))) fail(400, 'Choose an event.');
      run('UPDATE tournaments SET feed_id = ? WHERE id = ?', id, t.id);
      return { ok: true };
    }],

    ['PUT', '/api/admin/tournaments/:id/payout-table', 'commissioner', (ctx) => {
      const t = tournament(ctx.params.id);
      const { amounts, error } = parsePayoutTable(ctx.body.text);
      if (error) fail(400, error);
      run('UPDATE tournaments SET payout_table = ? WHERE id = ?', amounts.length ? JSON.stringify(amounts) : null, t.id);
      return { places: amounts.length, total: amounts.reduce((a, b) => a + b, 0) };
    }],

    ['POST', '/api/admin/tournaments/:id/feed-results', 'commissioner', async (ctx) => {
      const t = tournament(ctx.params.id);
      if (!t.locked) fail(409, 'Results can be loaded after the tournament locks.');
      const { board, reason } = await leaderboardFor(t, { fresh: true });
      if (!board) fail(502, reason);
      const result = resultsFromLeaderboard(board, feedSettings(t.id).payoutTable, fieldOf(t.id));
      if (result.error) fail(409, result.error);
      return result; // the commissioner checks it before posting
    }],

    ['PUT', '/api/tournaments/:id/lineup', 'member', (ctx) => transaction(db, () => {
      const t = tournament(ctx.params.id);
      if (t.locked) fail(409, 'This tournament is locked. Picks can no longer change.');
      const blocked = eligibilityProblem(table(), t.stage, ctx.user.id);
      if (blocked) fail(403, blocked);
      const prices = new Map(fieldOf(t.id).map((g) => [g.golferId, g.price]));
      const ids = ctx.body.golferIds;
      const problem = lineupProblem(ids, prices, league());
      if (problem) fail(400, problem);
      run('DELETE FROM picks WHERE user_id = ? AND tournament_id = ?', ctx.user.id, t.id);
      for (const id of ids) {
        run('INSERT INTO picks (user_id, tournament_id, golfer_id, price) VALUES (?, ?, ?, ?)', ctx.user.id, t.id, id, prices.get(id));
      }
      return { ok: true };
    })],

    ['PUT', '/api/admin/settings', 'commissioner', (ctx) => {
      const b = ctx.body;
      const name = text(b, 'name', 'League name');
      const cap = integer(b.salaryCap, 'Salary cap', 1, 10_000_000);
      const roster = integer(b.rosterSize, 'Roster size', 1, 12);
      const first = integer(b.playoffTeams, 'Playoff teams', 1, 100);
      const second = integer(b.advanceAfter1, 'Teams advancing after event 1', 1, first);
      const third = integer(b.advanceAfter2, 'Teams advancing after event 2', 1, second);
      if (!['final_event', 'playoff_total'].includes(b.championBy)) fail(400, 'Choose how the champion is decided.');
      run(`UPDATE league SET name = ?, salary_cap = ?, roster_size = ?, playoff_teams = ?,
        advance_after_1 = ?, advance_after_2 = ?, champion_by = ? WHERE id = 1`,
      name, cap, roster, first, second, third, b.championBy);
      return { ok: true };
    }],

    ['POST', '/api/admin/invite-code', 'commissioner', () => {
      run('UPDATE league SET invite_code = ? WHERE id = 1', auth.randomCode(8));
      return { ok: true };
    }],

    ['POST', '/api/admin/tournaments', 'commissioner', (ctx) => {
      const t = tournamentInput(ctx.body);
      const id = run('INSERT INTO tournaments (name, course, lock_at, stage) VALUES (?, ?, ?, ?)',
        t.name, t.course, t.lockAt, t.stage).lastInsertRowid;
      return { id: Number(id) };
    }],

    ['PUT', '/api/admin/tournaments/:id', 'commissioner', (ctx) => {
      const old = tournament(ctx.params.id);
      const t = tournamentInput(ctx.body);
      run('UPDATE tournaments SET name = ?, course = ?, lock_at = ?, stage = ? WHERE id = ?',
        t.name, t.course, t.lockAt, t.stage, old.id);
      return { ok: true };
    }],

    ['DELETE', '/api/admin/tournaments/:id', 'commissioner', (ctx) => {
      const t = tournament(ctx.params.id);
      if (t.isFinal) fail(409, 'Reopen the results before deleting this tournament.');
      run('DELETE FROM tournaments WHERE id = ?', t.id);
      return { ok: true };
    }],

    ['PUT', '/api/admin/tournaments/:id/field', 'commissioner', (ctx) => transaction(db, () => {
      const t = tournament(ctx.params.id);
      if (t.isFinal) fail(409, 'Reopen the results before changing the field.');
      let rows;
      if (ctx.body.useAll === true) {
        rows = all('SELECT name, name_key AS key, default_price AS price FROM golfers');
      } else {
        const parsed = parseField(ctx.body.text);
        if (parsed.errors.length) fail(400, parsed.errors.slice(0, 5).join(' '));
        rows = parsed.rows;
      }
      if (rows.length > 300) fail(400, 'A field can have at most 300 golfers.');
      if (rows.length < league().rosterSize) fail(400, `A field needs at least ${league().rosterSize} golfers.`);
      const missing = rows.filter((r) => r.price === null && !get('SELECT 1 FROM golfers WHERE name_key = ?', r.key));
      if (missing.length) fail(400, `Add a price for new golfers: ${missing.slice(0, 5).map((r) => r.name).join(', ')}`);
      run('DELETE FROM field WHERE tournament_id = ?', t.id);
      for (const r of rows) {
        let golfer = get('SELECT id, default_price FROM golfers WHERE name_key = ?', r.key);
        if (!golfer) {
          const id = run('INSERT INTO golfers (name, name_key, default_price) VALUES (?, ?, ?)', r.name, nameKey(r.name), r.price).lastInsertRowid;
          golfer = { id, default_price: r.price };
        } else if (r.price !== null) {
          run('UPDATE golfers SET default_price = ? WHERE id = ?', r.price, golfer.id);
        }
        run('INSERT INTO field (tournament_id, golfer_id, price) VALUES (?, ?, ?)', t.id, golfer.id, r.price ?? golfer.default_price);
      }
      return { count: rows.length };
    })],

    ['POST', '/api/admin/tournaments/:id/results/preview', 'commissioner', (ctx) => {
      const t = tournament(ctx.params.id);
      return parseResults(ctx.body.text, fieldOf(t.id));
    }],

    ['PUT', '/api/admin/tournaments/:id/results', 'commissioner', (ctx) => transaction(db, () => {
      const t = tournament(ctx.params.id);
      if (Date.parse(t.lockAt) > now()) fail(409, 'Results can be posted after the tournament locks.');
      const parsed = parseResults(ctx.body.text, fieldOf(t.id));
      if (parsed.errors.length) fail(400, parsed.errors.slice(0, 5).join(' '));
      if (!parsed.rows.length) fail(400, 'No golfers in this field were found in that text.');
      run('UPDATE field SET payout = 0 WHERE tournament_id = ?', t.id);
      for (const r of parsed.rows) {
        run('UPDATE field SET payout = ? WHERE tournament_id = ? AND golfer_id = ?', r.payout, t.id, r.golferId);
      }
      run('UPDATE tournaments SET is_final = 1 WHERE id = ?', t.id);
      return { count: parsed.rows.length };
    })],

    ['POST', '/api/admin/tournaments/:id/reopen', 'commissioner', (ctx) => {
      run('UPDATE tournaments SET is_final = 0 WHERE id = ?', tournament(ctx.params.id).id);
      return { ok: true };
    }],

    ['GET', '/api/admin/members', 'commissioner', () => all('SELECT * FROM users ORDER BY team_name')
      .map((u) => ({ ...publicUser(u), active: !!u.active }))],

    ['POST', '/api/admin/members/:id/reset-password', 'commissioner', async (ctx) => {
      const user = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id)) ?? fail(404, 'Member not found.');
      if (user.id === ctx.user.id) fail(400, 'Use "Change password" for your own account.');
      const temporary = auth.randomCode(10);
      run('UPDATE users SET pw_hash = ? WHERE id = ?', await auth.hashPassword(temporary), user.id);
      run('DELETE FROM sessions WHERE user_id = ?', user.id);
      return { temporary };
    }],

    ['PUT', '/api/admin/members/:id/active', 'commissioner', (ctx) => {
      const user = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id)) ?? fail(404, 'Member not found.');
      if (user.id === ctx.user.id) fail(400, 'You cannot remove yourself.');
      run('UPDATE users SET active = ? WHERE id = ?', ctx.body.active ? 1 : 0, user.id);
      return { ok: true };
    }],
  ];

  function tournamentInput(body) {
    const name = text(body, 'name', 'Tournament name', { max: 80 });
    const course = typeof body.course === 'string' ? body.course.trim().slice(0, 80) : '';
    const time = Date.parse(body.lockAt);
    if (Number.isNaN(time)) fail(400, 'Enter a valid lock date and time.');
    return { name, course, lockAt: new Date(time).toISOString(), stage: integer(body.stage, 'Stage', 0, 3) };
  }
}
