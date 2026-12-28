// Optional single-room transport for trusted local networks. The first
// browser still runs Host. The server only routes messages to and from it.
const { WebSocketServer, WebSocket } = require('ws');
const { randomBytes } = require('node:crypto');

function attachLan(server) {
  const token = randomBytes(16).toString('hex');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const guests = new Map();
  let host, serial = 0;

  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/office' || req.headers.origin !== 'http://' + req.headers.host ||
        req.headers['sec-websocket-protocol'] !== 'mw-v11-' + token || guests.size >= 15) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  function send(ws, id, data) {
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 1024 * 1024) return ws.terminate();
    ws.send(JSON.stringify([id, data]));
  }

  wss.on('connection', ws => {
    const id = host ? ++serial : 0;
    if (id) guests.set(id, ws);
    else host = ws;
    send(ws, 0, id ? 'client' : 'host');
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw, binary) => {
      let frame;
      try { if (!binary) frame = JSON.parse(raw); } catch { /* invalid frame */ }
      if (!Array.isArray(frame) || frame.length !== 2) return ws.close(1008);
      const [to, data] = frame;
      if (data !== null && (!data || typeof data !== 'object' || typeof data.type !== 'string')) return ws.close(1008);
      if (ws === host) {
        const guest = guests.get(to);
        if (data === null) guest?.close();
        else send(guest, 0, data);
      } else if (guests.get(id) === ws && data) {
        // Guest-supplied destinations are ignored. Guests never send directly to each other.
        send(host, id, data);
      }
    });
    ws.on('close', () => {
      if (ws === host) {
        host = null;
        const old = [...guests.values()];
        guests.clear();
        // Use the game's existing host migration and fresh join handshake.
        for (const guest of old) guest.close(1012, 'Host left');
      } else if (guests.delete(id)) send(host, id, null);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, 10000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
  return token;
}
module.exports = { attachLan };
