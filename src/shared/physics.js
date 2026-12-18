import RAPIER from '@dimforge/rapier3d-compat';

let ready = null;

// Rapier ships its WebAssembly inline, so the same call works in the browser
// and in Node. Initialise once and share the module.
export function loadPhysics() {
  if (!ready) ready = RAPIER.init().then(() => RAPIER);
  return ready;
}
