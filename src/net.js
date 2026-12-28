import { ROOM_ID } from './config.js';
import { openLan } from './lan.js';

const PEER_OPTS = {
  host: '0.peerjs.com', port: 443, path: '/', secure: true, debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Only the first browser owns the shared v10 id. A guest needs a unique peer
// id, but generating one here avoids a second HTTP round trip to /peerjs/id.
function guestId() {
  return 'mw-guest-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
}

export class Net {
  constructor() {
    this.role = 'none';
    this.peer = null;
    this.hostConn = null;
    this.conns = new Map();
    this.handlers = {};
    this.generation = 0;
    this.lan = document.documentElement.hasAttribute('data-lan');
  }

  on(evt, fn) { this.handlers[evt] = fn; }
  emit(evt, ...args) { this.handlers[evt]?.(...args); }

  async connect(status = () => {}) {
    this.close();
    const generation = this.generation;
    if (this.lan) {
      status('Joining the LAN match...');
      const room = openLan(conn => this.accept(conn), () => this.lost(room));
      this.peer = room;
      const role = await room.ready;
      if (generation !== this.generation) return 'cancelled';
      if (role === 'client') this.listenToHost(room, room.host);
      if (role === 'failed') this.destroyPeer();
      return this.role = role;
    }
    // A browser without a PeerJS runtime can still play local practice.
    if (!window.Peer) return this.role = 'offline';
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(500 + Math.random() * 700);
      if (generation !== this.generation) return 'cancelled';
      status(attempt ? 'Retrying the office connection...' : 'Looking for the office...');
      const hosted = await this.attempt(true);
      if (generation !== this.generation) return 'cancelled';
      if (hosted === 'ok') return this.role = 'host';
      if (hosted !== 'taken') continue;
      status('Office found. Connecting to the host...');
      const joined = await this.attempt(false);
      if (generation !== this.generation) return 'cancelled';
      if (joined === 'ok') return this.role = 'client';
    }
    // A failed network join must never create a second, private match.
    return this.role = 'failed';
  }

  attempt(hosting) {
    return new Promise(resolve => {
      let peer;
      try { peer = new window.Peer(hosting ? ROOM_ID : guestId(), PEER_OPTS); }
      catch { resolve('failed'); return; }
      this.peer = peer;
      let done = false;
      const finish = result => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.cancelAttempt = null;
        if (result !== 'ok' && this.peer === peer) this.destroyPeer();
        resolve(result);
      };
      const timer = setTimeout(() => finish('failed'), hosting ? 10000 : 15000);
      this.cancelAttempt = () => finish('cancelled');
      if (hosting) peer.on('connection', conn => {
        if (this.peer === peer) this.accept(conn);
      });
      peer.on('open', () => {
        if (this.peer !== peer) return;
        if (done) {
          if (hosting) this.emit('discoverable', true);
          return;
        }
        if (hosting) return finish('ok');
        let conn;
        try { conn = peer.connect(ROOM_ID, { reliable: true }); }
        catch { return finish('failed'); }
        if (!conn) return finish('failed');
        this.listenToHost(peer, conn, () => finish('failed'));
        conn.on('open', () => finish('ok'));
      });
      peer.on('error', error => {
        if (this.peer !== peer) return;
        if (!done) return finish(hosting && error.type === 'unavailable-id' ? 'taken' : 'failed');
        // Broker connectivity and the established game channel are independent.
        // A failed offer from another player must not end a working match.
        if (hosting && error.type === 'unavailable-id') this.lost(peer);
        else if (!hosting && !this.hostConn?.open) this.lost(peer);
      });
      peer.on('disconnected', () => {
        if (this.peer !== peer) return;
        if (!done) return finish('failed');
        if (!hosting) return;
        this.emit('discoverable', false);
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          if (this.peer !== peer || peer.open) return;
          try { peer.reconnect(); } catch { this.lost(peer); }
        }, 1500);
      });
      peer.on('close', () => {
        if (!done) finish('failed');
        else this.lost(peer);
      });
    });
  }

  listenToHost(peer, conn, failed) {
    this.hostConn = conn;
    conn.on('data', msg => {
      if (this.hostConn === conn) this.emit('message', msg, 'host');
    });
    const gone = () => {
      if (this.hostConn !== conn) return;
      if (this.role === 'client') this.lost(peer);
      else failed?.();
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  lost(peer) {
    if (this.peer !== peer) return;
    this.close();
    this.emit('hostLost');
  }

  accept(conn) {
    const owner = this.peer;
    conn.on('data', msg => {
      if (owner !== this.peer || !msg || typeof msg !== 'object') return;
      if (msg.type === 'join' && msg.player?.id && !conn.pid) {
        const id = String(msg.player.id).slice(0, 40);
        if (this.conns.has(id)) return conn.close();
        conn.pid = id;
        this.conns.set(id, conn);
      }
      if (this.conns.get(conn.pid) === conn) this.emit('message', msg, conn.pid);
    });
    const gone = () => {
      if (conn.pid && this.conns.get(conn.pid) === conn) {
        this.conns.delete(conn.pid);
        this.emit('peerLeft', conn.pid);
      }
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  send(msg) {
    if (this.hostConn?.open) this.hostConn.send(msg);
  }

  sendTo(id, msg) {
    const c = this.conns.get(id);
    if (c?.open) c.send(msg);
  }

  broadcast(msg, except = null) {
    for (const [id, c] of this.conns) if (id !== except && c.open) c.send(msg);
  }

  kick(id, msg) {
    const c = this.conns.get(id);
    if (!c) return;
    if (msg) try { c.send(msg); } catch { /* closed */ }
    setTimeout(() => { try { c.close(); } catch { /* closed */ } }, 250);
    this.conns.delete(id);
  }

  destroyPeer() {
    // Invalidate callbacks before closing. PeerJS can emit close and
    // disconnected synchronously, including during a failed join attempt.
    const peer = this.peer;
    this.peer = null;
    this.hostConn = null;
    this.conns.clear();
    clearTimeout(this.reconnectTimer);
    this.cancelAttempt?.();
    try { peer?.destroy(); } catch { /* already closed */ }
  }

  close() {
    this.generation++;
    this.role = 'none';
    this.destroyPeer();
  }
}
