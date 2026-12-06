#!/usr/bin/env node
// Serve the standalone design preview and reload open tabs when its contents change.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { parseArgs } = require('node:util');

const { values } = parseArgs({ options: {
  html: { type: 'string' },
  port: { type: 'string', default: '5178' },
} });
const file = values.html
  ? path.resolve(values.html)
  : path.resolve(__dirname, '../docs/design/four-column-day.html');
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid preview port');

const clients = new Set();
let snapshot;

function load() {
  const source = fs.readFileSync(file, 'utf8');
  if (!/<\/html>\s*$/i.test(source)) throw new Error('Waiting for a complete HTML file');
  const version = createHash('sha256').update(source).digest('hex');
  if (version === snapshot?.version) return;
  const client = `<script>
    (() => {
      const events = new EventSource('/_preview/events');
      events.onmessage = event => {
        if (event.data === '${version}') return;
        events.close();
        location.reload();
      };
    })();
  </script>`;
  // Only the HTTP preview needs a same-origin connection. The file stays offline.
  const page = source.replace("connect-src 'none'", "connect-src 'self'")
    .replace(/<\/body>(?=\s*<\/html>\s*$)/i, () => client + '</body>');
  snapshot = { version, page };
  for (const stream of clients) stream.write('data: ' + version + '\n\n');
}

load();
// Watching the path also catches editors that replace their output via rename.
fs.watchFile(file, { interval: 250 }, () => {
  try { load(); }
  catch (error) { console.error('Preview update pending:', error.message); }
});

const server = http.createServer((req, res) => {
  const pathname = (req.url || '/').split('?', 1)[0];
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (pathname === '/_preview/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.write('retry: 750\ndata: ' + snapshot.version + '\n\n');
    clients.add(res);
    res.on('close', () => clients.delete(res));
    return;
  }
  if (pathname !== '/') {
    res.writeHead(pathname === '/favicon.ico' ? 204 : 404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(req.method === 'HEAD' ? undefined : snapshot.page);
});

server.on('error', error => {
  console.error('Design preview:', error.message);
  fs.unwatchFile(file);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log('http://127.0.0.1:' + server.address().port + '/');
});
