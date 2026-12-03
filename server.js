import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { openDb } from './lib/db.js';
import { buildRoutes, HttpError } from './lib/api.js';
import { sessionUser, randomCode, SESSION_DAYS } from './lib/auth.js';
import { createFeed } from './lib/feed.js';

const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/ui.js': ['ui.js', 'text/javascript'],
  '/live.js': ['live.js', 'text/javascript'],
  '/board.js': ['board.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 500_000) throw new HttpError(413, 'That is too much text.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch { /* handled below */ }
  throw new HttpError(400, 'Invalid request.');
}

export function createApp({ dbPath, setupCode, now = Date.now, behindRailway = false, feedOptions = {} }) {
  const db = openDb(dbPath);
  const feed = createFeed({ db, now, ...feedOptions });
  const routes = buildRoutes({ db, now, setupCode, feed }).map(([method, path, access, handler]) => ({
    method, access, handler,
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`),
  }));

  const server = createServer(async (req, res) => {
    const send = (status, type, content, headers = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': `${type}; charset=utf-8`, ...headers });
      res.end(content);
    };
    const headers = {};
    const json = (status, value) => send(status, 'application/json', JSON.stringify(value), headers);

    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        return send(200, type, await readFile(new URL(`./public/${file}`, import.meta.url)));
      }

      let route;
      let params;
      for (const r of routes) {
        const match = r.method === req.method && pathname.match(r.pattern);
        if (match) { route = r; params = match.groups ?? {}; break; }
      }
      if (!route) throw new HttpError(404, 'Not found.');

      let body = {};
      if (req.method !== 'GET') {
        // Blocks other websites from acting with a member's cookie.
        const origin = req.headers.origin;
        if (!req.headers['content-type']?.startsWith('application/json')
          || (origin && URL.parse(origin)?.host !== req.headers.host)) {
          throw new HttpError(403, 'Request refused.');
        }
        body = await readJson(req);
      }

      const token = req.headers.cookie?.match(/(?:^|;\s*)session=([\w-]+)/)?.[1];
      const user = sessionUser(db, token, now());
      if (route.access !== 'open' && !user) throw new HttpError(401, 'Please sign in.');
      if (route.access === 'commissioner' && !user.is_commissioner) throw new HttpError(403, 'Only the commissioner can do that.');

      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      const result = await route.handler({
        body, params, user, token,
        // On Railway every connection comes from its proxy, which passes the visitor's address along.
        ip: (behindRailway && req.headers['x-real-ip']) || req.socket.remoteAddress,
        setSession(value) {
          const age = value ? SESSION_DAYS * 86_400 : 0;
          headers['Set-Cookie'] = `session=${value ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
        },
      });
      return json(200, result);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      console.error(err);
      return json(500, { error: 'Something went wrong on the server.' });
    }
  });

  server.on('close', () => db.close());
  return { server, db };
}

// Where the league is saved. On Railway it must be on a volume, or every deploy would erase it.
export function databasePath(env) {
  if (env.DB_PATH) return env.DB_PATH;
  if (env.RAILWAY_VOLUME_MOUNT_PATH) return join(env.RAILWAY_VOLUME_MOUNT_PATH, 'league.db');
  if (env.RAILWAY_ENVIRONMENT_ID) {
    throw new Error('No volume attached. In Railway, add a volume to this service (mount path /data), then redeploy.');
  }
  return fileURLToPath(new URL('./data/league.db', import.meta.url));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let dbPath;
  try {
    dbPath = databasePath(process.env);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const behindRailway = !!process.env.RAILWAY_ENVIRONMENT_ID;
  const setupCode = process.env.SETUP_CODE || randomCode(8);
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? (behindRailway ? '0.0.0.0' : '127.0.0.1');
  const feedOptions = { key: process.env.GOLF_API_KEY?.trim() };
  const limit = Number(process.env.GOLF_API_MONTHLY_LIMIT);
  if (limit > 0) feedOptions.limit = limit;
  const { server, db } = createApp({ dbPath, setupCode, behindRailway, feedOptions });
  server.listen(port, host, () => {
    console.log(`Fantasy Golf listening on port ${port}, saving to ${dbPath}`);
    if (!behindRailway) console.log(`Open http://localhost:${port}`);
    if (!feedOptions.key) console.log('Live scoring is off until GOLF_API_KEY is set.');
    if (!db.prepare('SELECT 1 FROM league').get()) {
      console.log(process.env.SETUP_CODE
        ? 'League not set up yet. Use your SETUP_CODE to create it.'
        : `League not set up yet. Setup code: ${setupCode}`);
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => process.exit(0));
      server.closeAllConnections();
    });
  }
}
