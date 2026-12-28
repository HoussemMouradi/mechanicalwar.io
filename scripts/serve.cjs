// Local practice and GitHub Pages need no build step. Only --lan listens
// beyond loopback and enables the invite-only WebSocket room.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { networkInterfaces } = require('node:os');
const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 4173);
const lan = process.argv.includes('--lan');
const share = lan && !process.argv.includes('--loopback');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end(); return; }
  if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
  if (pathname === '/') pathname = '/index.html';
  if (lan) {
    // Do not expose the working tree or other installed packages to the LAN.
    if (pathname === '/cannon-es.js') pathname = '/node_modules/cannon-es/dist/cannon-es.js';
    else if (!/^\/(?:index\.html|styles\.css|src\/[\w-]+\.js|assets\/(?:[\w.-]+|yard\/[\w-]+\.webp)|vendor\/peerjs-[\w.]+\.js|three\/(?:build\/three\.module|examples\/jsm\/[\w/-]+)\.js)$/.test(pathname)) {
      res.writeHead(404).end(); return;
    }
    if (pathname.startsWith('/three/')) pathname = '/node_modules' + pathname;
  }
  const file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    if (lan && pathname === '/index.html') {
      body = body.toString().replace('<html lang="en">', '<html lang="en" data-lan>')
        .replace('https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js', '/cannon-es.js')
        .replaceAll('https://cdn.jsdelivr.net/npm/three@0.160.0/', '/three/')
        .replace('<link rel="preconnect" href="https://cdn.jsdelivr.net">', '');
    }
    if (lan && pathname === '/styles.css') body = body.toString().replace(/^@import [^\n]+/, '');
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
});
const token = lan && require('./lan.cjs').attachLan(server);
server.listen(port, share ? '0.0.0.0' : '127.0.0.1', () => {
  const base = ip => 'http://' + ip + ':' + server.address().port + '/';
  if (!lan) return console.log('Mechanical War: ' + base('127.0.0.1'));
  console.log('Open the same link on every PC on your trusted LAN. Keep this window open.');
  let interfaces = {};
  if (share) {
    try { interfaces = networkInterfaces(); }
    catch { console.log('Replace 127.0.0.1 below with this PC’s LAN address for other players.'); }
  }
  for (const nic of Object.values(interfaces).flat()) {
    if (nic.family === 'IPv4' && !nic.internal) console.log(base(nic.address) + '#lan=' + token);
  }
  console.log('On this PC only: ' + base('127.0.0.1') + '#lan=' + token);
});
