/* ShareAnything - deployment configuration. Everything here is PUBLIC once deployed. */
window.SA = window.SA || {};

SA.config = Object.freeze({
  /*
   * Signaling server: introduces the two browsers to each other.
   * null = the free public PeerJS cloud (0.peerjs.com). No account, no uptime guarantee.
   * To self-host a PeerServer: { host: 'example.org', port: 443, path: '/', secure: true }
   */
  signaling: null,

  /* STUN lets a browser discover its public address. It never carries file data. */
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    /*
     * TURN relay (optional). Needed when a direct route is impossible (some mobile,
     * office and school networks). None is configured: there is no dependable free one
     * that works without an account. If you add your own, remember the credentials
     * become visible to every visitor.
     * { urls: 'turn:turn.example.org:3478', username: 'user', credential: 'secret' },
     */
  ],

  chunkSize: 64 * 1024,             // bytes per DataChannel message
  bufferHigh: 4 * 1024 * 1024,      // stop queuing above this many buffered bytes
  bufferLow: 1024 * 1024,           // resume queuing below this
  ackWindow: 16 * 1024 * 1024,      // max bytes sent but not yet written by the receiver
  storageThreshold: 50 * 1024 * 1024,  // from this size, receive into browser disk storage
  pickerThreshold: 200 * 1024 * 1024,  // from this size, ask where to save (Chrome/Edge)
  connectTimeoutMs: 25000,
});
