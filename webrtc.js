/* WebRTC connection handling. PeerJS does the signaling; data flows over the DataChannel. */
window.SA = window.SA || {};

SA.rtc = (() => {
  const peerOptions = () => ({
    ...(SA.config.signaling || {}),
    config: { iceServers: SA.config.iceServers, sdpSemantics: 'unified-plan' },
    debug: 1,
  });

  const supported = () => !!(window.RTCPeerConnection && window.Peer && window.crypto?.subtle && window.WebAssembly);

  const fingerprint = (desc) => (/a=fingerprint:\s*(\S+ \S+)/i.exec(desc?.sdp || '')?.[1] || '').toLowerCase();

  /* Wraps an open PeerJS connection in the small interface file-transfer.js expects. */
  function wrap(conn) {
    const dc = conn.dataChannel;
    const pc = conn.peerConnection;
    const closers = [];
    let open = true;
    let lostTimer = null;
    let dataHandler = null;
    const pending = [];

    const closed = () => {
      if (!open) return;
      open = false;
      clearTimeout(lostTimer);
      try { conn.close(); } catch { /* already closed */ }
      try { pc.close(); } catch { /* already closed */ }
      closers.forEach((fn) => fn());
    };

    conn.on('data', (d) => (dataHandler ? dataHandler(d) : pending.push(d)));
    conn.on('close', closed);
    conn.on('error', closed);
    dc.addEventListener('close', closed);
    pc.addEventListener('connectionstatechange', () => {
      clearTimeout(lostTimer);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closed();
      else if (pc.connectionState === 'disconnected') lostTimer = setTimeout(closed, 10000);
    });
    dc.bufferedAmountLowThreshold = SA.config.bufferLow;

    return {
      get open() { return open && dc.readyState === 'open'; },
      get buffered() { return dc.bufferedAmount; },
      chunkSize: Math.min(SA.config.chunkSize, pc.sctp?.maxMessageSize || SA.config.chunkSize),
      localPrint: fingerprint(pc.localDescription),
      remotePrint: fingerprint(pc.remoteDescription),
      send(data) { dc.send(data); },
      onData(fn) { dataHandler = fn; pending.splice(0).forEach(fn); },
      onDrain(fn) { dc.addEventListener('bufferedamountlow', fn); },
      onClose(fn) { closers.push(fn); },
      close: closed,
      /* Which kind of network path was chosen. */
      async route() {
        try {
          const stats = await pc.getStats();
          let pair = null;
          stats.forEach((s) => {
            if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
          });
          if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
          if (!pair) return '';
          const types = [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType];
          if (types.includes('relay')) return 'Relayed through TURN';
          return types.every((t) => t === 'host') ? 'Direct (same network)' : 'Direct peer-to-peer';
        } catch { return ''; }
      },
    };
  }

  /* Sender side: registers the session ID and accepts receivers. */
  function host(sessionId, { onStatus, onChannel }) {
    let peer = null;
    let stopped = false;
    let retryTimer = null;
    let attempts = 0;
    const channels = new Set();

    const retry = (fn) => {
      clearTimeout(retryTimer);
      if (stopped) return;
      if (++attempts > 8) { onStatus('error', 'Cannot reach the signaling server. Check your connection, then stop and share again.'); return; }
      onStatus('reconnecting', 'Signaling connection lost. Reconnecting…');
      retryTimer = setTimeout(fn, Math.min(1000 * attempts, 8000));
    };

    function create() {
      if (stopped) return;
      peer = new window.Peer(sessionId, peerOptions());
      const mine = peer;
      peer.on('open', () => { attempts = 0; onStatus('ready', 'Ready. Waiting for receivers.'); });
      peer.on('connection', (conn) => {
        conn.on('open', () => {
          if (stopped) return;
          const channel = wrap(conn);
          channels.add(channel);
          channel.onClose(() => channels.delete(channel));
          onChannel(channel);
        });
        conn.on('error', (e) => console.warn('Incoming connection failed', e.type));
      });
      peer.on('disconnected', () => retry(() => { if (mine === peer && !mine.destroyed) mine.reconnect(); }));
      peer.on('close', () => retry(create));
      peer.on('error', (err) => {
        console.warn('Signaling error:', err.type);
        if (mine !== peer) return;
        if (mine.destroyed) retry(create);
      });
    }

    onStatus('connecting', 'Contacting the signaling server…');
    create();

    return {
      /* Called when the page becomes visible again (phones suspend background tabs). */
      wake() {
        if (stopped || !peer) return;
        attempts = 0;
        if (peer.destroyed) create();
        else if (peer.disconnected) peer.reconnect();
      },
      stop() {
        stopped = true;
        clearTimeout(retryTimer);
        channels.forEach((c) => c.close());
        peer?.destroy();
      },
    };
  }

  /* Receiver side: one connection attempt. Resolves with a channel or rejects with a reason. */
  function join(sessionId) {
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(peerOptions());
      let done = false;
      const fail = (reason) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(reason));
      };
      let signaled = false;
      const timer = setTimeout(() => fail(signaled ? 'blocked' : 'signaling'), SA.config.connectTimeoutMs);
      peer.on('open', () => {
        signaled = true;
        const conn = peer.connect(sessionId, { reliable: true, serialization: 'raw' });
        conn.on('open', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const channel = wrap(conn);
          channel.onClose(() => peer.destroy());
          resolve(channel);
        });
        conn.on('error', () => fail('blocked'));
        conn.on('iceStateChanged', (s) => { if (s === 'failed') fail('blocked'); });
      });
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') fail('offline');
        else fail(signaled ? 'blocked' : 'signaling');
      });
    });
  }

  return { host, join, supported };
})();
