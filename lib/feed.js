// Live leaderboards and prize money from the Slash Golf "Live Golf Data" API
// on RapidAPI. The free plan allows 250 requests a month and bills for going
// over, so every answer is saved in the database and there is a hard cap.

const HOST = 'live-golf-data.p.rapidapi.com';
const BASE = `https://${HOST}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const DEFAULT_LIMIT = 240; // requests in any 31 days, leaving some spare

// An error whose message is safe and useful to show to league members.
export class FeedError extends Error {}

async function download(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (res.status === 401 || res.status === 403) {
    throw new FeedError('Slash Golf rejected the key. Check GOLF_API_KEY and that the plan is subscribed on RapidAPI.');
  }
  if (res.status === 429) throw new FeedError('Slash Golf says the request limit has been reached.');
  if (!res.ok) throw new Error(`Slash Golf answered ${res.status}`);
  return res.json();
}

// Some answers wrap values, such as {"$numberInt": "5"} or {"$date": ...}.
function plain(value) {
  if (value && typeof value === 'object') {
    for (const key of ['$numberInt', '$numberLong', '$numberDouble']) if (key in value) return Number(value[key]);
    if ('$date' in value) return plain(value.$date);
  }
  return value;
}
const number = (value) => Number(String(plain(value) ?? '').replace(/[$,]/g, '')) || 0;
const string = (value) => String(plain(value) ?? '');
const time = (value) => {
  const v = plain(value);
  return typeof v === 'number' ? v : Date.parse(v);
};

export function readSchedule(json) {
  if (!Array.isArray(json?.schedule)) throw new Error(`Unexpected schedule answer: ${Object.keys(json ?? {})}`);
  return json.schedule
    .map((e) => ({
      tournId: string(e.tournId),
      name: string(e.name),
      start: time(e.date?.start),
      end: time(e.date?.end),
      purse: number(e.purse),
    }))
    .filter((e) => /^\d+$/.test(e.tournId) && e.name && Number.isFinite(e.start));
}

export function readLeaderboard(json) {
  if (!Array.isArray(json?.leaderboardRows)) throw new Error(`Unexpected leaderboard answer: ${Object.keys(json ?? {})}`);
  const status = string(json.status);
  const roundStatus = string(json.roundStatus);
  let state = 'in';
  if (/^(official|complete)$/i.test(status)) state = 'post';
  else if (/not started/i.test(status || roundStatus)) state = 'pre';
  const players = json.leaderboardRows.map((r) => {
    const playerStatus = string(r.status).toLowerCase();
    const out = ['cut', 'wd', 'dq'].includes(playerStatus);
    const position = string(r.position) || '-';
    let thru = '';
    if (state === 'pre') thru = string(r.teeTime);
    else if (!out) thru = string(r.thru) || (plain(r.roundComplete) === true ? 'F' : '');
    return {
      playerId: string(r.playerId),
      name: `${string(r.firstName)} ${string(r.lastName)}`.trim(),
      position: out ? playerStatus.toUpperCase() : position,
      place: out ? null : Number(position.match(/^T?(\d+)$/)?.[1]) || null,
      out,
      amateur: !!r.isAmateur,
      toPar: string(r.total),
      thru,
      earnings: 0,
    };
  }).filter((p) => p.name);
  const round = number(json.roundId);
  return {
    state,
    statusText: [round && `Round ${round}`, roundStatus || status].filter(Boolean).join(' - '),
    players,
  };
}

// Returns a Map of playerId -> dollars.
export function readEarnings(json) {
  if (!Array.isArray(json?.leaderboard)) throw new Error(`Unexpected earnings answer: ${Object.keys(json ?? {})}`);
  const money = new Map(json.leaderboard.map((r) => [string(r.playerId), Math.round(number(r.earnings))]));
  if (json.leaderboard.length && ![...money.values()].some((v) => v > 0)) {
    // Field names only, to make a format change easy to spot in the logs.
    console.error('Slash Golf earnings had no amounts. Fields:', Object.keys(json.leaderboard[0]).join(', '));
  }
  return money;
}

export function createFeed({ db, key, fetchJson = download, now = Date.now, limit = DEFAULT_LIMIT }) {
  const pending = new Map();
  const failures = new Map();

  const used = () => db.prepare('SELECT COUNT(*) AS n FROM feed_calls WHERE at > ?').get(now() - 31 * DAY).n;

  // Returns the saved answer while it is fresh. If a new one cannot be had, the
  // old one is returned with its original time.
  async function cached(path, read, maxAge) {
    const row = db.prepare('SELECT body, at FROM feed_cache WHERE path = ?').get(path);
    const saved = row && { value: read(JSON.parse(row.body)), at: row.at };
    if (saved && now() - saved.at < maxAge(saved.value)) return saved;
    try {
      if (!pending.has(path)) pending.set(path, request(path, read).finally(() => pending.delete(path)));
      return await pending.get(path);
    } catch (err) {
      if (saved) return saved;
      throw err;
    }
  }

  async function request(path, read) {
    if (!key) throw new FeedError('Live scoring needs a Slash Golf key. The site owner adds it as GOLF_API_KEY.');
    // A failed request still counts against the plan, so wait before retrying.
    const failed = failures.get(path);
    if (failed && now() - failed.at < 15 * MINUTE) throw failed.error;
    if (used() >= limit) throw new FeedError(`The live scoring allowance (${limit} requests in 31 days) is used up.`);
    db.prepare('DELETE FROM feed_calls WHERE at <= ?').run(now() - 31 * DAY);
    db.prepare('INSERT INTO feed_calls (at) VALUES (?)').run(now());
    try {
      const json = await fetchJson(BASE + path, { 'x-rapidapi-host': HOST, 'x-rapidapi-key': key });
      const value = read(json);
      const at = now();
      db.prepare('INSERT INTO feed_cache (path, body, at) VALUES (?, ?, ?) ON CONFLICT (path) DO UPDATE SET body = excluded.body, at = excluded.at')
        .run(path, JSON.stringify(json), at);
      failures.delete(path);
      return { value, at };
    } catch (error) {
      failures.set(path, { at: now(), error });
      throw error;
    }
  }

  const schedule = async (year) => (await cached(`/schedule?orgId=1&year=${year}`, readSchedule, () => 7 * DAY)).value;

  return {
    usage: () => ({ configured: !!key, used: used(), limit }),

    // Events scheduled around a tournament's lock time.
    async events(aroundIso) {
      const t = Date.parse(aroundIso);
      const year = new Date(t).getUTCFullYear();
      return (await schedule(year))
        .filter((e) => t >= e.start - 4 * DAY && t <= (e.end || e.start + 3 * DAY) + 4 * DAY)
        .map((e) => ({ id: `${year}-${e.tournId}`, name: e.name, date: new Date(e.start).toISOString().slice(0, 10) }));
    },

    // fresh: the commissioner is loading results, so accept less stale data.
    async leaderboard(eventId, { fresh = false } = {}) {
      const [, year, tournId] = eventId.match(/^(\d{4})-(\d{1,6})$/) ?? [];
      if (!tournId) throw new Error('Bad event id');
      const event = (await schedule(year)).find((e) => e.tournId === tournId);
      const query = `orgId=1&tournId=${tournId}&year=${year}`;
      const ages = { pre: HOUR, in: 20 * MINUTE, post: 6 * HOUR };
      const { value: board, at } = await cached(`/leaderboard?${query}`, readLeaderboard,
        (b) => (fresh ? 5 * MINUTE : ages[b.state]));
      let earnings = new Map();
      if (board.state === 'post') {
        try {
          earnings = (await cached(`/earnings?${query}`, readEarnings,
            (m) => ([...m.values()].some((v) => v > 0) ? 12 * HOUR : fresh ? 5 * MINUTE : 30 * MINUTE))).value;
        } catch (err) {
          console.error('Slash Golf earnings:', err.message); // standings still show
        }
      }
      return {
        ...board,
        eventId,
        name: event?.name ?? 'Tournament',
        purse: event?.purse ?? 0,
        players: board.players.map((p) => ({ ...p, earnings: earnings.get(p.playerId) ?? 0 })),
        fetchedAt: new Date(at).toISOString(),
      };
    },
  };
}
