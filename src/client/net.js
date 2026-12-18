// WebSocket connection to the game server.

import { MSG, isSnapshot, decodeSnapshot } from '../shared/protocol.js';

export function serverUrl() {
  const q = new URLSearchParams(location.search).get('server');
  if (q) {
    if (/^wss?:\/\//.test(q)) return q;
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${q.replace(/\/$/, '')}/ws`;
  }
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.onSnapshot = null;
    this.connected = false;
    this.id = null;
    this.rtt = 0;
    this._pingTimer = null;
  }

  on(type, fn) {
    this.handlers.set(type, fn);
  }

  off(type) {
    this.handlers.delete(type);
  }

  connect(timeoutMs = 6000) {
    if (this.connected) return Promise.resolve(this);
    if (this._connecting) return this._connecting;
    this._connecting = new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try {
        ws = new WebSocket(serverUrl());
      } catch (e) {
        this._connecting = null;
        reject(e);
        return;
      }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this._connecting = null;
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          reject(new Error('timeout'));
        }
      }, timeoutMs);
      ws.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) {
          if (isSnapshot(e.data) && this.onSnapshot) this.onSnapshot(decodeSnapshot(e.data));
          return;
        }
        let msg;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg.t === MSG.WELCOME) {
          this.id = msg.id;
          this.connected = true;
          this.stats = msg;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this._connecting = null;
            this._startPing();
            resolve(this);
          }
        }
        if (msg.t === MSG.PONG) this.rtt = performance.now() - msg.ts;
        const h = this.handlers.get(msg.t);
        if (h) h(msg);
      };
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false;
        this.ws = null;
        clearInterval(this._pingTimer);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this._connecting = null;
          reject(new Error('closed'));
        }
        if (was) this.handlers.get('close')?.();
      };
      ws.onerror = () => {
        /* onclose follows */
      };
    });
    return this._connecting;
  }

  _startPing() {
    clearInterval(this._pingTimer);
    const ping = () => this.send({ t: MSG.PING, ts: performance.now() });
    ping();
    this._pingTimer = setInterval(ping, 2000);
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  close() {
    clearInterval(this._pingTimer);
    if (this.ws) this.ws.close();
    this.ws = null;
    this.connected = false;
  }
}
