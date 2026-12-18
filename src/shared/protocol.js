// Wire format. Control messages are JSON; world snapshots (sent ~30x a second)
// are packed into a Float32Array to keep bandwidth low.

const SNAP_MAGIC = 7331;
const HEADER = 10;

export function encodeSnapshot(s) {
  const n = HEADER + s.heads.length * 7 + 1 + s.projs.length * 9;
  const a = new Float32Array(n);
  let i = 0;
  a[i++] = SNAP_MAGIC;
  a[i++] = s.tick;
  a[i++] = s.clock;
  a[i++] = s.phase;
  a[i++] = s.phaseEnd;
  a[i++] = s.round;
  a[i++] = s.score[0];
  a[i++] = s.score[1];
  a[i++] = s.timeScale;
  a[i++] = s.heads.length;
  for (const h of s.heads) for (let k = 0; k < 7; k++) a[i++] = h[k];
  a[i++] = s.projs.length;
  for (const p of s.projs) for (let k = 0; k < 9; k++) a[i++] = p[k];
  return a.buffer;
}

export function isSnapshot(buf) {
  return buf.byteLength >= HEADER * 4 && new Float32Array(buf, 0, 1)[0] === SNAP_MAGIC;
}

export function decodeSnapshot(buf) {
  const a = new Float32Array(buf);
  let i = 1;
  const s = {
    tick: a[i++],
    clock: a[i++],
    phase: a[i++],
    phaseEnd: a[i++],
    round: a[i++],
    score: [a[i++], a[i++]],
    timeScale: a[i++],
    heads: [],
    projs: [],
  };
  const nh = a[i++];
  for (let h = 0; h < nh; h++) {
    s.heads.push(Array.from(a.subarray(i, i + 7)));
    i += 7;
  }
  const np = a[i++];
  for (let p = 0; p < np; p++) {
    const r = Array.from(a.subarray(i, i + 9));
    r[0] = Math.round(r[0]);
    r[1] = Math.round(r[1]);
    s.projs.push(r);
    i += 9;
  }
  return s;
}

export const MSG = {
  // client -> server
  HELLO: 'hello',
  QUICK: 'quick',
  CREATE: 'create',
  JOIN: 'join',
  LEAVE: 'leave',
  START: 'start',
  THROW: 'throw',
  REMATCH: 'rematch',
  PING: 'ping',
  // server -> client
  WELCOME: 'welcome',
  LOBBY: 'lobby',
  MATCH: 'match',
  EVENTS: 'ev',
  REJECT: 'reject',
  ERROR: 'error',
  PONG: 'pong',
  LEFT: 'left',
};
