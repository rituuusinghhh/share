/*
 * Transfer protocol, independent of the UI.
 *
 * Control messages are JSON strings, file data is raw binary. The channel is ordered
 * and reliable, and each connection transfers one file at a time.
 *
 *   receiver -> hello{proof}          sender -> manifest{proof, files}
 *   receiver -> get{id, req, offset}  sender -> start{req}, <binary...>, end{req, sha256}
 *   receiver -> ack / pause / resume / cancel / done
 *   sender   -> hold{value} / cancelled / error / denied
 */
window.SA = window.SA || {};

SA.transfer = (() => {
  const { hmac, safeName } = SA.utils;
  const READ_SIZE = 1024 * 1024;

  async function newHasher() {
    const hasher = await window.hashwasm.createSHA256();
    hasher.init();
    return hasher;
  }

  const sendJSON = (channel, msg) => { if (channel.open) channel.send(JSON.stringify(msg)); };
  function parse(data) {
    try { const m = JSON.parse(data); return m && typeof m.t === 'string' ? m : null; } catch { return null; }
  }
  const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

  /* The proof ties the secret in the link to this exact DTLS connection, so knowing the
     session ID (as the signaling server does) is not enough to read the files. */
  const proof = (key, role, mine, theirs) => hmac(key, `${role}|${mine}|${theirs}`);

  /* ---------------------------------------------------------------- sender */

  /**
   * Serves files to one connected receiver.
   * files: () => [{id, file}]
   * hooks: onAuth(), onProgress(job), onState(job), onDone(job, ok)
   */
  function serve(channel, { key, files, hooks = {} }) {
    let authed = false;
    let job = null;
    let waiters = [];
    const wake = () => { const w = waiters; waiters = []; w.forEach((r) => r()); };
    const nap = () => new Promise((resolve) => { waiters.push(resolve); setTimeout(resolve, 200); });
    const authTimer = setTimeout(() => { if (!authed) channel.close(); }, 20000);

    const manifest = () => files().map(({ id, file }) => ({
      id, name: file.name, size: file.size, type: file.type || '', lastModified: file.lastModified,
    }));

    async function sendManifest() {
      if (!authed) return;
      sendJSON(channel, {
        t: 'manifest',
        proof: await proof(key, 'sender', channel.localPrint, channel.remotePrint),
        files: manifest(),
      });
    }

    const alive = (j) => job === j && channel.open && !j.cancelled;

    async function pump(j) {
      const { file } = j;
      try {
        const hasher = await newHasher();
        // Resume: hash the part the receiver already has, without sending it.
        for (let p = 0; p < j.offset && alive(j); p += READ_SIZE * 4) {
          hasher.update(new Uint8Array(await file.slice(p, Math.min(p + READ_SIZE * 4, j.offset)).arrayBuffer()));
        }
        if (!alive(j)) return;
        sendJSON(channel, { t: 'start', req: j.req });
        const chunk = channel.chunkSize;
        while (j.sent < file.size) {
          const block = new Uint8Array(await file.slice(j.sent, j.sent + READ_SIZE).arrayBuffer());
          if (!block.byteLength) throw new Error('read');
          for (let p = 0; p < block.byteLength; p += chunk) {
            while (alive(j) && (j.paused || j.held
              || channel.buffered > SA.config.bufferHigh
              || j.sent - j.acked > SA.config.ackWindow)) await nap();
            if (!alive(j)) return;
            const part = block.subarray(p, p + chunk);
            channel.send(part);
            hasher.update(part);
            j.sent += part.byteLength;
          }
        }
        if (alive(j)) sendJSON(channel, { t: 'end', req: j.req, sha256: hasher.digest('hex') });
      } catch (err) {
        if (!alive(j)) return;
        console.warn('Sending failed', err);
        sendJSON(channel, { t: 'error', req: j.req, message: 'The sender could not read this file. It may have been moved or changed.' });
        j.state = 'failed';
        hooks.onState?.(j);
      }
    }

    channel.onData(async (data) => {
      if (typeof data !== 'string' || data.length > 4096) return;
      const m = parse(data);
      if (!m) return;

      if (m.t === 'hello' && !authed) {
        const expected = await proof(key, 'receiver', channel.remotePrint, channel.localPrint);
        if (m.proof !== expected) {
          sendJSON(channel, { t: 'denied' });
          setTimeout(() => channel.close(), 500);
          return;
        }
        authed = true;
        clearTimeout(authTimer);
        hooks.onAuth?.();
        await sendManifest();
        return;
      }
      if (!authed) return;

      if (m.t === 'get') {
        const entry = files().find((f) => f.id === m.id);
        if (!entry || !isCount(m.req) || !isCount(m.offset) || m.offset > entry.file.size) {
          sendJSON(channel, { t: 'error', req: m.req, message: 'This file is no longer being shared.' });
          return;
        }
        job = { req: m.req, id: m.id, file: entry.file, offset: m.offset, sent: m.offset, acked: m.offset,
          paused: false, held: false, cancelled: false, state: 'sending' };
        hooks.onState?.(job);
        wake();
        pump(job);
        return;
      }
      if (!job || m.req !== job.req) return;
      if (m.t === 'ack' && isCount(m.received)) {
        job.acked = Math.min(m.received, job.sent);
        hooks.onProgress?.(job);
      } else if (m.t === 'pause' || m.t === 'resume') {
        job.paused = m.t === 'pause';
        job.state = job.paused ? 'paused' : 'sending';
        hooks.onState?.(job);
      } else if (m.t === 'cancel') {
        job.cancelled = true;
        job.state = 'cancelled';
        hooks.onState?.(job);
      } else if (m.t === 'done') {
        job.state = m.ok ? 'done' : 'failed';
        if (m.ok) job.acked = job.file.size;
        hooks.onDone?.(job, !!m.ok);
      }
      wake();
    });

    channel.onDrain(wake);
    channel.onClose(() => { clearTimeout(authTimer); wake(); });

    return {
      get job() { return job; },
      sendManifest,
      hold(value) {
        if (!job) return;
        job.held = value;
        sendJSON(channel, { t: 'hold', req: job.req, value });
        hooks.onState?.(job);
        wake();
      },
      cancel() {
        if (!job) return;
        job.cancelled = true;
        job.state = 'cancelled';
        sendJSON(channel, { t: 'cancelled', req: job.req });
        hooks.onState?.(job);
        wake();
      },
    };
  }

  /* ---------------------------------------------------------------- sinks */
  /* A sink is where received bytes go: write(u8), close() commits, abort() discards. */

  const BATCH = 1024 * 1024;
  const OPFS_DIR = 'sa-incoming';

  function batched(flush) {
    let parts = [];
    let size = 0;
    const drain = async () => {
      if (!size) return;
      const blob = new Blob(parts);
      parts = [];
      size = 0;
      await flush(blob);
    };
    return {
      async add(u8) { parts.push(u8); size += u8.byteLength; if (size >= BATCH) await drain(); },
      drain,
    };
  }

  function memorySink(name) {
    let blobs = [];
    const buffer = batched(async (b) => { blobs.push(b); });
    return {
      kind: 'memory',
      write: (u8) => buffer.add(u8),
      async close() {
        await buffer.drain();
        SA.utils.saveBlob(new Blob(blobs, { type: 'application/octet-stream' }), name);
        blobs = [];
      },
      async abort() { blobs = []; },
    };
  }

  async function writableSink(kind, handle, { after, discard } = {}) {
    const writable = await handle.createWritable();
    const buffer = batched((b) => writable.write(b));
    return {
      kind,
      write: (u8) => buffer.add(u8),
      async close() { await buffer.drain(); await writable.close(); await after?.(); },
      async abort() {
        try { await writable.abort(); } catch { /* already closed */ }
        try { await discard?.(); } catch { /* nothing to remove */ }
      },
    };
  }

  const opfsSupported = () => !!(navigator.storage?.getDirectory
    && window.FileSystemFileHandle?.prototype.createWritable);

  /* Browser-private disk storage, then handed to the normal download manager. */
  async function opfsSink(name) {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });
    const temp = `${Date.now()}-${SA.utils.randomId(8)}`;
    const handle = await dir.getFileHandle(temp, { create: true });
    return writableSink('storage', handle, {
      after: async () => {
        const file = await handle.getFile();
        SA.utils.saveBlob(file.slice(0, file.size, 'application/octet-stream'), name);
      },
      discard: () => dir.removeEntry(temp),
    });
  }

  /* Remove temporary copies left by earlier visits (older than one day). */
  async function cleanupStorage() {
    if (!opfsSupported()) return;
    try {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR);
      for await (const entry of dir.keys()) {
        if (Date.now() - parseInt(entry, 10) > 86400000) await dir.removeEntry(entry);
      }
    } catch { /* no temporary folder yet */ }
  }

  /* Writes into a folder the user chose, never overwriting an existing file. */
  async function directorySink(dirHandle, name) {
    const clean = safeName(name);
    const dot = clean.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
    let candidate = clean;
    for (let n = 1; ; n++) {
      try {
        await dirHandle.getFileHandle(candidate);
      } catch (err) {
        if (err.name === 'NotFoundError') break;
        if (err.name !== 'TypeMismatchError') throw err;
      }
      candidate = `${stem} (${n})${ext}`;
    }
    const handle = await dirHandle.getFileHandle(candidate, { create: true });
    return writableSink('folder', handle, { discard: () => dirHandle.removeEntry(candidate) });
  }

  /* -------------------------------------------------------------- receiver */

  const ACK_EVERY = 1024 * 1024;

  /**
   * hooks: onManifest(files), onItem(item), onDenied()
   * item: {id, meta, state: queued|starting|receiving|verifying|paused|done|failed|cancelled,
   *        received, sha256, error, held}
   */
  class Receiver {
    constructor(key, hooks) {
      this.key = key;
      this.hooks = hooks;
      this.files = [];
      this.items = new Map();
      this.queue = [];
      this.current = null;
      this.channel = null;
      this.ready = false;
      this.req = 0;
    }

    async attach(channel) {
      this.channel = channel;
      this.ready = false;
      channel.onData((data) => {
        if (this.channel !== channel) return;
        if (typeof data === 'string') this.#control(data, channel);
        else this.#chunk(new Uint8Array(data));
      });
      channel.onClose(() => {
        if (this.channel !== channel) return;
        this.ready = false;
        const item = this.current;
        if (item) { item.started = false; this.#emit(item); }
      });
      sendJSON(channel, { t: 'hello', proof: await proof(this.key, 'receiver', channel.localPrint, channel.remotePrint) });
    }

    async #control(data, channel) {
      const m = parse(data);
      if (!m) return;
      if (m.t === 'denied') { this.hooks.onDenied?.(); return; }
      if (m.t === 'manifest') {
        const expected = await proof(this.key, 'sender', channel.remotePrint, channel.localPrint);
        if (m.proof !== expected || !Array.isArray(m.files)) { this.hooks.onDenied?.(); channel.close(); return; }
        this.files = m.files
          .filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string' && isCount(f.size))
          .map((f) => ({ id: f.id, name: f.name, size: f.size, type: String(f.type || '') }));
        const first = !this.ready;
        this.ready = true;
        this.hooks.onManifest?.(this.files);
        if (first) { if (this.current) this.#request(this.current); else this.#next(); }
        return;
      }
      const item = this.current;
      if (!item || m.req !== item.req) return;
      if (m.t === 'start') {
        item.started = true;
        if (item.state !== 'paused') item.state = 'receiving';
        this.#emit(item);
      } else if (m.t === 'end') {
        this.#finish(item, String(m.sha256));
      } else if (m.t === 'hold') {
        item.held = !!m.value;
        this.#emit(item);
      } else if (m.t === 'cancelled') {
        this.#end(item, 'cancelled', 'The sender cancelled this transfer.');
      } else if (m.t === 'error') {
        this.#end(item, 'failed', String(m.message).slice(0, 200));
      }
    }

    download(id, sink) {
      const meta = this.files.find((f) => f.id === id);
      const old = this.items.get(id);
      if (!meta || (old && ['queued', 'starting', 'receiving', 'verifying', 'paused'].includes(old.state))) return;
      const item = { id, meta, sink, state: 'queued', received: 0, written: 0, acked: 0, started: false };
      this.items.set(id, item);
      this.queue.push(item);
      this.#emit(item);
      this.#next();
    }

    async #next() {
      if (this.current || !this.ready) return;
      const item = this.queue.shift();
      if (!item) return;
      this.current = item;
      item.state = 'starting';
      this.#emit(item);
      try {
        item.hasher = await newHasher();
        if (typeof item.sink === 'function') item.sink = await item.sink(item.meta);
      } catch (err) {
        console.warn(err);
        this.#end(item, 'failed', 'Could not open a place to save this file.');
        return;
      }
      item.chain = Promise.resolve();
      if (this.current === item) this.#request(item);
      else await item.sink.abort();
    }

    async #request(item) {
      if (!item.chain) return; // still being prepared by #next
      item.started = false;
      await item.chain; // every received byte is written and hashed before we ask for more
      if (this.current !== item || !this.ready) return;
      item.req = ++this.req;
      const paused = item.state === 'paused';
      item.received = item.written;
      item.acked = item.written;
      item.state = paused ? 'paused' : 'starting';
      item.held = false;
      this.#emit(item);
      sendJSON(this.channel, { t: 'get', id: item.id, req: item.req, offset: item.written });
      if (paused) sendJSON(this.channel, { t: 'pause', req: item.req });
    }

    #chunk(u8) {
      const item = this.current;
      if (!item || !item.started) return; // late data from a cancelled request
      item.received += u8.byteLength;
      if (item.received > item.meta.size) { this.#cancelRemote(item); this.#end(item, 'failed', 'Received more data than expected.'); return; }
      const req = item.req;
      item.chain = item.chain.then(async () => {
        if (this.current !== item) return;
        await item.sink.write(u8);
        item.hasher.update(u8);
        item.written += u8.byteLength;
        if (item.written - item.acked >= ACK_EVERY || item.written === item.meta.size) {
          item.acked = item.written;
          sendJSON(this.channel, { t: 'ack', req, received: item.written });
        }
        // Redrawing for every 64 KB chunk would slow the transfer itself.
        const now = performance.now();
        if (now - (item.drawn || 0) > 150 || item.written === item.meta.size) { item.drawn = now; this.#emit(item); }
      }).catch((err) => {
        console.warn(err);
        this.#cancelRemote(item);
        this.#end(item, 'failed', err.name === 'QuotaExceededError'
          ? 'Not enough free storage on this device.' : 'Could not write the file.');
      });
    }

    async #finish(item, expected) {
      item.started = false;
      await item.chain;
      if (this.current !== item) return;
      item.state = 'verifying';
      this.#emit(item);
      const actual = item.hasher.digest('hex');
      const ok = item.written === item.meta.size && actual === expected;
      try {
        if (ok) await item.sink.close(); // the file is saved only after it passes the check
      } catch (err) {
        console.warn(err);
        sendJSON(this.channel, { t: 'done', req: item.req, ok: false });
        this.#end(item, 'failed', 'Verified, but saving the file failed.');
        return;
      }
      item.sha256 = actual;
      sendJSON(this.channel, { t: 'done', req: item.req, ok });
      this.#end(item, ok ? 'done' : 'failed', ok ? '' : 'Checksum mismatch. The damaged data was discarded.');
    }

    #end(item, state, error = '') {
      if (['done', 'failed', 'cancelled'].includes(item.state)) return;
      item.state = state;
      item.error = error;
      if (state !== 'done' && item.sink?.abort) item.sink.abort();
      this.queue = this.queue.filter((q) => q !== item);
      this.#emit(item);
      if (this.current === item) { this.current = null; this.#next(); }
    }

    #cancelRemote(item) { if (this.channel && item.req) sendJSON(this.channel, { t: 'cancel', req: item.req }); }

    pause(id) {
      const item = this.items.get(id);
      if (item !== this.current || !['receiving', 'starting'].includes(item?.state)) return;
      item.state = 'paused';
      sendJSON(this.channel, { t: 'pause', req: item.req });
      this.#emit(item);
    }

    resume(id) {
      const item = this.items.get(id);
      if (item !== this.current || item?.state !== 'paused') return;
      item.state = 'receiving';
      sendJSON(this.channel, { t: 'resume', req: item.req });
      this.#emit(item);
    }

    cancel(id) {
      const item = this.items.get(id);
      if (!item) return;
      if (item === this.current) this.#cancelRemote(item);
      this.#end(item, 'cancelled');
    }

    #emit(item) { this.hooks.onItem?.(item); }
  }

  return { serve, Receiver, memorySink, opfsSink, opfsSupported, directorySink, writableSink, cleanupStorage };
})();
