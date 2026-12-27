/* ClipDeck site — small. */
(function () {
  'use strict';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* nav state */
  const nav = document.getElementById('nav');
  const onScroll = () => nav && nav.classList.toggle('stuck', window.scrollY > 24);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* scroll reveal */
  const items = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !reduce) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    items.forEach((el) => io.observe(el));
  } else {
    items.forEach((el) => el.classList.add('in'));
  }

  /* counters */
  const nums = document.querySelectorAll('[data-count]');
  const countUp = (el) => {
    const target = parseFloat(el.dataset.count);
    const dec = parseInt(el.dataset.decimals || '0', 10);
    if (target === 0) { el.textContent = '0'; return; }
    if (reduce) { el.textContent = target.toFixed(dec); return; }
    const start = performance.now();
    const dur = 1400;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = (target * eased).toFixed(dec);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  if ('IntersectionObserver' in window) {
    const nio = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { countUp(e.target); nio.unobserve(e.target); }
      });
    }, { threshold: 0.6 });
    nums.forEach((el) => nio.observe(el));
  } else {
    nums.forEach((el) => { el.textContent = el.dataset.count; });
  }

  /* deck tilt + scroll drift */
  const scene = document.getElementById('scene');
  const deck = document.getElementById('deck');
  if (scene && deck && !reduce) {
    let tx = 0, ty = 0, cx = 0, cy = 0;
    scene.addEventListener('pointermove', (ev) => {
      const r = scene.getBoundingClientRect();
      tx = ((ev.clientX - r.left) / r.width - 0.5) * -10;
      ty = ((ev.clientY - r.top) / r.height - 0.5) * 8;
    });
    scene.addEventListener('pointerleave', () => { tx = 0; ty = 0; });
    const loop = () => {
      cx += (tx - cx) * 0.08;
      cy += (ty - cy) * 0.08;
      deck.style.setProperty('--ry', cx.toFixed(2) + 'deg');
      deck.style.setProperty('--rx', cy.toFixed(2) + 'deg');
      requestAnimationFrame(loop);
    };
    loop();
  }

  /* button glow follows pointer */
  document.querySelectorAll('.btn').forEach((btn) => {
    btn.addEventListener('pointermove', (ev) => {
      const r = btn.getBoundingClientRect();
      btn.style.setProperty('--mx', (ev.clientX - r.left) + 'px');
      btn.style.setProperty('--my', (ev.clientY - r.top) + 'px');
    });
  });

  /* FAQ: one open at a time */
  const faqs = document.querySelectorAll('.faq-item');
  faqs.forEach((d) => {
    d.addEventListener('toggle', () => {
      if (d.open) faqs.forEach((o) => { if (o !== d) o.open = false; });
    });
  });

  /* download click feedback */
  const dlBtn = document.getElementById('dlBtn');
  if (dlBtn) {
    dlBtn.addEventListener('click', () => {
      const old = dlBtn.innerHTML;
      dlBtn.innerHTML = '<span>Starting download…</span>';
      setTimeout(() => { dlBtn.innerHTML = old; }, 2600);
    });
  }

  /* smooth anchors that stay in this page */
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (ev) => {
      const id = a.getAttribute('href');
      if (id.length < 2) { ev.preventDefault(); window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }); return; }
      const el = document.querySelector(id);
      if (!el) return;
      ev.preventDefault();
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  });
})();
