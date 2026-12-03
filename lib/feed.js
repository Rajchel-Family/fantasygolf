// Live leaderboards from ESPN's public golf feed. The feed is unofficial and
// undocumented, so everything read from it is treated as possibly missing, and
// the commissioner can always paste results by hand instead.

const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard';
const LEADERBOARD = 'https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard?league=pga&event=';
const DAY = 86_400_000;

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ESPN answered ${res.status}`);
  return res.json();
}

export function readEvents(json) {
  return (json?.events ?? [])
    .filter((e) => /^\d+$/.test(e?.id) && e.name)
    .map((e) => ({ id: e.id, name: String(e.name), date: String(e.date ?? '').slice(0, 10) }));
}

export function readLeaderboard(json) {
  const event = json?.events?.[0];
  const competition = event?.competitions?.[0];
  if (!competition) throw new Error('ESPN sent no leaderboard');
  const status = competition.status?.type ?? event.status?.type ?? {};
  const players = (competition.competitors ?? [])
    .filter((c) => c?.athlete?.displayName)
    .sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999))
    .map((c) => {
      const type = String(c.status?.type?.name ?? '');
      const out = /CUT|WITHDR|DISQUAL|DNS/.test(type) && !/MADE_CUT/.test(type);
      const position = String(c.status?.position?.displayName ?? '-');
      const place = out ? null : Number(position.match(/^T?(\d+)$/)?.[1]) || null;
      const started = c.status?.type?.state !== 'pre';
      return {
        name: String(c.athlete.displayName),
        position: out ? String(c.status?.type?.shortDetail ?? 'Out') : position,
        place,
        out,
        amateur: !!c.amateur,
        toPar: String(c.statistics?.find((s) => s.name === 'scoreToPar')?.displayValue ?? ''),
        thru: started && !out ? String(c.status?.displayThru ?? '') : '',
        teeTime: !started && c.status?.teeTime ? String(c.status.teeTime) : null,
        earnings: Math.max(0, Math.round(Number(c.earnings) || 0)),
      };
    });
  return {
    eventId: String(event.id),
    name: String(event.name ?? ''),
    state: ['pre', 'in', 'post'].includes(status.state) ? status.state : 'pre',
    statusText: String(status.detail ?? status.description ?? ''),
    purse: Math.max(0, Number(event.purse) || 0),
    players,
  };
}

export function createFeed({ fetchJson = download, now = Date.now, maxAge = 60_000 } = {}) {
  const cache = new Map();

  // Reuses a recent answer so a busy league does not hammer ESPN. If ESPN fails,
  // the last good answer is served with its original time.
  async function cached(url, read) {
    const hit = cache.get(url);
    if (hit && now() - hit.at < maxAge) return hit;
    const pending = hit?.pending ?? fetchJson(url).then(read);
    cache.set(url, { ...hit, pending });
    try {
      const entry = { value: await pending, at: now() };
      cache.set(url, entry);
      return entry;
    } catch (err) {
      if (hit?.value) {
        cache.set(url, { value: hit.value, at: hit.at });
        return hit;
      }
      cache.delete(url);
      throw err;
    }
  }

  const compact = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');

  return {
    // Events ESPN lists in the days around a tournament's lock time.
    async events(aroundIso) {
      const t = Date.parse(aroundIso);
      const { value } = await cached(`${SCOREBOARD}?dates=${compact(t - 4 * DAY)}-${compact(t + 4 * DAY)}`, readEvents);
      return value;
    },
    async leaderboard(eventId) {
      if (!/^\d+$/.test(eventId)) throw new Error('Bad event id');
      const { value, at } = await cached(LEADERBOARD + eventId, readLeaderboard);
      return { ...value, fetchedAt: new Date(at).toISOString() };
    },
  };
}
