// Minimal Discord Rich Presence client over Discord's local IPC pipe.
// No extra packages: it speaks the same small protocol the official SDKs use.
// If Discord isn't running, it quietly retries and connects once Discord starts.
const net = require('net');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const RETRY_MS = 20000;
const MIN_GAP_MS = 4000; // Discord allows about 5 presence updates per 20 seconds

function pipePath(i) {
  const custom = process.env.CELESTIAL_DISCORD_PIPE; // used by tests
  if (custom) return `${custom}-${i}`;
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
  const dir = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  return `${dir.replace(/\/$/, '')}/discord-ipc-${i}`;
}

function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

class DiscordPresence {
  constructor(clientId) {
    this.clientId = clientId;
    this.socket = null;
    this.ready = false;
    this.enabled = false;
    this.activity = null;      // what we want Discord to show
    this.sentKey = null;       // what Discord currently shows
    this.lastSent = 0;
    this.sendTimer = null;
    this.retryTimer = null;
    this.buffer = Buffer.alloc(0);
    this.nonce = 0;
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.enabled) this.connect();
    else this.disconnect();
  }

  setActivity(activity) {
    this.activity = activity;
    this.scheduleSend();
  }

  connect(index = 0) {
    if (!this.enabled || this.socket) return;
    clearTimeout(this.retryTimer);
    if (index > 9) {
      this.retryTimer = setTimeout(() => this.connect(0), RETRY_MS);
      return;
    }
    const socket = net.createConnection(pipePath(index));
    let opened = false;
    socket.once('connect', () => {
      opened = true;
      this.socket = socket;
      this.buffer = Buffer.alloc(0);
      socket.write(encode(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
    });
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('error', () => { /* handled by close */ });
    socket.on('close', () => {
      if (!opened) return this.connect(index + 1); // try the next pipe number
      this.socket = null;
      this.ready = false;
      this.sentKey = null;
      if (this.enabled) this.retryTimer = setTimeout(() => this.connect(0), RETRY_MS);
    });
  }

  disconnect() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.sendTimer);
    if (this.socket) {
      if (this.ready) this.write({ cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null } });
      const s = this.socket;
      this.socket = null;
      this.ready = false;
      this.sentKey = null;
      setTimeout(() => s.destroy(), 200);
    }
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const op = this.buffer.readInt32LE(0);
      const len = this.buffer.readInt32LE(4);
      if (this.buffer.length < 8 + len) break;
      const body = this.buffer.subarray(8, 8 + len);
      this.buffer = this.buffer.subarray(8 + len);
      let msg = null;
      try { msg = JSON.parse(body.toString('utf8')); } catch (e) { /* ignore */ }

      if (op === OP.PING && this.socket) this.socket.write(encode(OP.PONG, msg || {}));
      else if (op === OP.CLOSE && this.socket) this.socket.destroy();
      else if (op === OP.FRAME && msg && msg.evt === 'READY') {
        this.ready = true;
        this.scheduleSend();
      }
    }
  }

  write(payload) {
    if (this.socket) this.socket.write(encode(OP.FRAME, { ...payload, nonce: String(++this.nonce) }));
  }

  scheduleSend() {
    if (!this.ready || this.sendTimer) return;
    const wait = Math.max(0, this.lastSent + MIN_GAP_MS - Date.now());
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      if (!this.ready) return;
      const key = JSON.stringify(this.activity);
      if (key === this.sentKey) return;
      this.write({ cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: this.activity } });
      this.sentKey = key;
      this.lastSent = Date.now();
    }, wait);
  }
}

module.exports = { DiscordPresence };
