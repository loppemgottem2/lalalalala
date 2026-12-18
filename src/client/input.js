// Pointer / keyboard / touch input for aiming and throwing.
//  - Aim with the mouse (or finger: the reticle sits a little above it).
//  - Hold the left button / finger / Space to wind up, release to throw.
//  - Right button or Shift: zoom. 1-4 / wheel / Q,E: pick an object. Esc: pause.

export const CHARGE_TIME = 0.85;

export class Input {
  constructor(stage) {
    this.stage = stage;
    this.enabled = false;
    this.aim = { x: innerWidth / 2, y: innerHeight / 2 };
    this.touch = false;
    this.charging = false;
    this.chargeStart = 0;
    this.zoomHeld = false;
    this.zoomToggle = false;
    this.onFire = null;
    this.onSelect = null;
    this.onCycle = null;
    this.onPause = null;
    this.onChargeStart = null;
    this._pointerId = null;
    this._spaceDown = false;
    this._bind();
  }

  get zoom() {
    return this.zoomHeld || this.zoomToggle;
  }

  power(now = performance.now() / 1000) {
    if (!this.charging) return 0;
    return Math.min(1, (now - this.chargeStart) / CHARGE_TIME);
  }

  _startCharge() {
    if (!this.enabled || this.charging) return;
    this.charging = true;
    this.chargeStart = performance.now() / 1000;
    this.onChargeStart?.();
  }

  _release() {
    if (!this.charging) return;
    const p = this.power();
    this.charging = false;
    if (this.enabled) this.onFire?.(p);
  }

  cancel() {
    this.charging = false;
    this.zoomHeld = false;
    this._pointerId = null;
  }

  _bind() {
    const el = this.stage;
    const setAim = (e) => {
      const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
      this.touch = e.pointerType === 'touch';
      this.aim.x = e.clientX;
      this.aim.y = e.clientY - (touch ? 70 : 0);
    };
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      setAim(e);
      if (e.pointerType === 'mouse' && e.button === 2) {
        this.zoomHeld = true;
        e.preventDefault();
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this._pointerId !== null) return;
      this._pointerId = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      this._startCharge();
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (this._pointerId !== null && e.pointerId !== this._pointerId && e.pointerType === 'touch') return;
      setAim(e);
    });
    const up = (e) => {
      if (e.pointerType === 'mouse' && e.button === 2) {
        this.zoomHeld = false;
        return;
      }
      if (e.pointerId !== this._pointerId) return;
      this._pointerId = null;
      setAim(e);
      this._release();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this._pointerId) {
        this._pointerId = null;
        this.charging = false;
      }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.onCycle?.(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false },
    );

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        this.onPause?.();
        return;
      }
      if (!this.enabled) return;
      if (e.key >= '1' && e.key <= '4') this.onSelect?.(Number(e.key) - 1);
      else if (e.key === 'q' || e.key === 'Q') this.onCycle?.(-1);
      else if (e.key === 'e' || e.key === 'E') this.onCycle?.(1);
      else if (e.key === 'Shift') this.zoomHeld = true;
      else if (e.code === 'Space') {
        e.preventDefault();
        if (!this._spaceDown) {
          this._spaceDown = true;
          this._startCharge();
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.zoomHeld = false;
      if (e.code === 'Space') {
        this._spaceDown = false;
        if (this._pointerId === null) this._release();
      }
    });
    window.addEventListener('blur', () => this.cancel());
  }
}
