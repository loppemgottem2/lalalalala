// App shell: boots the renderer and physics, runs the main loop and moves
// between the title screen, matches against bots and online matches.

import './styles.css';
import { loadPhysics } from '../shared/physics.js';
import { ITEMS, getItem } from '../shared/items.js';
import { HEADS } from '../shared/heads.js';
import { BOT_DIFFICULTY, randomBotName } from '../shared/bot.js';
import { PHASE } from '../shared/constants.js';
import { Renderer, defaultQuality, QUALITY } from './gfx/renderer.js';
import { getHeadGeometry } from './gfx/headModel.js';
import { Game } from './game.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Menus } from './menus.js';
import { LocalHost, RemoteHost } from './hosts.js';
import { Net } from './net.js';
import { buildThumbs } from './thumbs.js';
import { save } from './save.js';
import { audio } from './audio.js';

const stage = document.getElementById('stage');
const uiRoot = document.getElementById('ui');
const hudRoot = document.getElementById('hud');

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

class App {
  constructor() {
    if (!save.settings.quality || !QUALITY[save.settings.quality]) save.setSetting('quality', defaultQuality());
    this.menus = new Menus(uiRoot, this);
    this.hud = new Hud(hudRoot);
    this.input = new Input(stage);
    this.net = new Net();
    this.state = 'loading';
    this.match = null; // { kind: 'bots'|'online', opts }
    this.queueTimer = null;
    this.input.onPause = () => this.togglePause();
    this.hud.pauseBtn.addEventListener('click', () => {
      this.hud.pauseBtn.blur(); // Space charges throws: don't let it press a focused button
      this.togglePause();
    });
    this.hud.zoomBtn.addEventListener('click', () => {
      this.hud.zoomBtn.blur();
      this.input.zoomToggle = !this.input.zoomToggle;
      this.hud.zoomBtn.classList.toggle('on', this.input.zoomToggle);
    });
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    audio.setVolume(save.settings.volume);
    document.body.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
  }

  async boot() {
    try {
      this.menus.loading(0.04, 'Starting physics…');
      await nextFrame();
      this.R = await loadPhysics();
      this.menus.loading(0.15, 'Setting up the renderer…');
      await nextFrame();
      this.renderer = new Renderer(stage, save.settings.quality);
      this.menus.loading(0.25, 'Sculpting the heads…');
      await nextFrame();
      getHeadGeometry();
      this.menus.loading(0.45, 'Building the lab…');
      await nextFrame();
      this.game = new Game(this.renderer, this.hud, this.input);
      this.game.settings = save.settings;
      this.game.onMatchEnd = (e, stats) => this.onMatchEnd(e, stats);
      this.renderer.onQualityChange = (q) => this.game.setQuality(q);
      this.menus.loading(0.55, 'Preparing the objects…');
      await buildThumbs((p) => this.menus.loading(0.55 + p * 0.4, 'Preparing the objects…'));
      this.menus.loading(1, 'Ready');
      this._loop();
      this.startAttract();
      this.nav('title');
      document.body.classList.add('booted');
      window.__ready = true;
    } catch (err) {
      console.error(err);
      this.menus.error(`Something went wrong while starting: ${err.message || err}. WebGL 2 and WebAssembly are needed.`);
    }
  }

