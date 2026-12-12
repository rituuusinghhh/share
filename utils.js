/* Small shared helpers. */
window.SA = window.SA || {};

SA.utils = (() => {
  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

  function formatBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), UNITS.length - 1);
    const v = n / 1024 ** i;
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${UNITS[i]}`;
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '--';
    const s = Math.ceil(seconds);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  }

  function extension(name) {
    const dot = name.lastIndexOf('.');
    return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
  }

  /* Keeps the original name; only removes characters that are unsafe in a file name
     (path separators, control characters and text-direction overrides). */
  function safeName(name) {
    let out = String(name ?? '')
      .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim();
    if (!out || out === '.' || out === '..') out = 'file';
    if (out.length > 200) {
      const ext = extension(out);
      out = out.slice(0, 190) + (ext ? `.${ext.slice(0, 9)}` : '');
    }
    return out;
  }

  const RISKY = new Set(['apk', 'app', 'bat', 'cmd', 'com', 'cpl', 'deb', 'dmg', 'exe', 'hta',
    'htm', 'html', 'jar', 'js', 'jse', 'lnk', 'msi', 'pkg', 'ps1', 'reg', 'rpm', 'scr', 'sh',
    'svg', 'vbs', 'wsf', 'docm', 'xlsm', 'pptm', 'iso']);
  const isRisky = (name) => RISKY.has(extension(name));

  const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
  function randomId(length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, (b) => ALPHABET[b & 31]).join('');
  }

  async function hmac(secret, message) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
    return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName(name);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Long delay: large blobs can take a while for the browser to copy out.
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    }
  }

  /* Speed over a sliding 3 second window. */
  class RateMeter {
    constructor() { this.samples = []; }
    add(totalBytes) {
      const now = performance.now();
      this.samples.push([now, totalBytes]);
      while (this.samples.length > 2 && now - this.samples[0][0] > 3000) this.samples.shift();
    }
    rate() {
      if (this.samples.length < 2) return 0;
      const [t0, b0] = this.samples[0];
      const [t1, b1] = this.samples[this.samples.length - 1];
      if (performance.now() - t1 > 2000 || t1 === t0) return 0;
      return Math.max(0, ((b1 - b0) * 1000) / (t1 - t0));
    }
    reset() { this.samples = []; }
  }

  return { formatBytes, formatDuration, extension, safeName, isRisky, randomId, hmac, saveBlob, copyText, RateMeter };
})();
