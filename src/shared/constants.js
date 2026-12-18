// Shared constants used by the browser client, the local (vs bot) simulation
// and the online game server. Units are metres, kilograms and seconds.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 30;
export const GRAVITY = -9.81;

export const ARENA = {
  podiumDistance: 7.0, // distance between the two podium centres
  podiumHeight: 1.05, // height of the podium top surface
  podiumRadius: 0.36, // radius of the podium top
  roomHalfWidth: 9,
  roomHalfLength: 13,
  roomHeight: 7.5,
};

export const MATCH = {
  roundsToWin: 3,
  roundTime: 75, // seconds before the round is decided on points
  countdown: 3,
  roundOverTime: 4,
  slowMoTime: 1.6, // real seconds of slow motion after a knockout
  slowMoScale: 0.3,
  koHeight: ARENA.podiumHeight - 0.3, // head base below this = knocked off
  maxProjectiles: 48,
  projectileLifetime: 14,
};

export const PHASE = {
  WAITING: 0,
  COUNTDOWN: 1,
  PLAYING: 2,
  ROUND_OVER: 3,
  MATCH_OVER: 4,
};

export const TEAM_NAMES = ['Blue', 'Red'];
export const TEAM_COLORS = ['#2f7bff', '#ff3b30'];

// The visual head mesh is modelled in real centimetres and scaled up by this
// factor so it reads well across the arena.
export const HEAD_SCALE = 1.3;
export const HEAD_CM = (HEAD_SCALE / 100);

// Every head sits on a small weighted stand (a heavy rubber-footed disc).
export const HEAD_BASE = { r: 0.11, h: 0.026 };

// Physics colliders of a head, in metres, in the head's local frame.
// The local origin is the centre of the bottom of the stand; +Z is the face.
export const HEAD_COLLIDERS = [
  // weighted stand
  { type: 'roundCylinder', hh: 0.008, r: 0.105, border: 0.005, pos: [0, 0.013, 0], massFrac: 0.5 },
  // neck: total half height = hh + border
  { type: 'roundCylinder', hh: 0.068, r: 0.05, border: 0.012, pos: [0, 0.106, 0], massFrac: 0.14 },
  // cranium
  { type: 'ball', r: 0.114, pos: [0, 0.288, -0.014], massFrac: 0.26 },
  // jaw / face
  { type: 'ball', r: 0.074, pos: [0, 0.204, 0.03], massFrac: 0.08 },
  // nose
  { type: 'ball', r: 0.028, pos: [0, 0.231, 0.108], massFrac: 0.02 },
];
export const HEAD_CENTER_Y = 0.25; // a good point to aim at, local frame

export function teamSign(team) {
  return team === 0 ? 1 : -1;
}

export function podiumCenter(team) {
  return { x: 0, y: ARENA.podiumHeight, z: (teamSign(team) * ARENA.podiumDistance) / 2 };
}

// Where a thrower stands: beside and a little behind their own podium, so the
// enemy head is straight ahead and their own head is in the corner of the view.
// slot 0 stands right of their podium (right hand), slot 1 left (left hand).
export function throwerFrame(team, slot = 0) {
  const s = teamSign(team);
  const fwd = { x: 0, y: 0, z: -s };
  const right = { x: s, y: 0, z: 0 };
  const side = slot === 0 ? 1 : -1;
  const cam = {
    x: right.x * 1.25 * side,
    y: 1.8,
    z: s * (ARENA.podiumDistance / 2 + 1.5),
  };
  const hand = {
    x: cam.x + right.x * 0.25 * side,
    y: cam.y - 0.32,
    z: cam.z + fwd.z * 0.45,
  };
  return { cam, hand, fwd, right };
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}