  _loop() {
    let last = performance.now();
    let fpsAcc = 0;
    let fpsN = 0;
    const frame = (now) => {
      const real = (now - last) / 1000;
      const dt = Math.min(0.1, real);
      last = now;
      this.game.update(dt);
      this.renderer.render(dt);
      if (this.match?.kind === 'online') this.hud.setNet(`${Math.round(this.net.rtt)} ms`);
      else this.hud.setNet('');
      fpsAcc += real;
      fpsN++;
      if (fpsAcc > 0.5) {
        this.hud.setFps(save.settings.showFps ? `${Math.round(fpsN / fpsAcc)} fps` : '');
        fpsAcc = 0;
        fpsN = 0;
      }
      if (this.state === 'queue') {
        const t = (performance.now() - this.queueStart) / 1000;
        this.menus.queue(t, t > 15);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- navigation

  nav(where) {
    switch (where) {
      case 'title':
        this.state = 'title';
        if (!this.game.host || this.game.mode !== 'attract') this.startAttract();
        this.menus.title();
        break;
      case 'bots':
        this.state = 'bots';
        this.menus.bots();
        break;
      case 'online':
        this.goOnline();
        break;
      case 'locker':
        this.state = 'locker';
        this.menus.locker();
        break;
      case 'settings':
        this.state = 'settings';
        this.menus.settings('title');
        break;
      case 'pause':
        this.menus.pause(this.match?.kind === 'online');
        break;
      default:
        break;
    }
  }

  setSetting(key, value) {
    save.setSetting(key, value);
    if (key === 'quality') this.renderer.setQuality(value);
    if (key === 'volume') audio.setVolume(value);
  }

  // ---------------------------------------------------------------- attract

  startAttract() {
    const pick = () => {
      const pool = ITEMS.map((i) => i.id).filter((id) => id !== 'anvil');
      const out = [];
      while (out.length < 4) {
        const id = pool[Math.floor(Math.random() * pool.length)];
        if (!out.includes(id)) out.push(id);
      }
      return out;
    };
    const heads = HEADS.map((h) => h.id);
    const players = [0, 1].map((team) => ({
      id: -1 - team,
      name: randomBotName(),
      team,
      slot: 0,
      head: heads[Math.floor(Math.random() * heads.length)],
      loadout: pick(),
      bot: true,
      difficulty: 'normal',
    }));
    const host = new LocalHost(this.R, { players, you: null });
    this.game.start(host, { attract: true, settings: save.settings });
    this.match = null;
  }

  // ---------------------------------------------------------------- vs bots

  startBots(opts) {
    const profile = save.profile();
    const players = [
      { id: 1, name: profile.name, team: 0, slot: 0, head: profile.head, loadout: profile.loadout },
    ];
    const botHeads = () => {
      // bots use what the player has unlocked so far, plus foam
      const owned = save.data.heads;
      return owned[Math.floor(Math.random() * owned.length)];
    };
    const botLoadout = () => {
      const pool = save.data.items.length >= 4 ? save.data.items : ITEMS.slice(0, 4).map((i) => i.id);
      const out = [];
      const p = pool.slice();
      while (out.length < 4 && p.length) out.push(p.splice(Math.floor(Math.random() * p.length), 1)[0]);
      return out;
    };
    let id = 2;
    const used = new Set();
    const name = () => {
      let n = randomBotName();
      for (let k = 0; k < 10 && used.has(n); k++) n = randomBotName();
      used.add(n);
      return n;
    };
    players.push({ id: id++, name: name(), team: 1, slot: 0, head: botHeads(), loadout: botLoadout(), bot: true, difficulty: opts.difficulty });
    if (opts.mode === '2v2') {
      players.push({ id: id++, name: `${name()}`, team: 0, slot: 1, head: profile.head, loadout: botLoadout(), bot: true, difficulty: opts.difficulty });
      players.push({ id: id++, name: name(), team: 1, slot: 1, head: botHeads(), loadout: botLoadout(), bot: true, difficulty: opts.difficulty });
    }
    const host = new LocalHost(this.R, { players, you: 1 });
    this.match = { kind: 'bots', opts };
    this._enterMatch(host);
  }

  _enterMatch(host) {
    this.state = 'playing';
    this.menus.hide();
    this.game.start(host, { attract: false, settings: save.settings });
    document.body.classList.add('in-match');
  }

  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.input.cancel();
      this.input.enabled = false;
      if (this.match?.kind === 'bots' && this.game.host) this.game.host.paused = true;
      this.menus.pause(this.match?.kind === 'online');
      document.body.classList.remove('in-match');
    } else if (this.state === 'paused') {
      this.resume();
    }
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.menus.hide();
    if (this.game.host) this.game.host.paused = false;
    if (!this.game.matchOver) this.input.enabled = true;
    document.body.classList.add('in-match');
  }

  quitMatch() {
    if (this.game.host) this.game.host.leave?.();
    this.game.host = null;
    this.game.stop();
    this.match = null;
    document.body.classList.remove('in-match');
    this.nav('title');
  }

  rematch() {
    if (!this.match) return;
    if (this.match.kind === 'bots') {
      this.menus.hide();
      this.state = 'playing';
      document.body.classList.add('in-match');
      this.game.host.rematch();
    } else {
      this.game.host?.rematch();
    }
  }

  onMatchEnd(e, stats) {
    if (!this.match) return;
    const info = this.game.host.info;
    const won = e.winner === info.team;
    const online = this.match.kind === 'online';
    let mult = 1;
    let multLabel = 'Online bonus';
    if (online) mult = 1.2;
    else {
      const d = BOT_DIFFICULTY[this.match.opts.difficulty] || BOT_DIFFICULTY.normal;
      mult = d.reward;
      multLabel = `${d.label} bots`;
    }
    const base = won ? 100 : 35;
    const hits = Math.min(60, stats.hits * 5);
    const total = Math.round((base + hits) * mult);
    save.addCoins(total);
    save.recordMatch({ won, rounds: stats.roundsWon, kos: stats.kos, hits: stats.hits, throws: stats.throws });
    audio.coin();
    const statsById = new Map((e.stats || []).map((s) => [s.id, s]));
    const players = info.players
      .map((p) => {
        const s = statsById.get(p.id) || { hits: 0, throws: 0 };
        return { name: p.name, team: p.team, bot: p.bot, you: p.id === info.you, hits: s.hits, throws: s.throws };
      })
      .sort((a, b) => a.team - b.team);
    this.state = 'results';
    this.input.enabled = false;
    document.body.classList.remove('in-match');
    this.hud.clearBanner();
    this.menus.results({
      won,
      online,
      forfeit: !!e.forfeit,
      score: e.score,
      players,
      coins: { base, hits, mult, multLabel, total },
    });
  }

  // ---------------------------------------------------------------- online

  _bindNet() {
    if (this._netBound) return;
    this._netBound = true;
    const n = this.net;
    n.on('queued', () => {
      this.state = 'queue';
      this.queueStart = performance.now();
      this.menus.queue(0, false);
    });
    n.on('lobby', (msg) => {
      this.state = 'lobby';
      this.menus.lobby(msg);
    });
    n.on('match', (msg) => {
      const host = new RemoteHost(n, msg);
      this.match = { kind: 'online', opts: { code: msg.code } };
      this._enterMatch(host);
    });
    n.on('error', (msg) => {
      if (this.state === 'online') this._onlineStatus({ error: msg.message });
      else this.hud.toast(msg.message);
    });
    n.on('left', (msg) => this.hud.toast(`${msg.name} left the match. A bot took over.`));
    n.on('rematchVotes', (msg) => this.menus.rematchVotes(msg));
    n.on('close', () => {
      if (['playing', 'paused', 'results', 'lobby', 'queue'].includes(this.state) && this.match?.kind !== 'bots') {
        if (this.match?.kind === 'online') {
          this.game.stop();
          this.match = null;
          document.body.classList.remove('in-match');
        }
        this.nav('title');
        this.hud.toast('Lost the connection to the game server.', 4000);
      }
    });
  }

  _onlineStatus(extra = {}) {
    const s = this.net.stats || {};
    this.menus.online({ state: this.net.connected ? 'connected' : 'offline', playing: s.playing, ...extra });
    if (extra.error) this.hud.toast(extra.error);
  }

  async goOnline() {
    this.state = 'online';
    this._bindNet();
    this.menus.online({ state: 'connecting' });
    try {
      await this.net.connect();
      this.net.send({ t: 'hello', ...save.profile() });
      if (this.state === 'online') this._onlineStatus();
    } catch {
      if (this.state === 'online') this.menus.online({ state: 'offline' });
    }
  }

  quickMatch() {
    this.net.send({ t: 'hello', ...save.profile() });
    this.net.send({ t: 'quick' });
  }

  createRoom(o) {
    this.net.send({ t: 'hello', ...save.profile() });
    this.net.send({ t: 'create', mode: o.mode, bots: o.bots });
  }

  joinRoom(code) {
    code = String(code || '').trim().toUpperCase();
    if (code.length !== 4) {
      this.hud.toast('Room codes have 4 characters.');
      return;
    }
    this.net.send({ t: 'hello', ...save.profile() });
    this.net.send({ t: 'join', code });
  }

  startRoom() {
    this.net.send({ t: 'start' });
  }

  cancelOnline() {
    this.net.send({ t: 'leave' });
    this.state = 'online';
    this._onlineStatus();
  }

  queueToBot() {
    this.net.send({ t: 'leave' });
    this.startBots({ difficulty: 'normal', mode: '1v1' });
  }
}

const app = new App();
window.__app = app;
app.boot();
