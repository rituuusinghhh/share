/* Visual effects only. The app works without this file. */
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Hero headline: reveal word by word.
  const headline = document.getElementById('headline');
  if (headline && !reduced) {
    const words = headline.textContent.split(' ');
    headline.textContent = '';
    words.forEach((word, i) => {
      const span = document.createElement('span');
      span.className = 'word';
      span.textContent = word;
      span.style.animationDelay = `${i * 0.12}s`;
      headline.append(span, ' ');
    });
  }

  // Scroll reveal with a stagger between neighbours.
  if ('IntersectionObserver' in window && !reduced) {
    document.documentElement.classList.add('js');
    const io = new IntersectionObserver((entries) => {
      let i = 0;
      entries.filter((e) => e.isIntersecting).forEach((e) => {
        e.target.style.transitionDelay = `${i++ * 90}ms`;
        e.target.classList.add('in');
        io.unobserve(e.target);
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
  }

  // Floating particles: fewer on small screens, about 30 fps, paused when hidden.
  const canvas = document.getElementById('particles');
  if (!canvas || reduced) return;
  const ctx = canvas.getContext('2d');
  let dots = [];
  let width = 0;
  let height = 0;
  let last = 0;

  function resize() {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
    const count = width < 700 ? 24 : 60;
    dots = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.6 + 0.4,
      vx: (Math.random() - 0.5) * 0.3,
      vy: -Math.random() * 0.4 - 0.05,
    }));
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || now - last < 33) return;
    last = now;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(150, 175, 255, 0.55)';
    for (const d of dots) {
      d.x = (d.x + d.vx + width) % width;
      d.y = (d.y + d.vy + height) % height;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, 6.2832);
      ctx.fill();
    }
  }

  window.addEventListener('resize', resize, { passive: true });
  resize();
  requestAnimationFrame(frame);
})();
