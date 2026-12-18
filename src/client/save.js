// Player profile, unlocks and settings, kept in localStorage.

import { STARTER_ITEMS, DEFAULT_LOADOUT, LOADOUT_SIZE, getItem, ITEMS } from '../shared/items.js';
import { getHead, HEADS } from '../shared/heads.js';

const KEY = 'headtoss.save.v1';

function randomName() {
  const a = ['Foam', 'Splat', 'Bonk', 'Tomato', 'Brick', 'Gel', 'Yeet', 'Lobber', 'Chucky', 'Thud'];
  return `${a[Math.floor(Math.random() * a.length)]}${Math.floor(100 + Math.random() * 900)}`;
}

function defaults() {
  return {
    v: 1,
    name: randomName(),
    coins: 0,
    heads: ['foam'],
    items: [...STARTER_ITEMS],
    head: 'foam',
    loadout: [...DEFAULT_LOADOUT],
    settings: {
      quality: null, // filled in with the device default on first run
      volume: 0.8,
      arc: 'full', // full | short | off
      autoSwitch: true,
      showFps: false,
    },
    stats: { matches: 0, wins: 0, rounds: 0, kos: 0, hits: 0, throws: 0 },
  };
}

class Save {
  constructor() {
    this.data = defaults();
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      const base = defaults();
      this.data = {
        ...base,
        ...d,
        settings: { ...base.settings, ...(d.settings || {}) },
        stats: { ...base.stats, ...(d.stats || {}) },
      };
      // repair anything that no longer exists
      const s = this.data;
      s.heads = [...new Set(['foam', ...(s.heads || []).filter((id) => HEADS.some((h) => h.id === id))])];
      s.items = [...new Set([...STARTER_ITEMS, ...(s.items || []).filter((id) => getItem(id))])];
      if (!s.heads.includes(s.head)) s.head = 'foam';
      s.loadout = (s.loadout || []).filter((id) => s.items.includes(id)).slice(0, LOADOUT_SIZE);
      if (!s.loadout.length) s.loadout = [...DEFAULT_LOADOUT];
      s.coins = Math.max(0, Math.floor(Number(s.coins) || 0));
    } catch {
      this.data = defaults();
    }
  }

  write() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* storage full or disabled: keep playing without saving */
    }
  }

  get settings() {
    return this.data.settings;
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this.write();
  }

  setName(name) {
    const clean = String(name || '').replace(/[^\p{L}\p{N} _.\-!?']/gu, '').trim().slice(0, 16);
    this.data.name = clean || this.data.name;
    this.write();
  }

  addCoins(n) {
    this.data.coins = Math.max(0, this.data.coins + Math.round(n));
    this.write();
  }

  ownsHead(id) {
    return this.data.heads.includes(id);
  }

  ownsItem(id) {
    return this.data.items.includes(id);
  }

  buyHead(id) {
    const h = getHead(id);
    if (!h || h.id !== id || this.ownsHead(id) || this.data.coins < h.price) return false;
    this.data.coins -= h.price;
    this.data.heads.push(id);
    this.data.head = id;
    this.write();
    return true;
  }

  buyItem(id) {
    const it = getItem(id);
    if (!it || this.ownsItem(id) || this.data.coins < it.price) return false;
    this.data.coins -= it.price;
    this.data.items.push(id);
    if (this.data.loadout.length < LOADOUT_SIZE) this.data.loadout.push(id);
    this.write();
    return true;
  }

  equipHead(id) {
    if (!this.ownsHead(id)) return false;
    this.data.head = id;
    this.write();
    return true;
  }

  /** Toggle an item in the loadout. Returns false if it can't be added. */
  toggleLoadout(id) {
    const l = this.data.loadout;
    const i = l.indexOf(id);
    if (i >= 0) {
      if (l.length <= 1) return false;
      l.splice(i, 1);
    } else {
      if (!this.ownsItem(id)) return false;
      if (l.length >= LOADOUT_SIZE) l.shift();
      l.push(id);
    }
    // keep the loadout in catalogue order so slot numbers stay predictable
    l.sort((a, b) => ITEMS.findIndex((x) => x.id === a) - ITEMS.findIndex((x) => x.id === b));
    this.write();
    return true;
  }

  recordMatch({ won, rounds, kos, hits, throws }) {
    const st = this.data.stats;
    st.matches++;
    if (won) st.wins++;
    st.rounds += rounds || 0;
    st.kos += kos || 0;
    st.hits += hits || 0;
    st.throws += throws || 0;
    this.write();
  }

  profile() {
    return { name: this.data.name, head: this.data.head, loadout: [...this.data.loadout] };
  }
}

export const save = new Save();
