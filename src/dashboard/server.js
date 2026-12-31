'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomBytes, createHmac } = require('node:crypto');
const { noFolder } = require('../bridge');
const { fingerprint } = require('./identity');
const { history } = require('./sessions');
const { profile, visibility, annotate, overlaps } = require('./profile');
const { meters } = require('./meters');
const { launch, windows, heartbeat, save, read } = require('./routing');

function assets(config) {
  const root = path.resolve(__dirname, '../../media');
  const files = new Map([['/ink-cyan.png', [path.join(root, 'ink-cyan.png'), 'image/png']]]);
  for (const [file, type] of Object.entries({ 'index.html': 'text/html', 'deck.css': 'text/css',
    'deck.js': 'text/javascript', 'shared.js': 'text/javascript' })) {
    files.set(file === 'index.html' ? '/' : '/' + file, [path.join(root, 'orchestrator', file), type]);
  }
  if (config.codex) files.set('/icons/codex.svg', [path.join(config.codex, 'resources/blossom-black.svg'), 'image/svg+xml']);
  if (config.claude) files.set('/icons/claude.svg', [path.join(config.claude, 'resources/claude-logo.svg'), 'image/svg+xml']);
  return files;
}

function waiting(rows) {
  return rows.filter(row => ['Approval','Needs input','Failed'].includes(row.status)).sort((a,b) =>
    Number(a.status === 'Failed') - Number(b.status === 'Failed') || a.updated - b.updated || a.key.localeCompare(b.key));
}

function dashboard(config) {
  const { bus } = config;
  const files = assets(config), sessions = history(config), usage = meters(config);
  const token = randomBytes(24).toString('hex'), next = randomBytes(24).toString('hex');
  let last, opening = false, refreshed = 0, ctx, pending, timer, address, stopped = false;
  const maximize = () => read(path.join(bus, 'window-settings.json')).maximize !== false;

  async function snapshot(manual, update) {
    // Share one scan across browser tabs. Mutations still apply in request order.
    const warnings = new Set();
    pending ||= sessions(warnings).then(rows => ({ rows, warnings: [...warnings] })).finally(() => { pending = undefined; });
    const result = await pending;
    const rows = result.rows.map(row => ({ ...row }));
    const live = windows(bus);
    if (!ctx || manual || Date.now() - refreshed > 10000) {
      ctx = profile(config.user);
      refreshed = Date.now();
    }
    for (const row of rows) annotate(row, live, ctx);
    const state = visibility(bus, rows, update);
    overlaps(state.rows);
    // Resolve edits against the real cwd before presenting the logical workspace.
    for (const row of state.rows) if (row.noFolder) row.cwd = noFolder;
    if (!stopped && update?.action !== 'preview') save(bus, 'attention.json', JSON.stringify({ key: next, time: Date.now(), count: waiting(state.rows).length }));
    return { ...state, ...ctx.view, warnings: result.warnings, connected: live.length,
      maximizeNew: maximize(), meters: usage(manual, ctx.baseline) };
  }

  async function open(key, cycle) {
    if (opening) throw new Error('Another chat is opening.');
    opening = true;
    try {
      const { rows } = await snapshot();
      let row;
      if (cycle) {
        const queue = waiting(rows);
        if (!queue.length) return false;
        row = queue[(queue.findIndex(item => item.key === last) + 1) % queue.length];
        last = row.key;
      } else row = rows.find(item => item.key === key);
      if (!row || row.status === 'Archived') throw new Error('This chat is archived or unavailable.');
      return await launch(config, row);
    } finally { opening = false; }
  }

  const server = http.createServer(async (req, res) => {
    const { url, method, headers } = req;
    const reply = (code, body = {}, mime = 'application/json') => {
      res.writeHead(code, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': mime === 'image/svg+xml' ? "default-src 'none'; sandbox; frame-ancestors 'none'" :
          "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" });
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      if (stopped || headers.host !== address) return reply(403);
      const navigation = url === '/' && method === 'GET' && headers['sec-fetch-mode'] === 'navigate';
      if (!navigation && ![undefined,'same-origin','none'].includes(headers['sec-fetch-site'])) return reply(403);
      if (method === 'GET') {
        if (url === '/health') {
          res.setHeader('X-Build', fingerprint(config));
          const nonce = headers['x-challenge'];
          if (/^[a-f0-9]{32}$/.test(nonce)) res.setHeader('X-Proof', createHmac('sha256', token).update(nonce).digest('hex'));
          res.setHeader('X-Workspace-Chat-Orchestrator', '1');
          return reply(204);
        }
        const asset = files.get(url);
        if (!asset || !fs.existsSync(asset[0])) return reply(404);
        return reply(200, fs.readFileSync(asset[0]), asset[1]);
      }
      if (method !== 'POST') return reply(405);
      if (url === '/api/next') {
        if (headers.origin || headers['content-length'] !== '0' || headers['x-workspace-next'] !== next) return reply(403);
        return reply(await open(null, true) ? 204 : 409);
      }
      if (headers.origin !== 'http://' + address || headers['x-deck'] !== token) return reply(403);
      const size = Number(headers['content-length']);
      if (!(size > 0 && size <= 8192)) return reply(400);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks).toString());
      if (!data || typeof data !== 'object' || Array.isArray(data) || Object.values(data).some(v => typeof v !== 'string')) return reply(400);
      if (url === '/api/list' || url === '/api/refresh') return reply(200, await snapshot(url === '/api/refresh'));
      if (url === '/api/visibility') return reply(200, await snapshot(false, data));
      if (url === '/api/window' && ['on','off'].includes(data.maximize)) {
        save(bus, 'window-settings.json', JSON.stringify({ maximize: data.maximize === 'on' }));
        return reply(200, { maximizeNew: maximize() });
      }
      if (url === '/api/open') {
        if (!data.key || Object.keys(data).length !== 1) return reply(400);
        return reply(200, { ok: true, focused: await open(data.key, false) === 'ok' });
      }
      if (url === '/api/stop') {
        if (opening) return reply(409);
        reply(200, { ok: true });
        shutdown();
        return;
      }
      return reply(404);
    } catch (err) {
      reply(400, { error: err.code || err instanceof SyntaxError ? 'Local data unavailable. Check permissions and retry.' : err.message });
    }
  });
  function shutdown() {
    stopped = true;
    clearInterval(timer);
    for (const name of ['online', 'attention.json', 'server.key', 'server.port']) fs.rmSync(path.join(bus, name), { force: true });
    server.close();
  }
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.listen(config.port, '127.0.0.1', () => {
    address = '127.0.0.1:' + server.address().port;
    fs.mkdirSync(bus, { recursive: true, mode: 0o700 });
    heartbeat(bus);
    save(bus, 'server.key', token);
    save(bus, 'server.port', String(server.address().port));
    timer = setInterval(() => {
      try {
        heartbeat(bus);
        if (windows(bus).length && !pending) void snapshot().catch(() => {});
      } catch {}
    }, 8000);
  });
  return server;
}

if (require.main === module) {
  delete process.env.ELECTRON_RUN_AS_NODE;
  dashboard({ home: os.homedir(), ...JSON.parse(Buffer.from(process.argv[2], 'base64').toString()) });
}

module.exports = { dashboard, waiting };
