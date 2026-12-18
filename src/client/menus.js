// Menu screens (DOM). Pure UI: every action goes through the `app` callbacks.

import { ITEMS, getItem, LOADOUT_SIZE } from '../shared/items.js';
import { HEADS, getHead } from '../shared/heads.js';
import { BOT_DIFFICULTY } from '../shared/bot.js';
import { TEAM_COLORS, TEAM_NAMES } from '../shared/constants.js';
import { QUALITY } from './gfx/renderer.js';
import { getThumb } from './thumbs.js';
import { save } from './save.js';
import { audio } from './audio.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const coinSvg = '<svg class="coin" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5"/><circle cx="10" cy="10" r="5.2"/></svg>';
const fmt = (n) => Math.round(n).toLocaleString('en-US');

function bar(v, max) {
  const p = Math.max(0.04, Math.min(1, v / max));
  return `<span class="statbar"><span style="width:${(p * 100).toFixed(0)}%"></span></span>`;
}

export class Menus {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.screen = null;
    this.lockerTab = 'heads';
    this.botOpts = { difficulty: 'normal', mode: '1v1' };
    this.roomOpts = { mode: '1v1', bots: 'normal' };
    root.addEventListener('click', (e) => {
      if (e.target.closest('button')) audio.click();
    });
  }

  _set(name, html, cls = '') {
    this.screen = name;
    this.root.className = `ui ${cls}`;
    this.root.innerHTML = html;
    this.root.classList.remove('hidden');
    return this.root;
  }

  hide() {
    this.screen = null;
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
  }

  _coins() {
    return `<div class="coins">${coinSvg}<span>${fmt(save.data.coins)}</span></div>`;
  }

  // ---------------------------------------------------------------- loading

  loading(progress, text) {
    if (this.screen !== 'loading') {
      this._set(
        'loading',
        `<div class="loading">
          <div class="logo big">HEAD<span>TOSS</span></div>
          <div class="load-bar"><div></div></div>
          <div class="load-text"></div>
        </div>`,
        'solid',
      );
    }
    this.root.querySelector('.load-bar > div').style.width = `${Math.round(progress * 100)}%`;
    this.root.querySelector('.load-text').textContent = text || '';
  }

  error(text) {
    this._set('error', `<div class="loading"><div class="logo big">HEAD<span>TOSS</span></div><p class="err">${esc(text)}</p></div>`, 'solid');
  }

  // ---------------------------------------------------------------- title

  title() {
    const d = save.data;
    const head = getHead(d.head);
    const r = this._set(
      'title',
      `<div class="title-screen">
        <header class="title-head">
          <div>
            <div class="logo">HEAD<span>TOSS</span></div>
            <div class="tagline">Throw stuff. Knock the other head off its podium.</div>
          </div>
          ${this._coins()}
        </header>
        <nav class="main-menu">
          <button class="big-btn primary" data-a="bots"><b>Play vs Bots</b><small>Practice against the lab's throwing bots</small></button>
          <button class="big-btn" data-a="online"><b>Play Online</b><small>Quick match or a private room with friends</small></button>
          <button class="big-btn" data-a="locker"><b>Locker</b><small>Unlock heads and objects</small></button>
          <button class="big-btn" data-a="settings"><b>Settings</b><small>Graphics, sound and controls</small></button>
        </nav>
        <footer class="title-foot">
          <label class="name-field">Your name<input maxlength="16" spellcheck="false" value="${esc(d.name)}" /></label>
          <div class="kit">
            <img src="${getThumb(`head:${head.id}`)}" alt="" title="${esc(head.name)}" />
            <div class="kit-items">${d.loadout.map((id) => `<img src="${getThumb(id)}" title="${esc(getItem(id).name)}" alt="" />`).join('')}</div>
          </div>
        </footer>
      </div>`,
      'overlay-left',
    );
    r.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => this.app.nav(b.dataset.a)));
    const input = r.querySelector('.name-field input');
    input.addEventListener('change', () => {
      save.setName(input.value);
      input.value = save.data.name;
    });
  }

  // ---------------------------------------------------------------- bots

  bots() {
    const o = this.botOpts;
    const cards = Object.entries(BOT_DIFFICULTY)
      .map(
        ([k, v]) => `<button class="choice ${o.difficulty === k ? 'on' : ''}" data-diff="${k}">
          <b>${v.label}</b>
          <small>${k === 'easy' ? 'Slow and wobbly aim.' : k === 'normal' ? 'A fair fight.' : 'Fast, accurate, loves heavy stuff.'}</small>
          <span class="mult">${coinSvg} ×${v.reward}</span>
        </button>`,
      )
      .join('');
    const r = this._set(
      'bots',
      `<div class="panel">
        <h1>Play vs Bots</h1>
        <h3>Difficulty</h3>
        <div class="choices">${cards}</div>
        <h3>Teams</h3>
        <div class="choices two">
          <button class="choice ${o.mode === '1v1' ? 'on' : ''}" data-mode="1v1"><b>1 vs 1</b><small>You against one bot.</small></button>
          <button class="choice ${o.mode === '2v2' ? 'on' : ''}" data-mode="2v2"><b>2 vs 2</b><small>You and a bot teammate against two bots.</small></button>
        </div>
        <div class="row end">
          <button class="btn ghost" data-a="back">Back</button>
          <button class="btn primary" data-a="start">Start match</button>
        </div>
      </div>`,
    );
    r.querySelectorAll('[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        o.difficulty = b.dataset.diff;
        this.bots();
      }),
    );
    r.querySelectorAll('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        o.mode = b.dataset.mode;
        this.bots();
      }),
    );
    r.querySelector('[data-a="back"]').addEventListener('click', () => this.app.nav('title'));
    r.querySelector('[data-a="start"]').addEventListener('click', () => this.app.startBots({ ...o }));
  }

  // ---------------------------------------------------------------- online

  online(status = {}) {
    const o = this.roomOpts;
    const st = status.state || 'connecting';
    const stText =
      st === 'connected'
        ? `<span class="dot ok"></span>Connected${status.playing !== undefined ? ` · ${Number(status.playing) || 0} playing` : ''}`
        : st === 'offline'
          ? '<span class="dot bad"></span>Can\'t reach the game server'
          : '<span class="dot wait"></span>Connecting…';
    const dis = st === 'connected' ? '' : 'disabled';
    const r = this._set(
      'online',
      `<div class="panel">
        <h1>Play Online</h1>
        <div class="net-status">${stText}</div>
        ${st === 'offline' ? '<p class="muted">Online play needs the Head Toss server (<code>npm start</code>). You can still play against bots.</p>' : ''}
        <div class="online-grid">
          <section>
            <h3>Quick match</h3>
            <p class="muted">1 vs 1 against the next player looking for a game.</p>
            <button class="btn primary wide" data-a="quick" ${dis}>Find a match</button>
          </section>
          <section>
            <h3>Private room</h3>
            <div class="seg">
              <button class="${o.mode === '1v1' ? 'on' : ''}" data-mode="1v1">1 vs 1</button>
              <button class="${o.mode === '2v2' ? 'on' : ''}" data-mode="2v2">2 vs 2</button>
            </div>
            <div class="seg-label">Bots fill empty seats</div>
            <div class="seg small">
              ${['easy', 'normal', 'hard'].map((k) => `<button class="${o.bots === k ? 'on' : ''}" data-bots="${k}">${BOT_DIFFICULTY[k].label}</button>`).join('')}
            </div>
            <button class="btn wide" data-a="create" ${dis}>Create room</button>
          </section>
          <section>
            <h3>Join a room</h3>
            <div class="join-row">
              <input class="code-input" maxlength="4" placeholder="CODE" spellcheck="false" autocomplete="off" ${dis} />
              <button class="btn" data-a="join" ${dis}>Join</button>
            </div>
          </section>
        </div>
        <div class="row end">
          ${st === 'offline' ? '<button class="btn ghost" data-a="retry">Retry</button>' : ''}
          <button class="btn ghost" data-a="back">Back</button>
        </div>
      </div>`,
    );
    r.querySelectorAll('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        o.mode = b.dataset.mode;
        this.online(status);
      }),
    );
    r.querySelectorAll('[data-bots]').forEach((b) =>
      b.addEventListener('click', () => {
        o.bots = b.dataset.bots;
        this.online(status);
      }),
    );
    const code = r.querySelector('.code-input');
    code.addEventListener('input', () => (code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '')));
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.app.joinRoom(code.value);
    });
    r.querySelector('[data-a="quick"]').addEventListener('click', () => this.app.quickMatch());
    r.querySelector('[data-a="create"]').addEventListener('click', () => this.app.createRoom({ ...o }));
    r.querySelector('[data-a="join"]').addEventListener('click', () => this.app.joinRoom(code.value));
    r.querySelector('[data-a="back"]').addEventListener('click', () => this.app.nav('title'));
    r.querySelector('[data-a="retry"]')?.addEventListener('click', () => this.app.nav('online'));
  }

  queue(seconds, offerBot) {
    if (this.screen !== 'queue') {
      const r = this._set(
        'queue',
        `<div class="panel narrow center">
          <div class="spinner"></div>
          <h2>Finding an opponent…</h2>
          <div class="queue-time">0:00</div>
          <div class="queue-offer hidden">
            <p class="muted">Nobody else is looking right now. Keep waiting, or warm up against a bot.</p>
            <button class="btn" data-a="bot">Play a bot instead</button>
          </div>
          <button class="btn ghost" data-a="cancel">Cancel</button>
        </div>`,
      );
      r.querySelector('[data-a="cancel"]').addEventListener('click', () => this.app.cancelOnline());
      r.querySelector('[data-a="bot"]').addEventListener('click', () => this.app.queueToBot());
    }
    const s = Math.floor(seconds);
    this.root.querySelector('.queue-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.root.querySelector('.queue-offer').classList.toggle('hidden', !offerBot);
  }

  lobby(msg) {
    const youHost = msg.hostId === msg.you;
    const perTeam = msg.capacity / 2;
    const col = (team) => {
      let html = '';
      for (let slot = 0; slot < perTeam; slot++) {
        const p = msg.players.find((x) => x.team === team && x.slot === slot);
        html += p
          ? `<div class="seat filled"><img src="${getThumb(`head:${p.head}`)}" alt="" /><span>${esc(p.name)}${p.id === msg.you ? ' <i>YOU</i>' : ''}${p.id === msg.hostId ? ' <i class="host">HOST</i>' : ''}</span></div>`
          : '<div class="seat empty"><span>Open seat · a bot plays if nobody joins</span></div>';
      }
      return html;
    };
    const r = this._set(
      'lobby',
      `<div class="panel">
        <h1>Private room</h1>
        <div class="room-code-box">
          <div><small>ROOM CODE</small><div class="room-code">${esc(msg.code)}</div></div>
          <button class="btn ghost" data-a="copy">Copy</button>
        </div>
        <p class="muted">Share the code with a friend. ${msg.mode === '2v2' ? '2 vs 2 room.' : '1 vs 1 room: the match starts when someone joins.'}</p>
        <div class="teams">
          <div class="team-col" style="--tc:${TEAM_COLORS[0]}"><h3>${TEAM_NAMES[0]}</h3>${col(0)}</div>
          <div class="team-col" style="--tc:${TEAM_COLORS[1]}"><h3>${TEAM_NAMES[1]}</h3>${col(1)}</div>
        </div>
        <div class="row end">
          <button class="btn ghost" data-a="leave">Leave</button>
          ${youHost ? `<button class="btn primary" data-a="start">${msg.players.length < msg.capacity ? 'Start with bots' : 'Start match'}</button>` : '<span class="muted">Waiting for the host to start…</span>'}
        </div>
      </div>`,
    );
    r.querySelector('[data-a="leave"]').addEventListener('click', () => this.app.cancelOnline());
    r.querySelector('[data-a="start"]')?.addEventListener('click', () => this.app.startRoom());
    r.querySelector('[data-a="copy"]').addEventListener('click', (e) => {
      navigator.clipboard?.writeText(msg.code).then(
        () => (e.target.textContent = 'Copied!'),
        () => {},
      );
    });
  }

  // ---------------------------------------------------------------- locker

  locker() {
    const d = save.data;
    const tab = this.lockerTab;
    let grid = '';
    if (tab === 'heads') {
      const maxMass = Math.max(...HEADS.map((h) => h.mass));
      grid = HEADS.map((h) => {
        const owned = save.ownsHead(h.id);
        const equipped = d.head === h.id;
        const action = equipped
          ? '<span class="tag on">Equipped</span>'
          : owned
            ? `<button class="btn small" data-equip="${h.id}">Equip</button>`
            : `<button class="btn small buy" data-buyhead="${h.id}" ${d.coins < h.price ? 'disabled' : ''}>${coinSvg}${fmt(h.price)}</button>`;
        return `<div class="card ${equipped ? 'equipped' : ''} ${owned ? '' : 'locked'}">
          <img src="${getThumb(`head:${h.id}`)}" alt="" />
          <div class="card-body">
            <b>${esc(h.name)}</b>
            <p>${esc(h.desc)}</p>
            <div class="stats">
              <span>Weight</span>${bar(h.mass, maxMass)}
              <span>Grip</span>${bar(h.friction, 1)}
              <span>Bounce</span>${bar(h.restitution + 0.05, 0.5)}
            </div>
          </div>
          <div class="card-foot">${action}</div>
        </div>`;
      }).join('');
    } else {
      const maxKnock = 10;
      grid = ITEMS.map((it) => {
        const owned = save.ownsItem(it.id);
        const inLoad = d.loadout.includes(it.id);
        const action = !owned
          ? `<button class="btn small buy" data-buyitem="${it.id}" ${d.coins < it.price ? 'disabled' : ''}>${coinSvg}${fmt(it.price)}</button>`
          : `<button class="btn small ${inLoad ? 'on' : ''}" data-load="${it.id}">${inLoad ? 'In loadout ✓' : 'Add to loadout'}</button>`;
        return `<div class="card ${inLoad ? 'equipped' : ''} ${owned ? '' : 'locked'}">
          <img src="${getThumb(it.id)}" alt="" />
          <div class="card-body">
            <b>${esc(it.name)}</b>
            <p>${esc(it.desc)}</p>
            <div class="stats">
              <span>Push</span>${bar(Math.min(it.knock, maxKnock), maxKnock)}
              <span>Cooldown</span><em>${it.cooldown}s</em>
              <span>Weight</span><em>${it.mass >= 1 ? `${it.mass} kg` : `${Math.round(it.mass * 1000)} g`}</em>
            </div>
          </div>
          <div class="card-foot">${action}</div>
        </div>`;
      }).join('');
    }
    const loadoutBar =
      tab === 'items'
        ? `<div class="loadout-bar"><span>Loadout (${d.loadout.length}/${LOADOUT_SIZE})</span>${Array.from({ length: LOADOUT_SIZE }, (_, i) => {
            const id = d.loadout[i];
            return id
              ? `<button class="lslot" data-load="${id}" title="Remove ${esc(getItem(id).name)}"><img src="${getThumb(id)}" alt="" /><i>${i + 1}</i></button>`
              : `<div class="lslot empty"><i>${i + 1}</i></div>`;
          }).join('')}</div>`
        : '';
    const r = this._set(
      'locker',
      `<div class="panel wide-panel">
        <div class="panel-head">
          <h1>Locker</h1>
          ${this._coins()}
        </div>
        <div class="tabs">
          <button class="${tab === 'heads' ? 'on' : ''}" data-tab="heads">Heads</button>
          <button class="${tab === 'items' ? 'on' : ''}" data-tab="items">Objects</button>
        </div>
        ${loadoutBar}
        <div class="grid">${grid}</div>
        <div class="row end"><button class="btn ghost" data-a="back">Back</button></div>
      </div>`,
    );
    const scroller = r.querySelector('.grid');
    const keepScroll = (fn) => {
      const y = scroller.scrollTop;
      fn();
      this.locker();
      this.root.querySelector('.grid').scrollTop = y;
    };
    r.querySelectorAll('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        this.lockerTab = b.dataset.tab;
        this.locker();
      }),
    );
    r.querySelectorAll('[data-equip]').forEach((b) => b.addEventListener('click', () => keepScroll(() => save.equipHead(b.dataset.equip))));
    r.querySelectorAll('[data-buyhead]').forEach((b) =>
      b.addEventListener('click', () =>
        keepScroll(() => {
          if (save.buyHead(b.dataset.buyhead)) audio.coin();
        }),
      ),
    );
    r.querySelectorAll('[data-buyitem]').forEach((b) =>
      b.addEventListener('click', () =>
        keepScroll(() => {
          if (save.buyItem(b.dataset.buyitem)) audio.coin();
        }),
      ),
    );
    r.querySelectorAll('[data-load]').forEach((b) => b.addEventListener('click', () => keepScroll(() => save.toggleLoadout(b.dataset.load))));
    r.querySelector('[data-a="back"]').addEventListener('click', () => this.app.nav('title'));
  }

  // ---------------------------------------------------------------- settings

  settings(back = 'title') {
    const s = save.settings;
    const seg = (key, opts) =>
      `<div class="seg">${opts.map(([v, label]) => `<button class="${s[key] === v ? 'on' : ''}" data-set="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;
    const r = this._set(
      'settings',
      `<div class="panel narrow">
        <h1>Settings</h1>
        <div class="setting"><span>Graphics quality</span>${seg('quality', Object.entries(QUALITY).map(([k, q]) => [k, q.label]))}</div>
        <div class="setting"><span>Volume</span><input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-vol /></div>
        <div class="setting"><span>Trajectory preview</span>${seg('arc', [['full', 'Full'], ['short', 'Short'], ['off', 'Off']])}</div>
        <div class="setting"><span>Switch to a ready object after throwing</span>${seg('autoSwitch', [[true, 'On'], [false, 'Off']])}</div>
        <div class="setting"><span>Show frame rate</span>${seg('showFps', [[true, 'On'], [false, 'Off']])}</div>
        <div class="controls-table">
          <div><b>Aim</b><span>Mouse / finger</span></div>
          <div><b>Wind up &amp; throw</b><span>Hold left click, Space or finger · release</span></div>
          <div><b>Pick object</b><span>1-4, mouse wheel, Q / E</span></div>
          <div><b>Zoom</b><span>Hold right click or Shift</span></div>
          <div><b>Pause</b><span>Esc</span></div>
        </div>
        <div class="row end"><button class="btn ghost" data-a="back">Back</button></div>
      </div>`,
    );
    r.querySelectorAll('[data-set]').forEach((b) =>
      b.addEventListener('click', () => {
        const key = b.dataset.set;
        let v = b.dataset.val;
        if (v === 'true') v = true;
        else if (v === 'false') v = false;
        this.app.setSetting(key, v);
        this.settings(back);
      }),
    );
    const vol = r.querySelector('[data-vol]');
    vol.addEventListener('input', () => this.app.setSetting('volume', Number(vol.value)));
    r.querySelector('[data-a="back"]').addEventListener('click', () => this.app.nav(back));
  }

  // ---------------------------------------------------------------- in match

  pause(online) {
    const r = this._set(
      'pause',
      `<div class="panel narrow center">
        <h1>${online ? 'Menu' : 'Paused'}</h1>
        ${online ? '<p class="muted">Online matches keep going while this menu is open.</p>' : ''}
        <div class="col">
          <button class="btn primary wide" data-a="resume">Resume</button>
          <button class="btn wide" data-a="settings">Settings</button>
          <button class="btn ghost wide" data-a="quit">Quit match</button>
        </div>
      </div>`,
      'dim',
    );
    r.querySelector('[data-a="resume"]').addEventListener('click', () => this.app.resume());
    r.querySelector('[data-a="settings"]').addEventListener('click', () => this.settings('pause'));
    r.querySelector('[data-a="quit"]').addEventListener('click', () => this.app.quitMatch());
  }

  results(res) {
    const rows = res.players
      .map(
        (p) => `<tr class="${p.you ? 'you' : ''}">
          <td><span class="tdot" style="background:${TEAM_COLORS[p.team]}"></span>${esc(p.name)}${p.you ? ' <i>YOU</i>' : p.bot ? ' <i class="bot">BOT</i>' : ''}</td>
          <td>${p.hits}</td><td>${p.throws}</td><td>${p.throws ? Math.round((p.hits / p.throws) * 100) : 0}%</td>
        </tr>`,
      )
      .join('');
    const c = res.coins;
    const r = this._set(
      'results',
      `<div class="panel narrow center results ${res.won ? 'won' : 'lost'}">
        <div class="res-title">${res.won ? 'Victory' : 'Defeat'}</div>
        <div class="res-score"><span style="color:${TEAM_COLORS[0]}">${res.score[0]}</span> – <span style="color:${TEAM_COLORS[1]}">${res.score[1]}</span></div>
        ${res.forfeit ? '<p class="muted">The other side left the match.</p>' : ''}
        <table class="res-table">
          <thead><tr><th>Player</th><th>Hits</th><th>Throws</th><th>Accuracy</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${
          c
            ? `<div class="reward">
                <div><span>${res.won ? 'Win' : 'Played'}</span><b>+${c.base}</b></div>
                <div><span>Hits</span><b>+${c.hits}</b></div>
                <div><span>${esc(c.multLabel)}</span><b>×${c.mult}</b></div>
                <div class="total"><span>Earned</span><b>${coinSvg} +${fmt(c.total)}</b></div>
              </div>`
            : ''
        }
        <div class="rematch-status muted"></div>
        <div class="row center">
          <button class="btn ghost" data-a="menu">Main menu</button>
          <button class="btn primary" data-a="again">${res.online ? 'Rematch' : 'Play again'}</button>
        </div>
      </div>`,
      'dim',
    );
    r.querySelector('[data-a="menu"]').addEventListener('click', () => this.app.quitMatch());
    r.querySelector('[data-a="again"]').addEventListener('click', (e) => {
      this.app.rematch();
      if (res.online) {
        e.target.disabled = true;
        e.target.textContent = 'Waiting…';
      }
    });
  }

  rematchVotes(msg) {
    const elx = this.root.querySelector('.rematch-status');
    if (elx) elx.textContent = `Rematch votes: ${msg.votes.length}/${msg.needed}`;
  }
}
