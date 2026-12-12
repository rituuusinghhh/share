/* User interface: wires the page to the transfer and connection modules. */
(() => {
  const { utils: U, transfer: T, rtc, qr, config } = window.SA;
  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(Boolean));
    return node;
  }
  const button = (label, onclick, cls = 'ghost') =>
    el('button', { type: 'button', className: `btn small ${cls}`, textContent: label, onclick });

  let toastTimer;
  function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
  }

  function fileRow(name, size, type) {
    const ext = U.extension(name);
    const meta = el('div', { className: 'meta' });
    const info = el('div', { className: 'meta' },
      [U.formatBytes(size), ext ? `.${ext}` : 'no extension', type || 'unknown type'].join(' · '),
      U.isRisky(name) && el('span', { className: 'risk', textContent: ' · can run code: open only if you trust the sender' }));
    const actions = el('div', { className: 'actions' });
    const fill = el('i');
    const bar = el('div', { className: 'bar', hidden: true }, fill);
    const row = el('li', { className: 'file' },
      el('div', { className: 'ext', textContent: ext.slice(0, 5) || 'file', ariaHidden: 'true' }),
      el('div', {}, el('div', { className: 'name', textContent: name }), info, meta),
      actions, bar);
    return { row, meta, actions, bar, fill };
  }

  function setBar(ui, fraction) {
    ui.bar.hidden = false;
    ui.fill.style.transform = `scaleX(${Math.min(1, fraction || 0)})`;
  }

  function progressText(done, total, meter) {
    const rate = meter.rate();
    const percent = total ? Math.floor((done / total) * 100) : 100;
    return `${percent}% · ${U.formatBytes(done)} of ${U.formatBytes(total)} · ${U.formatBytes(rate)}/s · ${rate ? U.formatDuration((total - done) / rate) : '--'} left`;
  }

  // Keep the screen on during a session where the browser allows it.
  let wakeLock = null;
  let wantAwake = false;
  async function keepAwake(on) {
    wantAwake = on;
    try {
      if (on && !document.hidden && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock?.request('screen');
      else if (!on) { await wakeLock?.release(); wakeLock = null; }
    } catch { /* not allowed, for example on low battery */ }
  }

  $('menu-btn').onclick = () => {
    const open = $('nav-links').classList.toggle('open');
    $('menu-btn').setAttribute('aria-expanded', String(open));
  };
  $('nav-links').onclick = () => $('nav-links').classList.remove('open');

  if (!rtc.supported()) {
    $('unsupported').hidden = false;
    $('send-view').hidden = true;
    return;
  }
  T.cleanupStorage();

  // A link to a different session (or back home) needs a fresh start.
  const link = /^#s=([a-z0-9-]{8,64})\.([a-z2-7]{16,64})$/.exec(location.hash);
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#s=') || (link && !location.hash)) location.reload();
  });

  if (location.hash.startsWith('#s=')) startReceiver();
  else startSender();

  /* ================================================================ sender */
  /* Paste box for people who received a link. Only the session code is used, so a
     pasted address can never send the visitor to another website. */
  function setupGetFiles(isSharing) {
    const form = $('get-form');
    const input = $('get-input');
    const error = $('get-error');

    $('get-btn').onclick = () => {
      form.hidden = !form.hidden;
      $('get-btn').setAttribute('aria-expanded', String(!form.hidden));
      if (!form.hidden) input.focus();
    };

    if (navigator.clipboard?.readText) {
      $('paste-btn').hidden = false;
      $('paste-btn').onclick = async () => {
        try { input.value = await navigator.clipboard.readText(); error.textContent = ''; }
        catch { error.textContent = 'Could not read the clipboard. Press and hold in the box, then choose Paste.'; }
      };
    }

    input.oninput = () => { error.textContent = ''; };
    form.onsubmit = (e) => {
      e.preventDefault();
      const code = /s=(sa-[a-z2-7]{20}\.[a-z2-7]{32})(?![a-z2-7])/i.exec(input.value)?.[1].toLowerCase();
      if (!code) {
        error.textContent = 'That is not a complete sharing link. Copy the whole link and paste it again.';
        return;
      }
      // While this tab is sharing, open the other session separately so sharing continues.
      if (isSharing()) window.open(`${location.href.split('#')[0]}#s=${code}`, '_blank', 'noopener');
      else location.hash = `s=${code}`; // the hashchange handler reloads into the receiver view
    };
  }

  function startSender() {
    const files = [];               // {id, file, ui}
    const peers = new Set();        // connected, authenticated receivers
    let session = null;             // {host, key}
    let shareAfterPick = false;
    let peerCount = 0;
    let sentFinished = 0;
    const totalMeter = new U.RateMeter();
    const input = $('file-input');
    const drop = $('dropzone');

    setupGetFiles(() => !!session);

    const pick = (share) => { shareAfterPick = share; input.value = ''; input.click(); };
    $('browse-btn').onclick = () => pick(false);
    $('share-btn').onclick = () => (files.length ? startSession() : pick(true));
    drop.onclick = (e) => { if (!e.target.closest('button, input')) pick(false); };
    input.onchange = () => {
      addFiles(input.files);
      if (shareAfterPick && files.length) startSession();
      shareAfterPick = false;
    };

    // Accept drops anywhere, so a near miss never navigates away from the session.
    const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      drop.classList.add('over');
    });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('over'); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      drop.classList.remove('over');
      let folders = 0;
      const dropped = [...e.dataTransfer.items]
        .filter((item) => item.kind === 'file')
        .filter((item) => (item.webkitGetAsEntry?.()?.isDirectory ? (folders++, false) : true))
        .map((item) => item.getAsFile())
        .filter(Boolean);
      addFiles(dropped);
      if (folders) toast('Folders are not supported. Zip the folder and add the ZIP file.');
    });

    function addFiles(list) {
      for (const file of list) {
        const entry = { id: U.randomId(12), file, ui: fileRow(file.name, file.size, file.type) };
        const remove = button('Remove', () => removeFile(entry));
        remove.setAttribute('aria-label', `Remove ${file.name}`);
        entry.ui.actions.append(remove);
        files.push(entry);
        $('file-list').append(entry.ui.row);
      }
      filesChanged();
    }

    function removeFile(entry) {
      files.splice(files.indexOf(entry), 1);
      entry.ui.row.remove();
      peers.forEach((p) => { if (p.sender.job?.id === entry.id && p.sender.job.state !== 'done') p.sender.cancel(); });
      filesChanged();
    }

    $('clear-btn').onclick = () => { [...files].forEach(removeFile); };

    function filesChanged() {
      const total = files.reduce((n, f) => n + f.file.size, 0);
      const count = `${files.length} file${files.length === 1 ? '' : 's'}`;
      $('selection').hidden = !files.length;
      $('selection-summary').textContent = `${count} · ${U.formatBytes(total)}`;
      $('stat-files').textContent = files.length;
      $('stat-size').textContent = U.formatBytes(total);
      $('share-btn').textContent = session ? 'Show link' : 'Share Files';
      peers.forEach((p) => p.sender.sendManifest());
    }

    function setStatus(state, message) {
      const badge = $('session-status');
      badge.className = `badge ${state}`;
      badge.textContent = message;
      if (state === 'ready') $('share-ready').hidden = false;
    }

    function startSession() {
      $('session').hidden = false;
      if (!session) {
        const id = `sa-${U.randomId(20)}`;
        const key = U.randomId(32);
        const url = `${location.href.split('#')[0]}#s=${id}.${key}`;
        $('share-link').value = url;
        qr.render($('qr'), url);
        session = { key };
        session.host = rtc.host(id, { onStatus: setStatus, onChannel: addPeer });
        keepAwake(true);
        filesChanged();
      }
      $('session').scrollIntoView({ block: 'start' });
    }

    function addPeer(channel) {
      const peer = { channel, ui: null, meter: new U.RateMeter(), counted: 0 };
      const title = el('div', { className: 'name' });
      const meta = el('div', { className: 'meta', textContent: 'Connected' });
      const actions = el('div', { className: 'actions' });
      const fill = el('i');
      const bar = el('div', { className: 'bar', hidden: true }, fill);
      const row = el('li', { className: 'file' }, el('div', { className: 'ext', textContent: 'RX' }),
        el('div', {}, title, meta), actions, bar);
      peer.ui = { row, meta, actions, bar, fill };

      const fileName = (job) => job.file.name;
      const count = (job) => {
        sentFinished += Math.max(0, job.acked - peer.counted);
        peer.counted = job.acked;
      };
      const draw = (job) => {
        const busy = job.state === 'sending' || job.state === 'paused';
        row.classList.toggle('done', job.state === 'done');
        setBar(peer.ui, job.file.size ? job.acked / job.file.size : 1);
        if (job.state === 'done') meta.textContent = `Sent and verified: ${fileName(job)}`;
        else if (job.state === 'cancelled') meta.textContent = `Cancelled: ${fileName(job)}`;
        else if (job.state === 'failed') meta.textContent = `Failed: ${fileName(job)}`;
        else if (job.state === 'paused') meta.textContent = `Paused by receiver: ${fileName(job)}`;
        else if (job.held) meta.textContent = `Paused by you: ${fileName(job)}`;
        else meta.textContent = `${fileName(job)} · ${progressText(job.acked, job.file.size, peer.meter)}`;
        // Rebuild only when the buttons change, otherwise a click can land on a removed node.
        const signature = busy ? `${job.req}:${job.held}` : '';
        if (actions.dataset.signature === signature) return;
        actions.dataset.signature = signature;
        actions.replaceChildren();
        if (busy) {
          actions.append(
            button(job.held ? 'Resume' : 'Pause', () => peer.sender.hold(!job.held)),
            button('Cancel', () => peer.sender.cancel()));
        }
      };

      peer.sender = T.serve(channel, {
        key: session.key,
        files: () => files,
        hooks: {
          onAuth() {
            peers.add(peer);
            title.textContent = `Receiver ${++peerCount}`;
            $('peers').append(row);
            $('stat-peers').textContent = peers.size;
            channel.route().then((route) => { if (route) title.textContent += ` · ${route}`; });
          },
          onProgress(job) { count(job); peer.meter.add(job.acked); draw(job); },
          onState(job) {
            if (job.state === 'sending' && peer.req !== job.req) { peer.req = job.req; peer.counted = job.offset; peer.meter.reset(); }
            draw(job);
          },
          onDone(job) { count(job); draw(job); },
        },
      });
      channel.onClose(() => {
        if (!peers.delete(peer)) return;
        $('stat-peers').textContent = peers.size;
        meta.textContent = 'Disconnected';
        actions.replaceChildren();
        actions.dataset.signature = '';
        bar.hidden = true;
      });
    }

    let lastSent = 0;
    setInterval(() => {
      if (!session) return;
      totalMeter.add(sentFinished);
      const speed = sentFinished === lastSent ? 0 : totalMeter.rate();
      lastSent = sentFinished;
      $('stat-sent').textContent = U.formatBytes(sentFinished);
      $('stat-speed').textContent = `${U.formatBytes(speed)}/s`;
    }, 500);

    $('copy-btn').onclick = async () => toast(await U.copyText($('share-link').value) ? 'Link copied' : 'Select the link and copy it');
    $('qr-btn').onclick = () => qr.download($('qr'));
    if (navigator.share) {
      $('webshare-btn').hidden = false;
      $('webshare-btn').onclick = () => navigator.share({ title: 'Files for you', url: $('share-link').value }).catch(() => {});
    }
    $('stop-btn').onclick = () => {
      session.host.stop();
      session = null;
      keepAwake(false);
      peers.clear();
      $('peers').replaceChildren();
      $('stat-peers').textContent = '0';
      $('stat-speed').textContent = '0 B/s';
      $('session').hidden = true;
      $('share-ready').hidden = true;
      filesChanged();
      toast('Sharing stopped. The old link no longer works.');
    };

    window.addEventListener('beforeunload', (e) => { if (session) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !session) return;
      session.host.wake();
      keepAwake(true);
    });
  }

  /* ============================================================== receiver */
  function startReceiver() {
    $('send-view').hidden = true;
    $('info').hidden = true;
    $('nav-links').hidden = true;
    $('menu-btn').hidden = true;
    $('receive-view').hidden = false;

    const rows = new Map(); // file id -> {ui, meter}
    let channel = null;
    let attempts = 0;
    let connectedOnce = false;
    let dead = false;
    let connecting = false;

    function status(state, label, message) {
      const badge = $('conn-status');
      badge.className = `badge ${state}`;
      badge.textContent = label;
      $('conn-message').textContent = message;
    }

    if (!link) {
      status('error', 'Invalid link', 'This link is incomplete. Ask the sender to copy the whole link again.');
      $('sender-info').textContent = 'Cannot connect';
      return;
    }
    const [, sessionId, key] = link;

    const receiver = new T.Receiver(key, {
      onManifest(list) {
        attempts = 0;
        connectedOnce = true;
        const total = list.reduce((n, f) => n + f.size, 0);
        $('sender-info').textContent = `Session ${sessionId.slice(3, 9).toUpperCase()} · ${list.length} file${list.length === 1 ? '' : 's'} · ${U.formatBytes(total)}`;
        const ids = new Set(list.map((f) => f.id));
        rows.forEach((r, id) => { if (!ids.has(id)) { r.ui.row.remove(); rows.delete(id); } });
        for (const file of list) {
          if (rows.has(file.id)) continue;
          const entry = { ui: fileRow(file.name, file.size, file.type), meter: new U.RateMeter(), file };
          rows.set(file.id, entry);
          $('remote-files').append(entry.ui.row);
          draw(entry, receiver.items.get(file.id));
        }
        $('download-all').hidden = list.length < 2;
        keepAwake(true);
        channel?.route().then((route) => status('ready', 'Connected', list.length ? route : 'The sender has not added any files.'));
      },
      onItem(item) {
        const entry = rows.get(item.id);
        if (entry) draw(entry, item);
      },
      onDenied() {
        dead = true;
        status('error', 'Refused', 'The link does not match this session. Ask the sender for a new link.');
      },
    });

    function draw({ ui, meter, file }, item) {
      const state = item?.state;
      const act = (label, fn, cls) => button(label, fn, cls);
      ui.row.classList.toggle('done', state === 'done');
      ui.meta.className = `meta ${state === 'done' ? 'ok' : state === 'failed' ? 'bad' : ''}`;
      ui.bar.classList.toggle('busy', state === 'starting' || state === 'verifying');
      if (item) { setBar(ui, state === 'done' ? 1 : item.written / (file.size || 1)); }

      if (state === 'receiving') { meter.add(item.written); ui.meta.textContent = item.held ? 'Paused by sender' : progressText(item.written, file.size, meter); }
      else if (state === 'queued') ui.meta.textContent = 'Queued';
      else if (state === 'starting') ui.meta.textContent = 'Preparing…';
      else if (state === 'verifying') ui.meta.textContent = 'Verifying…';
      else if (state === 'paused') ui.meta.textContent = `Paused at ${U.formatBytes(item.written)}`;
      else if (state === 'done') { ui.meta.textContent = `✓ Verified and saved · SHA-256 ${item.sha256}`; ui.bar.hidden = false; }
      else if (state === 'failed' || state === 'cancelled') { ui.meta.textContent = item.error || 'Cancelled'; ui.bar.hidden = true; }
      else ui.meta.textContent = '';

      // Only rebuild buttons on a state change, so they stay clickable during progress.
      if (ui.state === (state || 'idle')) return;
      ui.state = state || 'idle';
      const id = file.id;
      if (state === 'receiving' || state === 'starting') ui.actions.replaceChildren(act('Pause', () => receiver.pause(id)), act('Cancel', () => receiver.cancel(id)));
      else if (state === 'paused') ui.actions.replaceChildren(act('Resume', () => { meter.reset(); receiver.resume(id); }, 'primary'), act('Cancel', () => receiver.cancel(id)));
      else if (state === 'queued') ui.actions.replaceChildren(act('Cancel', () => receiver.cancel(id)));
      else if (state === 'verifying') ui.actions.replaceChildren();
      else ui.actions.replaceChildren(act(state === 'done' ? 'Download again' : state ? 'Retry' : 'Download', () => request(file), state === 'done' ? 'ghost' : 'primary'));
    }

    /* Chooses where the bytes go. Pickers must open straight from the click. */
    async function chooseSink(file) {
      if (file.size >= config.pickerThreshold && window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({ suggestedName: U.safeName(file.name) });
          return () => T.writableSink('disk', handle);
        } catch (err) {
          if (err.name === 'AbortError') return null;
          console.warn('Save dialog unavailable', err);
        }
      }
      return bufferedSink;
    }

    async function bufferedSink(meta) {
      if (meta.size >= config.storageThreshold && T.opfsSupported()) {
        const { quota = 0, usage = 0 } = (await navigator.storage.estimate?.()) || {};
        // Room for the working copy and the copy the browser makes when saving.
        if (!quota || quota - usage > meta.size * 1.1) {
          try { return await T.opfsSink(meta.name); } catch (err) { console.warn('Browser storage unavailable', err); }
        }
        toast('Little browser storage available. Holding the file in memory instead.');
      }
      return T.memorySink(meta.name);
    }

    async function request(file) {
      const sink = await chooseSink(file);
      if (!sink) return;
      rows.get(file.id)?.meter.reset();
      receiver.download(file.id, sink);
    }

    $('download-all').onclick = async () => {
      const wanted = receiver.files.filter((f) => !['done', 'queued', 'starting', 'receiving', 'verifying', 'paused'].includes(receiver.items.get(f.id)?.state));
      if (!wanted.length) { toast('Everything is already downloaded or in progress.'); return; }
      let folder = null;
      if (window.showDirectoryPicker && wanted.reduce((n, f) => n + f.size, 0) >= config.pickerThreshold) {
        try { folder = await window.showDirectoryPicker({ mode: 'readwrite' }); }
        catch (err) { if (err.name === 'AbortError') return; console.warn(err); }
      }
      wanted.forEach((f) => receiver.download(f.id, folder ? (meta) => T.directorySink(folder, meta.name) : bufferedSink));
      if (!folder && wanted.length > 1) toast('Your browser may ask to allow multiple downloads.');
    };

    const REASONS = {
      offline: 'The sender is not online. Their page may be closed or in the background, or the session was stopped.',
      signaling: 'Cannot reach the signaling server. Check your internet connection.',
      blocked: 'The sender was found, but a connection between the two networks could not be made. This usually needs a TURN relay. Try putting both devices on the same Wi-Fi.',
    };

    async function connect() {
      if (dead || connecting) return;
      connecting = true;
      $('retry-btn').hidden = true;
      status(connectedOnce ? 'reconnecting' : 'connecting', connectedOnce ? 'Reconnecting' : 'Connecting', 'Looking for the sender…');
      try {
        channel = await rtc.join(sessionId);
        channel.onClose(() => {
          if (dead) return;
          status('reconnecting', 'Connection lost', 'Trying to reconnect. Partial downloads are kept while this page is open.');
          schedule('offline');
        });
        connecting = false;
        await receiver.attach(channel);
      } catch (err) {
        connecting = false;
        schedule(err.message);
      }
    }

    function schedule(reason) {
      const limit = connectedOnce ? 8 : 2;
      if (++attempts <= limit) {
        setTimeout(connect, Math.min(1500 * attempts, 8000));
        return;
      }
      if (!connectedOnce) $('sender-info').textContent = 'Cannot connect';
      status('error', 'Disconnected', REASONS[reason] || REASONS.offline);
      $('retry-btn').hidden = false;
    }

    $('retry-btn').onclick = () => { attempts = 0; connect(); };
    window.addEventListener('beforeunload', (e) => { if (receiver.current) { e.preventDefault(); e.returnValue = ''; } });
    connect();
  }
})();
