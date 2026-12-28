// Only pages served by the optional LAN launcher use this transport. The
// invite stays in the URL fragment and is never sent to a third-party host.
export function openLan(accept, lost) {
  const token = new URLSearchParams(location.hash.slice(1)).get('lan');
  if (!/^[a-f0-9]{32}$/.test(token || '')) return { ready: Promise.resolve('failed') };
  const url = new URL('/office', location.origin);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url, 'mw-v10-' + token);
  const channels = new Map();
  const timer = setTimeout(() => socket.close(), 8000);
  let resolveRole, role;
  const ready = new Promise(resolve => { resolveRole = resolve; });

  // Present each guest as a separate ordered channel to the existing Host.
  function channel(id) {
    const events = {};
    const conn = {
      open: true,
      on(event, fn) { events[event] = fn; },
      receive(message) { events.data?.(message); },
      send(message) {
        if (conn.open && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify([id, message]));
      },
      close() {
        if (!conn.open) return;
        conn.send(null);
        conn.open = false;
        channels.delete(id);
        events.close?.();
      },
    };
    channels.set(id, conn);
    return conn;
  }

  const room = { ready, destroy() { clearTimeout(timer); socket.close(); } };
  socket.onmessage = event => {
    const [id, message] = JSON.parse(event.data);
    if (!role) {
      if (id !== 0 || !['host', 'client'].includes(message)) return socket.close();
      clearTimeout(timer);
      role = message;
      if (role === 'client') room.host = channel(0);
      resolveRole(role);
      return;
    }
    if (message === null) {
      channels.get(id)?.close();
      return;
    }
    if (role === 'host' && !channels.has(id)) accept(channel(id));
    channels.get(id)?.receive(message);
  };
  socket.onclose = () => {
    clearTimeout(timer);
    if (!role) resolveRole('failed');
    else lost();
  };
  return room;
}
