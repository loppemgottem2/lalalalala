// In-match heads-up display (DOM overlay).

import { PHASE, TEAM_COLORS, ARENA, podiumCenter, teamSign } from '../shared/constants.js';
import { getItem } from '../shared/items.js';
import { getHead } from '../shared/heads.js';
import { getThumb } from './thumbs.js';
import { CHARGE_TIME } from './input.js';

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class Hud {
  constructor(root) {
    this.root = root;
    root.innerHTML = '';
    this.top = el('div', 'hud-top');
    this.teamCards = [el('div', 'team-card team-0'), el('div', 'team-card team-1')];
    this.scoreBox = el('div', 'scorebox');
    this.pips = [el('div', 'pips pips-0'), el('div', 'pips pips-1')];
    this.timer = el('div', 'timer', '0:00');
    this.roundLabel = el('div', 'round-label', 'ROUND 1');
    const mid = el('div', 'score-mid');
    mid.append(this.timer, this.roundLabel);
    this.scoreBox.append(this.pips[0], mid, this.pips[1]);
    this.top.append(this.teamCards[0], this.scoreBox, this.teamCards[1]);

    this.bannerEl = el('div', 'banner');
    this.toasts = el('div', 'toasts');
    this.marks = el('div', 'hitmarks');
    this.vignette = el('div', 'hurt-vignette');
    this.slotsEl = el('div', 'slots');
    this.cross = el(
      'div',
      'crosshair',
      `<svg viewBox="0 0 64 64" width="64" height="64">
        <circle class="ch-cool" cx="32" cy="32" r="22" />
        <circle class="ch-power" cx="32" cy="32" r="22" />
        <circle class="ch-dot" cx="32" cy="32" r="2.2" />
        <path class="ch-ticks" d="M32 4v8M32 52v8M4 32h8M52 32h8" />
      </svg>`,
    );
    this.powerCircle = this.cross.querySelector('.ch-power');
    this.coolCircle = this.cross.querySelector('.ch-cool');
    this.circ = 2 * Math.PI * 22;
    this.powerCircle.style.strokeDasharray = `${this.circ}`;
    this.coolCircle.style.strokeDasharray = `${this.circ}`;

    this.pauseBtn = el('button', 'hud-btn pause-btn', '<span></span><span></span>');
    this.pauseBtn.title = 'Pause (Esc)';
    this.zoomBtn = el('button', 'hud-btn zoom-btn', '⌕');
    this.zoomBtn.title = 'Zoom';
    this.net = el('div', 'net-stat');
    this.fps = el('div', 'fps-stat');
    this.hint = el('div', 'controls-hint', 'Hold <b>click</b> to wind up, release to throw · <b>1-4</b>/wheel pick · <b>right-click</b> zoom');

    root.append(
      this.vignette,
      this.top,
      this.bannerEl,
      this.marks,
      this.slotsEl,
      this.cross,
      this.pauseBtn,
      this.zoomBtn,
      this.net,
      this.fps,
      this.hint,
    );
    // toasts live outside the HUD so menus can show them too
    document.body.append(this.toasts);
    this.miniCanvases = [];
    this.slots = [];
    this._bannerTimer = null;
    this.visible = false;
    this.hide();
  }

  show() {
    this.root.classList.remove('hidden');
    this.visible = true;
  }

  hide() {
    this.root.classList.add('hidden');
    this.visible = false;
  }

  setup(info, loadout) {
    this.info = info;
    this.loadout = loadout;
    const youTeam = info.team;
    for (const team of [0, 1]) {
      const card = this.teamCards[team];
      const members = info.players.filter((p) => p.team === team).sort((a, b) => a.slot - b.slot);
      const head = getHead(info.teamHead[team]);
      card.innerHTML = '';
      const names = el('div', 'tc-names');
      for (const p of members) {
        const n = el('div', 'tc-name' + (p.id === info.you ? ' you' : ''), esc(p.name) + (p.id === info.you ? ' <i>YOU</i>' : p.bot ? ' <i class="bot">BOT</i>' : ''));
        names.append(n);
      }
      const headRow = el('div', 'tc-head', `${esc(head.name)}`);
      const mini = el('canvas', 'mini-podium');
      mini.width = mini.height = 96;
      this.miniCanvases[team] = mini;
      const textCol = el('div', 'tc-text');
      textCol.append(names, headRow);
      if (team === 0) card.append(mini, textCol);
      else card.append(textCol, mini);
      card.classList.toggle('mine', team === youTeam);
    }
    this.renderPips([0, 0]);

    this.slotsEl.innerHTML = '';
    this.slots = loadout.map((id, i) => {
      const it = getItem(id);
      const s = el('button', 'slot');
      s.tabIndex = -1;
      s.addEventListener('click', () => {
        s.blur(); // keep Space (charge) from re-pressing the slot
        this.onSlot?.(i);
      });
      s.innerHTML = `
        <img alt="" src="${getThumb(id)}" draggable="false" />
        <span class="slot-key">${i + 1}</span>
        <span class="slot-name">${esc(it.name)}</span>
        <span class="slot-cool"></span>
        <span class="slot-sec"></span>`;
      s.dataset.index = i;
      this.slotsEl.append(s);
      return { el: s, cool: s.querySelector('.slot-cool'), sec: s.querySelector('.slot-sec'), id, wasReady: true };
    });
    this.selected = -1;
    this.bannerEl.className = 'banner';
    this.marks.innerHTML = '';
    this.toasts.innerHTML = '';
    this.hint.classList.remove('gone');
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => this.hint.classList.add('gone'), 12000);
  }

  renderPips(score) {
    const n = this.info ? this.info.roundsToWin : 3;
    for (const team of [0, 1]) {
      let html = '';
      for (let i = 0; i < n; i++) html += `<span class="pip${i < score[team] ? ' on' : ''}"></span>`;
      this.pips[team].innerHTML = html;
    }
  }

  select(i) {
    if (i === this.selected) return;
    this.selected = i;
    this.slots.forEach((s, k) => s.el.classList.toggle('selected', k === i));
  }

  /** @param s interpolated match state, @param host for cooldowns */
  update(s, host, input, { showCross = true } = {}) {
    if (!s) return;
    const clock = s.clock;
    let timeText = '';
    if (s.phase === PHASE.PLAYING) timeText = fmtTime(s.phaseEnd - clock);
    else if (s.phase === PHASE.COUNTDOWN) timeText = fmtTime(this.info.roundTime);
    else timeText = '0:00';
    if (timeText !== this._timeText) {
      this._timeText = timeText;
      this.timer.textContent = timeText;
      this.timer.classList.toggle('low', s.phase === PHASE.PLAYING && s.phaseEnd - clock < 10.5);
    }
    const roundText = `ROUND ${s.round}`;
    if (roundText !== this._roundText) {
      this._roundText = roundText;
      this.roundLabel.textContent = roundText;
    }
    const scoreKey = `${s.score[0]}-${s.score[1]}`;
    if (scoreKey !== this._scoreKey) {
      this._scoreKey = scoreKey;
      this.renderPips(s.score);
    }

    // mini podium maps (top-down, "up" is toward the enemy of the local player)
    const sign = teamSign(this.info.team);
    for (const team of [0, 1]) {
      const c = this.miniCanvases[team];
      if (!c) continue;
      const ctx = c.getContext('2d');
      const W = c.width;
      const scale = (W * 0.42) / ARENA.podiumRadius;
      const pc = podiumCenter(team);
      const h = s.heads[team];
      const dx = (h[0] - pc.x) * sign;
      const dz = (h[2] - pc.z) * sign;
      const off = Math.hypot(dx, dz);
      const fallen = h[1] < ARENA.podiumHeight - 0.05;
      ctx.clearRect(0, 0, W, W);
      ctx.save();
      ctx.translate(W / 2, W / 2);
      ctx.beginPath();
      ctx.arc(0, 0, ARENA.podiumRadius * scale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20,22,26,0.75)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = TEAM_COLORS[team];
      ctx.stroke();
      const danger = Math.min(1, off / (ARENA.podiumRadius - 0.03));
      const col = fallen
        ? '#ff3b30'
        : `hsl(${Math.round(120 - 120 * Math.min(1, danger * 1.15))}, 85%, 55%)`;
      if (!fallen) {
        ctx.beginPath();
        ctx.arc(dx * scale, dz * scale, 0.11 * scale, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.9;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.stroke();
      } else {
        ctx.strokeStyle = col;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-14, -14);
        ctx.lineTo(14, 14);
        ctx.moveTo(14, -14);
        ctx.lineTo(-14, 14);
        ctx.stroke();
      }
      ctx.restore();
    }

    // object slots
    for (const slot of this.slots) {
      const it = getItem(slot.id);
      const left = host.cooldownLeft(slot.id);
      const frac = it.cooldown > 0 ? Math.min(1, left / it.cooldown) : 0;
      const ready = left <= 0.001;
      slot.cool.style.background = ready
        ? 'none'
        : `conic-gradient(rgba(8,10,14,0.72) ${frac * 360}deg, rgba(8,10,14,0.15) 0deg)`;
      slot.sec.textContent = ready ? '' : left >= 1 ? Math.ceil(left) : left.toFixed(1);
      if (ready && !slot.wasReady) {
        slot.el.classList.remove('ready-flash');
        void slot.el.offsetWidth;
        slot.el.classList.add('ready-flash');
      }
      slot.wasReady = ready;
      slot.el.classList.toggle('cooling', !ready);
    }

    // crosshair
    this.cross.style.display = showCross ? 'block' : 'none';
    if (showCross) {
      this.cross.style.transform = `translate(${input.aim.x - 32}px, ${input.aim.y - 32}px)`;
      const p = input.power();
      this.powerCircle.style.strokeDashoffset = `${this.circ * (1 - p)}`;
      this.cross.classList.toggle('charging', input.charging);
      this.cross.classList.toggle('full', input.charging && p >= 1);
      const sel = this.slots[this.selected];
      let coolFrac = 0;
      if (sel) {
        const it = getItem(sel.id);
        coolFrac = it.cooldown > 0 ? Math.min(1, host.cooldownLeft(sel.id) / it.cooldown) : 0;
      }
      this.coolCircle.style.strokeDashoffset = `${this.circ * (1 - coolFrac)}`;
      this.cross.classList.toggle('blocked', coolFrac > 0);
    }
  }

  banner(text, sub = '', cls = '', ms = 1600) {
    const b = this.bannerEl;
    b.innerHTML = `<div class="b-main">${text}</div>${sub ? `<div class="b-sub">${sub}</div>` : ''}`;
    b.className = `banner show ${cls}`;
    clearTimeout(this._bannerTimer);
    if (ms > 0) this._bannerTimer = setTimeout(() => b.classList.remove('show'), ms);
  }

  clearBanner() {
    this.bannerEl.classList.remove('show');
  }

  toast(text, ms = 2600) {
    const t = el('div', 'toast');
    t.textContent = String(text); // may include server-sent names/messages: never parse as HTML
    this.toasts.append(t);
    setTimeout(() => t.classList.add('out'), ms);
    setTimeout(() => t.remove(), ms + 500);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
  }

  hitMarker(x, y, text, kind = 'hit') {
    const m = el('div', `hitmark ${kind}`, text);
    m.style.left = `${x}px`;
    m.style.top = `${y}px`;
    this.marks.append(m);
    setTimeout(() => m.remove(), 1100);
    while (this.marks.children.length > 10) this.marks.firstChild.remove();
  }

  hurt(strength = 1) {
    this.vignette.style.opacity = String(Math.min(0.85, 0.25 + strength * 0.35));
    this.vignette.classList.remove('fade');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('fade');
  }

  setNet(text) {
    if (text !== this._netText) {
      this._netText = text;
      this.net.textContent = text;
    }
  }

  setFps(text) {
    this.fps.textContent = text;
  }

  chargeTime() {
    return CHARGE_TIME;
  }
}
