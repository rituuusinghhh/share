# ShareAnything

Website Developed & Maintained by [Rituraj Singh](https://rituuusinghhh.github.io/aboutme/)

Browser-to-browser file sharing over WebRTC. Plain HTML, CSS and JavaScript, no build step, no backend of your own.

## Publish on GitHub Pages (automatic deployment)

`.github/workflows/deploy.yml` checks and publishes the site every time you push to `main`.

**One-time setup**

1. Create a **public** repository on GitHub.
2. Upload everything inside the `shareanything` folder, so that `index.html` is at the top level.
3. Open **Settings > Pages** and set **Source** to **GitHub Actions**.
4. Make sure the file `.github/workflows/deploy.yml` is in the repository. Drag and drop can skip hidden folders: if it is missing, choose **Add file > Create new file**, type `.github/workflows/deploy.yml` as the name, paste the contents, and commit.
5. Open the **Actions** tab and wait for the green tick. If nothing ran, choose **Deploy to GitHub Pages > Run workflow**.

Your address looks like `https://YOUR-NAME.github.io/shareanything/`.

**After that:** edit or upload a file, commit to `main`, and the site updates by itself, usually within a few minutes. A red cross means the check failed and the previous version stays online; open the run to see why.

The workflow publishes top-level `.html`, `.css`, `.js`, `.svg`, `.png`, `.xml` and `.txt` files, `vendor/`, `fonts/`, and any folder containing an `index.html`.

**Command line**

```bash
cd shareanything
git init -b main
git add .
git commit -m "ShareAnything"
git remote add origin https://github.com/YOUR-NAME/shareanything.git
git push -u origin main
```

To try it on your computer first: `python3 -m http.server 8000`, then open `http://localhost:8000`. Opening `index.html` directly from disk, or over plain `http://` on a LAN address, will not work properly: the browser needs HTTPS or localhost.

## Project structure

```
index.html          page
style.css           design and animations
effects.js          particles, headline and scroll reveal
script.js           sender and receiver interface
webrtc.js           signaling and peer connections
file-transfer.js    protocol, chunking, backpressure, SHA-256, saving
qr-generator.js     QR code drawing
utils.js            helpers
config.js           signaling, STUN/TURN, size thresholds
vendor/             PeerJS 1.5.5, qrcode-generator 2.0.4, hash-wasm SHA-256 4.13.0
fonts/              Space Grotesk (self-hosted)
tests/e2e.js        automated tests
.github/workflows/deploy.yml   automatic deployment
share-files-online/ and six other guide folders
sitemap.xml, robots.txt, 404.html, favicon and share images
SEO-REPORT.md       audit, indexing steps, open issues
LICENSE, THIRD_PARTY_LICENSES.md, .nojekyll
```

## Features

- Multiple files of any type, drag and drop, remove and Clear All, files can be added while sharing
- **Get Files from Link**: the receiver can paste the link into the page instead of opening it
- Session link, QR code (copy, download, system share where supported)
- Several receivers at once; individual download and Download All
- 64 KiB chunks with backpressure on both the network and the receiver's disk
- Progress, speed, time remaining; pause, resume, cancel; automatic reconnect and resume
- SHA-256 check of every file before it is saved
- A secret in the link, checked against the connection's encryption fingerprints, so the session ID alone gives no access

## Honest limits

**This is direct sharing, not cloud storage.** The sender's page must stay open and online. When it closes, the link is dead. Keeping files available afterwards would need paid or quota-limited storage and a backend, which this project deliberately does not have.

- **Not every network can connect.** STUN helps two browsers find a direct route. Strict NATs and firewalls (common on mobile data, offices, schools) need a TURN relay. None is included: PeerJS [ended its free TURN service](https://github.com/orgs/peers/discussions/1172). You can add your own in `config.js`; its credentials will be public.
- **File size:** no limit in the code. Receivers are limited by free disk space, browser storage quota and memory. From 200 MB, Chrome and Edge on computers ask where to save and write straight to disk. Elsewhere files of 50 MB or more go to temporary browser storage and are then copied to Downloads (needs about twice the space during the save). Where that is unavailable, the file is held in memory, and very large files can crash the tab. Temporary copies are cleared on a visit at least a day later.
- **Resume** works only while both pages stay open. Reloading starts again.
- **Phones** can suspend background pages. Keep the page in front.
- **iOS Photos picker** may convert or compress media before the page receives it. Pick from the Files app to send originals.
- **Folders** are not supported; zip them.
- **Names:** characters that are illegal in file names are replaced with `_`. The browser may add ` (1)` to avoid overwriting.
- Downloads are not virus-scanned. Anyone with the link can download.

## External services

| Service | Used for | It can see | Cost / guarantee |
|---|---|---|---|
| PeerJS cloud (`0.peerjs.com`) | Introducing the two browsers | IP addresses, session ID, connection details (SDP), timing | Free, shared, no uptime guarantee |
| Google and Cloudflare STUN | Finding public addresses | IP address, timing | Free, no guarantee |
| GitHub Pages | Hosting these static files | Page requests | Free; [soft limit 100 GB/month, not for commercial SaaS](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) |

File names and contents travel only over the encrypted DataChannel. The people connected to each other can learn each other's IP address. Encryption protects transfers from the network in between; you still have to trust the code served by whoever hosts the page. To replace the signaling server, run [PeerServer](https://github.com/peers/peerjs-server) and set `signaling` in `config.js`.

## Test report

Environment: Linux, headless Chromium, two separate browser processes on one machine, a **local** PeerServer, no STUN/TURN. Test-only changes: signaling address, a widened `connect-src` for it, artificial slow reading for the pause tests, deliberate data corruption, and simulated save dialogs.

| Test | Expected result | Actual result | Result | Remaining issue |
|---|---|---|---|---|
| Homepage rendering | Headline and all sections render, no console or CSP errors | Headline and all sections render, no console or CSP errors | PASS | None seen |
| Responsive layout | No horizontal scrolling at 320-1920 px | No horizontal scrolling at 320-1920 px | PASS | None seen |
| File picker, multiple selection, link generation | 15 files selected and a session link created | 15 files; link (local link) | PASS | None seen |
| File metadata | Name, extension, size and count shown | Name, extension, size and count shown | PASS | None seen |
| QR generation | Downloaded QR image decodes to the exact share link | Downloaded QR image decodes to the exact share link | PASS | None seen |
| Copy Link button | Clipboard holds the exact share link | Clipboard holds the exact share link | PASS | None seen |
| Signaling, peer connection, DataChannel | Receiver in a second browser lists all files | 15 files listed; Direct (same network) | PASS | None seen |
| Individual download | Identical bytes and original filename | Identical bytes and original filename | PASS | None seen |
| Download All across file types and sizes (0 B to 5 MB) | Every file byte-identical with its name | 15/15 byte-identical (including the earlier one) | PASS | None seen |
| SHA-256 verification shown | Displayed checksum equals the original file checksum | Displayed checksum equals the original file checksum | PASS | None seen |
| Chunk-based transfer | No DataChannel message above 64 KiB | largest binary message 65536 bytes | PASS | None seen |
| Files added after the link is created | New file appears on the receiver and downloads | New file appears on the receiver and downloads | PASS | None seen |
| Corrupted data rejected | Checksum mismatch, nothing saved; retry succeeds | Checksum mismatch, nothing saved; retry succeeds | PASS | None seen |
| Large file (300 MB, browser disk storage path) | Byte-identical | identical, 45.1s on loopback | PASS | None seen |
| Progress, speed, ETA, pause and resume | Progress stops while paused, then completes intact | "6% · 2.1 MB of 30.0 MB · 3.1 MB/s · 9s left"; Paused at 4.0 MB; completed identical | PASS | None seen |
| Sender-side pause and cancel | Receiver sees both | Receiver sees both | PASS | None seen |
| Receiver cancel, then retry | Cancel stops; retry delivers identical file | Cancel stops; retry delivers identical file | PASS | None seen |
| Connection interruption and resume | Reconnects, continues from last byte, file identical | connection dropped mid-file; resumed; SHA-256 identical | PASS | None seen |
| Wrong link secret rejected | No file list without the correct secret | No file list without the correct secret | PASS | None seen |
| Error handling: incomplete link | Clear message | Clear message | PASS | None seen |
| Stop sharing | Receiver is told the sender is offline; no permanent link | Receiver is told the sender is offline; no permanent link | PASS | None seen |
| Drag and drop, remove, Clear All, hostile filename | Files added, markup inert, removal works | Files added, markup inert, removal works | PASS | None seen |
| Phone emulation (Pixel 7) as sender and receiver | Transfer works, no overflow | Transfer works, no overflow | PASS | None seen |
| Save-to-folder and save-dialog code paths | Written files identical; no overwrite (dialogs simulated) | Written files identical; no overwrite (dialogs simulated) | PASS | None seen |
| Reduced motion | No particles or word animation; content visible | No particles or word animation; content visible | PASS | None seen |

Run again: `npm i --no-save playwright peer jsqr pngjs && npx playwright install chromium && node tests/e2e.js`

### NOT TESTED

- The public PeerJS signaling server and the STUN servers (blocked in the build environment)
- Transfer between two physical devices, or across two different networks
- TURN relay
- Firefox, Safari, Edge, real Android phones and iPhones, tablets, Windows, macOS (phone results above are Chromium emulation)
- A real GitHub Pages deployment, including a run of the deploy workflow on GitHub
- The native save-file and folder dialogs (simulated), the system share sheet, screen wake lock
- QR scanning with a phone camera (the image was decoded in software)
- Files larger than 300 MB, and the in-memory fallback for large files

## Manual test after publishing

1. Open the site on a computer, share a small file, and wait for **Ready**.
2. Scan the QR code with a phone on the **same Wi-Fi**. Download and open the file; look for **Verified and saved**.
3. Repeat with the phone on **mobile data**. A failure here usually means that network needs TURN.
4. Swap roles (phone sends), and try a video and a file over 200 MB.
5. Mid-transfer, try Pause, Resume, then switch the phone's Wi-Fi off and on.
6. Close the sender page and confirm the link no longer works.
7. Repeat on Safari and Firefox.
