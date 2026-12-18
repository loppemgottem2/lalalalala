// Smoke test for the online server: two clients quick-match, throw, and
// verify snapshots/events arrive. Usage: node tools/netcheck.mjs [url]
import WebSocket from 'ws';
import { isSnapshot, decodeSnapshot } from '../src/shared/protocol.js';
import { throwerFrame } from '../src/shared/constants.js';
const url = process.argv[2] || 'ws://localhost:3000/ws';
function mk(name) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const c = { ws, name, snaps: 0, events: {}, match: null, last: null };
    ws.on('message', (data, bin) => {
      if (bin) { const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); if (isSnapshot(buf)) { c.snaps++; c.last = decodeSnapshot(buf); } return; }
      const m = JSON.parse(data.toString());
      if (m.t === 'match') c.match = m;
      if (m.t === 'ev') for (const e of m.ev) c.events[e.type] = (c.events[e.type] || 0) + 1;
      if (m.t === 'welcome') resolve(c);
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, head: 'foam', loadout: ['tomato', 'brick'] })));
  });
}
const a = await mk('Alice');
const b = await mk('Bob');
a.ws.send(JSON.stringify({ t: 'quick' }));
b.ws.send(JSON.stringify({ t: 'quick' }));
await new Promise((r) => setTimeout(r, 3500));
console.log('match started:', !!a.match, !!b.match, 'teams', a.match?.team, b.match?.team);
// throw a few bricks/tomatoes straight-ish at the other head
const fr = throwerFrame(a.match.team, 0);
for (let i = 0; i < 6; i++) {
  a.ws.send(JSON.stringify({ t: 'throw', item: i % 2 ? 'brick' : 'tomato', dir: [-0.09, 0.06, a.match.team === 0 ? -1 : 1], power: 0.8, seq: i }));
  await new Promise((r) => setTimeout(r, 700));
}
await new Promise((r) => setTimeout(r, 1500));
console.log('A snaps', a.snaps, 'events', a.events);
console.log('B snaps', b.snaps, 'events', b.events);
console.log('last snapshot phase', a.last?.phase, 'projs', a.last?.projs.length, 'head1', a.last?.heads[1].map((v) => v.toFixed(3)).join(','));
a.ws.close(); b.ws.close();
setTimeout(() => process.exit(0), 300);
