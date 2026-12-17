// Local stand-in for `vercel dev`: serves public/ and routes /api/<name> to api/<name>.js (GET/POST/OPTIONS exports).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
for (const f of ['.env.local', '.env']) {
  const p = join(root, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const PORT = Number(process.env.PORT || 3030);

createServer(async (req, res) => {
  try {
    let url = new URL(req.url, `http://${req.headers.host}`);
    const m = url.pathname.match(/^\/m\/([\w-]+)\.json$/);
    if (m) url = new URL(`/api/manifest?id=${m[1]}`, url);
    const sm = url.pathname.match(/^\/s\/([0-9a-f]{16})\.json$/);
    if (sm) url = new URL(`/api/manifest?key=${sm[1]}`, url);
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^\w-]/g, '');
      const mod = await import(join(root, 'api', `${name}.js`) + `?t=${Date.now()}`);
      const handler = mod[req.method];
      if (!handler) { res.writeHead(405).end(); return; }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const ctl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctl.abort(); }); // client went away (barge-in): cancel upstream
      const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), signal: ctl.signal });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      // Stream chunks as they arrive (SSE); don't buffer the whole body.
      if (response.body) { try { for await (const c of response.body) res.write(c); } catch (e) { if (!ctl.signal.aborted) throw e; } }
      res.end();
      return;
    }
    let p = normalize(decodeURIComponent(url.pathname));
    if (p.endsWith('/')) p += 'index.html';
    let file = join(root, 'public', p);
    // pushState SPA fixtures: extension-less deep links fall back to the app shell.
    const spa = p.match(/^\/fixtures\/(shop-admin)\/(?!.*\.)/);
    if (spa && !(await stat(file).catch(() => null))) file = join(root, 'public', 'fixtures', spa[1], 'index.html');
    if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') {
      // Like Vercel: unknown paths get public/404.html when it exists.
      const page = await readFile(join(root, 'public', '404.html')).catch(() => null);
      if (page) { res.writeHead(404, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }).end(page); return; }
      res.writeHead(404).end('not found'); return;
    }
    console.error(e);
    res.writeHead(500).end(String(e.message));
  }
}).listen(PORT, () => console.log(`dev server http://localhost:${PORT}`));
