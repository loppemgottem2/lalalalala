// Online rooms: each running match owns an authoritative GameSim that the
// server steps at 60 Hz, streaming snapshots (~30 Hz) and events to players.

import { GameSim } from '../src/shared/sim.js';
import { BotBrain, randomBotName } from '../src/shared/bot.js';
import { encodeSnapshot, MSG } from '../src/shared/protocol.js';
import { DT, SNAPSHOT_RATE, PHASE } from '../src/shared/constants.js';
import { getItem, DEFAULT_LOADOUT } from '../src/shared/items.js';
import { getHead, HEADS } from '../src/shared/heads.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SNAP_EVERY = Math.round(60 / SNAPSHOT_RATE);

export function sanitizeProfile(p = {}) {
  const name = String(p.name || 'Player').replace(/[^\p{L}\p{N} _.\-!?']/gu, '').trim().slice(0, 16) || 'Player';
  const head = HEADS.some((h) => h.id === p.head) ? p.head : 'foam';
  let loadout = Array.isArray(p.loadout) ? p.loadout.filter((id) => typeof id === 'string' && getItem(id)) : [];
  loadout = [...new Set(loadout)].slice(0, 4);
  if (!loadout.length) loadout = DEFAULT_LOADOUT.slice();
  return { name, head, loadout };
}

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

export class Room {
  constructor(manager, { code, mode = '1v1', isPrivate = false }) {
    this.manager = manager;
    this.code = code;
    this.mode = mode === '2v2' ? '2v2' : '1v1';
    this.isPrivate = isPrivate;
    this.capacity = this.mode === '2v2' ? 4 : 2;
    this.clients = []; // {client, team, slot}
    this.hostId = null;
    this.sim = null;
    this.bots = [];
    this.acc = 0;
    this.rematch = new Set();
    this.botDifficulty = 'normal';
    this.createdAt = Date.now();
  }

  get running() {
    return !!this.sim && this.sim.phase !== PHASE.MATCH_OVER;
  }

  seats() {
    const seats = [];
    const perTeam = this.capacity / 2;
    for (let slot = 0; slot < perTeam; slot++) for (const team of [0, 1]) seats.push({ team, slot });
    return seats;
  }

  addClient(client) {
    if (this.clients.length >= this.capacity || this.sim) return false;
    const seat = this.seats().find((s) => !this.clients.some((c) => c.team === s.team && c.slot === s.slot));
    if (!seat) return false;
    this.clients.push({ client, ...seat });
    client.room = this;
    if (!this.hostId) this.hostId = client.id;
    this.broadcastLobby();
    return true;
  }

  removeClient(client) {
    const idx = this.clients.findIndex((c) => c.client === client);
    if (idx < 0) return;
    const [seat] = this.clients.splice(idx, 1);
    client.room = null;
    this.rematch.delete(client.id);
    if (this.hostId === client.id) this.hostId = this.clients[0]?.client.id ?? null;

    if (this.sim) {
      for (const c of this.clients) send(c.client.ws, { t: MSG.LEFT, name: client.profile.name });
      if (this.running) {
        // a bot takes over the empty seat so the match can continue,
        // unless no humans are left at all
        const p = this.sim.players.find((pl) => pl.id === client.id);
        if (p && this.clients.length) {
          p.bot = true;
          p.name = `${p.name} (bot)`;
          this.bots.push(new BotBrain(this.sim, p.id, this.botDifficulty));
          const teamHumans = this.clients.filter((c) => c.team === seat.team);
          if (!teamHumans.length && this.mode === '1v1') this.sim.forfeit(seat.team);
        }
      }
    } else {
      this.broadcastLobby();
    }
    if (!this.clients.length) this.manager.removeRoom(this);
  }

  lobbyState() {
    return {
      t: MSG.LOBBY,
      code: this.code,
      mode: this.mode,
      isPrivate: this.isPrivate,
      hostId: this.hostId,
      capacity: this.capacity,
      players: this.clients.map((c) => ({
        id: c.client.id,
        name: c.client.profile.name,
        head: c.client.profile.head,
        team: c.team,
        slot: c.slot,
      })),
    };
  }

  broadcastLobby() {
    const state = this.lobbyState();
    for (const c of this.clients) send(c.client.ws, { ...state, you: c.client.id });
  }

  start() {
    if (this.sim) this.sim.dispose();
    const players = this.clients.map((c) => ({
      id: c.client.id,
      name: c.client.profile.name,
      team: c.team,
      slot: c.slot,
      head: c.client.profile.head,
      loadout: c.client.profile.loadout,
    }));
    // fill empty seats with bots
    let botId = -1;
    const botHeads = ['foam', 'gel', 'wood', 'dummy', 'metal'];
    for (const seat of this.seats()) {
      if (players.some((p) => p.team === seat.team && p.slot === seat.slot)) continue;
      players.push({
        id: botId--,
        name: randomBotName(),
        team: seat.team,
        slot: seat.slot,
        head: botHeads[Math.floor(Math.random() * 2)],
        loadout: DEFAULT_LOADOUT.slice(),
        bot: true,
        difficulty: this.botDifficulty,
      });
    }
    this.sim = new GameSim(this.manager.R, { players });
    this.bots = players.filter((p) => p.bot).map((p) => new BotBrain(this.sim, p.id, p.difficulty));
    this.acc = 0;
    this.rematch.clear();
    for (const c of this.clients) {
      send(c.client.ws, {
        t: MSG.MATCH,
        code: this.code,
        mode: this.mode,
        you: c.client.id,
        team: c.team,
        slot: c.slot,
        roundsToWin: this.sim.roundsToWin,
        roundTime: this.sim.roundTime,
        teamHead: this.sim.teamHead,
        players: this.sim.players.map((p) => ({
          id: p.id,
          name: p.name,
          team: p.team,
          slot: p.slot,
          head: p.head,
          loadout: p.loadout,
          bot: p.bot,
        })),
      });
    }
    this.sendSnapshot();
  }

  handleThrow(client, msg) {
    if (!this.sim) return;
    const now = Date.now();
    client.throwTimes = (client.throwTimes || []).filter((t) => now - t < 1000);
    if (client.throwTimes.length > 12) return;
    client.throwTimes.push(now);
    const ok = this.sim.requestThrow(
      client.id,
      String(msg.item),
      { x: +msg.dir?.[0], y: +msg.dir?.[1], z: +msg.dir?.[2] },
      +msg.power,
    );
    if (!ok) {
      send(client.ws, {
        t: MSG.REJECT,
        item: msg.item,
        seq: msg.seq,
        left: this.sim.cooldownLeft(client.id, String(msg.item)),
      });
    }
  }

  handleRematch(client) {
    if (!this.sim || this.sim.phase !== PHASE.MATCH_OVER) return;
    this.rematch.add(client.id);
    const humans = this.clients.map((c) => c.client.id);
    for (const c of this.clients)
      send(c.client.ws, { t: 'rematchVotes', votes: [...this.rematch], needed: humans.length });
    if (humans.every((id) => this.rematch.has(id))) this.start();
  }

  update(dt) {
    if (!this.sim) return;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= DT && steps < 6) {
      this.acc -= DT;
      steps++;
      for (const b of this.bots) b.update();
      this.sim.step();
      const events = this.sim.drainEvents();
      if (events.length) {
        const msg = JSON.stringify({ t: MSG.EVENTS, ev: events });
        for (const c of this.clients) if (c.client.ws.readyState === 1) c.client.ws.send(msg);
      }
      if (this.sim.tick % SNAP_EVERY === 0) this.sendSnapshot();
    }
    if (this.acc > DT * 6) this.acc = 0; // we fell far behind: drop time instead of spiralling
  }

  sendSnapshot() {
    const buf = encodeSnapshot(this.sim.snapshot());
    for (const c of this.clients) if (c.client.ws.readyState === 1) c.client.ws.send(buf);
  }

  dispose() {
    if (this.sim) this.sim.dispose();
    this.sim = null;
  }
}

export class RoomManager {
  constructor(R) {
    this.R = R;
    this.rooms = new Map();
    this.queue = []; // quick-match waiting clients
  }

  newCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  createRoom(opts) {
    const room = new Room(this, { ...opts, code: this.newCode() });
    this.rooms.set(room.code, room);
    return room;
  }

  removeRoom(room) {
    room.dispose();
    this.rooms.delete(room.code);
  }

  leave(client) {
    this.queue = this.queue.filter((c) => c !== client);
    if (client.room) client.room.removeClient(client);
  }

  quickMatch(client) {
    this.leave(client);
    const other = this.queue.find((c) => c !== client && c.ws.readyState === 1);
    if (other) {
      this.queue = this.queue.filter((c) => c !== other);
      const room = this.createRoom({ mode: '1v1', isPrivate: false });
      room.addClient(other);
      room.addClient(client);
      room.start();
    } else {
      this.queue.push(client);
      send(client.ws, { t: 'queued', waiting: this.queue.length });
    }
  }

  create(client, mode, botDifficulty) {
    this.leave(client);
    const room = this.createRoom({ mode, isPrivate: true });
    if (['easy', 'normal', 'hard'].includes(botDifficulty)) room.botDifficulty = botDifficulty;
    room.addClient(client);
  }

  join(client, code) {
    const room = this.rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return send(client.ws, { t: MSG.ERROR, message: 'No room with that code.' });
    if (room.sim) return send(client.ws, { t: MSG.ERROR, message: 'That match has already started.' });
    this.leave(client);
    if (!room.addClient(client)) return send(client.ws, { t: MSG.ERROR, message: 'That room is full.' });
    if (room.mode === '1v1' && room.clients.length === room.capacity) room.start();
  }

  startRoom(client) {
    const room = client.room;
    if (!room || room.sim || room.hostId !== client.id) return;
    room.start();
  }

  update(dt) {
    for (const room of [...this.rooms.values()]) {
      try {
        room.update(dt);
      } catch (err) {
        // one broken match must not take the whole server down
        console.error(`room ${room.code} crashed`, err);
        for (const c of room.clients) {
          send(c.client.ws, { t: MSG.ERROR, message: 'The match hit a server error and was closed.' });
          c.client.room = null;
        }
        room.clients = [];
        this.removeRoom(room);
      }
    }
  }

  stats() {
    let playing = 0;
    for (const r of this.rooms.values()) playing += r.clients.length;
    return { rooms: this.rooms.size, playing, queued: this.queue.length };
  }
}
