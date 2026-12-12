/* Draws a QR code for the real share URL onto a canvas (library: vendor/qrcode.js). */
window.SA = window.SA || {};

SA.qr = (() => {
  function render(canvas, text) {
    const qr = window.qrcode(0, 'M'); // 0 = choose the smallest version that fits
    qr.addData(text);
    qr.make();
    const modules = qr.getModuleCount();
    const quiet = 4;
    const scale = 10;
    const size = (modules + quiet * 2) * scale;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#05061a';
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
  }

  function download(canvas, filename = 'share-qr.png') {
    canvas.toBlob((blob) => blob && SA.utils.saveBlob(blob, filename), 'image/png');
  }

  return { render, download };
})();
