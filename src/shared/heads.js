// Head types. They share one mannequin shape; what changes is how heavy and
// grippy they are, how they react to impacts and what they are made of.

export const HEADS = [
  {
    id: 'foam',
    name: 'Foam Head',
    desc: 'Classic styrofoam wig head. Light but grippy. Dents on impact.',
    price: 0,
    mass: 6.0,
    friction: 0.9,
    restitution: 0.08,
    linDamp: 0.15,
    angDamp: 0.4,
    material: 'foam',
  },
  {
    id: 'gel',
    name: 'Ballistic Gel Head',
    desc: 'Clear ballistic gelatin. Jiggles and soaks up hits.',
    price: 250,
    mass: 6.2,
    friction: 0.95,
    restitution: 0.0,
    linDamp: 0.7,
    angDamp: 1.6,
    material: 'gel',
  },
  {
    id: 'wood',
    name: 'Carved Wood Head',
    desc: 'Solid beech. Heavier, but slides on smooth wood.',
    price: 400,
    mass: 7.0,
    friction: 0.82,
    restitution: 0.3,
    linDamp: 0.1,
    angDamp: 0.3,
    material: 'wood',
  },
  {
    id: 'dummy',
    name: 'Crash Test Dummy',
    desc: 'Built for impacts. Heavy vinyl skin over a steel core.',
    price: 700,
    mass: 7.4,
    friction: 0.83,
    restitution: 0.2,
    linDamp: 0.2,
    angDamp: 0.5,
    material: 'dummy',
  },
  {
    id: 'metal',
    name: 'Steel Head',
    desc: 'Polished steel. Very heavy, very slippery, very loud.',
    price: 1200,
    mass: 9.5,
    friction: 0.58,
    restitution: 0.35,
    linDamp: 0.05,
    angDamp: 0.2,
    material: 'metal',
  },
];

const HEAD_MAP = Object.fromEntries(HEADS.map((h) => [h.id, h]));

export function getHead(id) {
  return HEAD_MAP[id] || HEADS[0];
}

export const HEAD_INDEX = Object.fromEntries(HEADS.map((h, i) => [h.id, i]));
