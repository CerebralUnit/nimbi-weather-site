/* Water chapter scroll prototype.
 * Native scroll drives everything: a requestAnimationFrame loop reads the section's position
 * and maps it to progress 0..1. No snapping, no wheel listeners; the only touch listeners are
 * passive ones that watch fingers for wiping the glass. The loop runs only while the chapter is
 * on screen. */
(() => {
  'use strict';

  const section = document.querySelector('.water');
  const template = section.querySelector('.stage');
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const canVibrate = typeof navigator.vibrate === 'function';
  const RUMBLE = [60, 40, 120, 50, 30];
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  let unlocked = false; // set by the visitor's first tap (browsers require a user gesture to vibrate)

  // ---- small helpers -----------------------------------------------------------------------
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const seg = (p, a, b) => clamp((p - a) / (b - a));
  const ease = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const ramp = (stops) => stops.map(([p, c]) => [p, hex(c)]);
  function sample(stops, p) {
    if (p <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (p <= stops[i][0]) {
        const [p0, c0] = stops[i - 1], [p1, c1] = stops[i];
        const t = (p - p0) / (p1 - p0);
        return c0.map((v, k) => v + (c1[k] - v) * t);
      }
    }
    return stops[stops.length - 1][1];
  }
  const rgb = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

  // ---- art direction ------------------------------------------------------------------------
  // Stage 1 (0..1/3) cloudy, stage 2 (1/3..2/3) rain, stage 3 (2/3..1) storm.
  const SKY = ramp([[0.02, '#2E6FAE'], [0.30, '#52718C'], [0.60, '#445F7A'], [0.74, '#0F1F3B'], [1, '#0A1730']]);
  const CLOUD = ramp([[0, '#F6EEDB'], [0.30, '#DCE0E2'], [0.60, '#93A1B1'], [0.74, '#2E3A5E'], [1, '#283253']]);
  const SHADE = ramp([[0, '#C8D3DE'], [0.30, '#A9B7C5'], [0.60, '#6C7D91'], [0.74, '#1B2440'], [1, '#18203A']]);
  // x, y: resting position as a fraction of the stage. w: width factor. from: side it drifts in from.
  // a..b: progress over which it arrives. sp: idle drift speed.
  const CLOUDS = [
    { x: 0.02, y: 0.05, w: 0.40, from: -1, a: 0.00, b: 0.24, sp: 0.9 },
    { x: 0.60, y: 0.13, w: 0.34, from: 1, a: 0.03, b: 0.28, sp: 1.3 },
    { x: 0.30, y: 0.25, w: 0.26, from: -1, a: 0.09, b: 0.32, sp: 0.7 },
    { x: 0.66, y: -0.02, w: 0.48, from: 1, a: 0.36, b: 0.64, sp: 1.0 },
    { x: -0.12, y: -0.03, w: 0.52, from: -1, a: 0.44, b: 0.72, sp: 1.1 },
  ];
  const CITY_RISE = [0.10, 0.16, 0.24]; // far, mid, near: how far below each layer starts (x stage height)
  const CITY_DRIFT = [0.010, 0.022, 0.040]; // extra parallax through the storm

  function rainDensity(p) {
    if (p < 0.30) return 0;
    const fadeIn = seg(p, 0.30, 0.345);
    if (p < 0.66) return fadeIn * (0.06 + 0.74 * Math.pow(seg(p, 0.34, 0.66), 1.5));
    return 0.8 + 0.2 * seg(p, 0.66, 0.8);
  }
  const stageOf = (p) => (p < 1 / 3 ? 0 : p < 2 / 3 ? 1 : 2);

  // ---- one chapter view (the pinned stage, or one static panel) -----------------------------
  class Chapter {
    constructor(stage, opts = {}) {
      this.stage = stage;
      this.skyEl = opts.skyEl || stage;
      this.isStatic = !!opts.isStatic;
      this.s = -1;
      this.last = 0;
      this.colors = { sky: '', cloud: '', shade: '' };
      this.clouds = [...stage.querySelectorAll('.cloud')];
      this.city = stage.querySelector('.city');
      this.cityLayers = [...this.city.querySelectorAll('img')];
      this.canvas = stage.querySelector('.rain');
      this.ctx = this.canvas.getContext('2d');
      this.flashEl = stage.querySelector('.flash');
      this.lines = [...stage.querySelectorAll('.lines h2')];
      this.dots = [...stage.querySelectorAll('.dots span')];
      this.screens = [...stage.querySelectorAll('.screen img')];
      this.hint = stage.querySelector('.hint');
      this.drops = [];
      this.cleared = true;
      this.flash = null;
      this.nextFlashAt = Infinity;
      this.resize();
    }

    resize() {
      const W = this.stage.clientWidth, H = this.stage.clientHeight;
      if (W === this.W && H === this.H) return;
      this.W = W; this.H = H;
      // devicePixelRatio capped at 2, and the backing store capped near 2.4 MP for big screens.
      const scale = Math.min(DPR, Math.sqrt(2.4e6 / Math.max(1, W * H)));
      this.canvas.width = Math.round(W * scale);
      this.canvas.height = Math.round(H * scale);
      this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
      this.cleared = true;
      const base = clamp(W, 360, 1200) * (W < 700 ? 1.3 : 1);
      this.cloudW = CLOUDS.map((c) => Math.round(c.w * base));
      this.clouds.forEach((el, i) => { el.style.width = this.cloudW[i] + 'px'; });
      // Rain pool sized to the area, capped.
      const max = Math.min(900, Math.round((W * H) / 1000));
      this.drops = [];
      for (let i = 0; i < max; i++) this.drops.push(this.newDrop(true));
    }

    newDrop(anywhere) {
      const near = Math.random() < 0.4;
      const k = this.H / 800;
      return {
        near,
        x: rand(-this.H * 0.5, this.W),
        y: anywhere ? rand(-40, this.H) : rand(-this.H * 0.25, -20),
        len: (near ? rand(20, 32) : rand(11, 19)) * k,
        v: (near ? rand(1150, 1450) : rand(700, 900)) * k,
      };
    }

    setStage(s, now) {
      if (s === this.s) return;
      const prev = this.s;
      this.s = s;
      const mark = (els) => els.forEach((el, i) => el.classList.toggle('on', i === s));
      mark(this.dots);
      mark(this.screens);
      this.lines.forEach((el, i) => {
        el.classList.toggle('on', i === s);
        el.setAttribute('aria-hidden', i === s ? 'false' : 'true');
      });
      this.stage.dataset.stage = String(s);
      this.updateHint();
      if (this.isStatic) return;
      if (s === 2) {
        this.nextFlashAt = now + (prev === 2 ? rand(1400, 4200) : 450);
      } else {
        this.nextFlashAt = Infinity;
        this.flash = null;
        this.flashEl.style.opacity = '0';
      }
    }

    updateHint() {
      const show = !this.isStatic && this.s === 2 && canVibrate && !unlocked;
      this.hint.classList.toggle('show', show);
    }

    fire(now) {
      this.flash = { t0: now, bolt: this.makeBolt() };
      this.nextFlashAt = now + rand(1400, 4200);
      if (unlocked && canVibrate) navigator.vibrate(RUMBLE);
    }

    makeBolt() {
      const { W, H } = this;
      const paths = [];
      let x = W * rand(0.12, 0.88), y = -10;
      const end = H * rand(0.42, 0.68);
      const main = [[x, y]];
      while (y < end) {
        y += H * rand(0.03, 0.065);
        x += W * rand(-0.045, 0.045);
        main.push([x, y]);
      }
      paths.push(main);
      const from = main[Math.floor(main.length * rand(0.25, 0.55))];
      if (from) {
        let [bx, by] = from;
        const dir = Math.random() < 0.5 ? -1 : 1;
        const branch = [[bx, by]];
        for (let i = 0; i < 4; i++) {
          by += H * rand(0.025, 0.05);
          bx += dir * W * rand(0.02, 0.05);
          branch.push([bx, by]);
        }
        paths.push(branch);
      }
      return paths;
    }

    // Flash brightness over time since the strike: bright, dip, re-strike, fade.
    flashLevel(dt) {
      if (dt < 70) return 1;
      if (dt < 120) return 0.25;
      if (dt < 190) return 0.85;
      if (dt < 650) return 0.85 * Math.exp(-(dt - 190) / 140);
      return 0;
    }

    render(p, now) {
      const { W, H } = this;
      const t = this.isStatic ? 0 : now;
      const dt = this.isStatic ? 0 : clamp((now - (this.last || now)) / 1000, 0, 0.05);
      this.last = now;

      this.setStage(stageOf(p), now);

      // Sky and cloud colors: write only on change.
      const sky = rgb(sample(SKY, p));
      if (sky !== this.colors.sky) { this.colors.sky = sky; this.skyEl.style.backgroundColor = sky; }
      const cloud = rgb(sample(CLOUD, p)), shade = rgb(sample(SHADE, p));
      if (cloud !== this.colors.cloud) { this.colors.cloud = cloud; this.stage.style.setProperty('--cloud', cloud); }
      if (shade !== this.colors.shade) { this.colors.shade = shade; this.stage.style.setProperty('--shade', shade); }

      // Clouds drift in from the sides, then idle.
      for (let i = 0; i < CLOUDS.length; i++) {
        const c = CLOUDS[i], w = this.cloudW[i];
        const restX = c.x * W, startX = c.from < 0 ? -w - 60 : W + 60;
        const k = ease(seg(p, c.a, c.b));
        const idle = Math.sin(t * 0.00012 * c.sp + i * 1.7) * W * 0.018;
        const x = lerp(startX, restX, k) + idle * k;
        const y = c.y * H * (W < 700 ? 0.9 : 1);
        this.clouds[i].style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      }

      // Skyline: fades and rises in with the rain, parallax by depth.
      const cityK = ease(seg(p, 0.30, 0.42));
      const rise = ease(seg(p, 0.30, 0.56));
      const drift = seg(p, 0.66, 1);
      this.city.style.opacity = cityK.toFixed(3);
      if (cityK > 0) {
        for (let i = 0; i < 3; i++) {
          const y = (1 - rise) * CITY_RISE[i] * H - drift * CITY_DRIFT[i] * H;
          this.cityLayers[i].style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
        }
      }

      // Lightning (stage 3 only).
      let level = 0;
      if (!this.isStatic && this.s === 2) {
        if (now >= this.nextFlashAt) this.fire(now);
        if (this.flash) {
          level = this.flashLevel(now - this.flash.t0);
          if (level === 0) this.flash = null;
        }
        this.flashEl.style.opacity = (level * 0.5).toFixed(3);
      }

      this.drawRain(p, dt, level);
    }

    drawRain(p, dt, level) {
      const ctx = this.ctx, { W, H } = this;
      const density = rainDensity(p);
      const showBolt = this.flash || (this.isStatic && this.s === 2);
      if (density === 0 && !showBolt) {
        if (!this.cleared) { ctx.clearRect(0, 0, W, H); this.cleared = true; }
        return;
      }
      this.cleared = false;
      ctx.clearRect(0, 0, W, H);

      const slope = lerp(0.26, 0.42, seg(p, 0.5, 0.85)); // wind leans the rain as the storm builds
      const active = Math.round(this.drops.length * density);
      ctx.lineCap = 'round';
      for (let layer = 0; layer < 2; layer++) {
        const near = layer === 1;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const d = this.drops[i];
          if (d.near !== near) continue;
          if (dt) {
            d.y += d.v * dt;
            d.x += d.v * slope * dt;
            if (d.y - d.len > H || d.x - d.len * slope > W) {
              d.y = rand(-H * 0.15, -10);
              d.x = rand(-H * slope, W);
            }
          }
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x - d.len * slope, d.y - d.len);
        }
        ctx.strokeStyle = near ? 'rgba(222,232,244,0.55)' : 'rgba(200,214,232,0.30)';
        ctx.lineWidth = near ? 1.6 : 1;
        ctx.stroke();
      }

      if (showBolt) {
        const bolt = this.flash ? this.flash.bolt : (this.staticBolt ||= this.makeBolt());
        const a = this.flash ? clamp(level * 1.15) : 1;
        if (a > 0.02) {
          ctx.lineJoin = 'round';
          for (const [w, color] of [[9, `rgba(180,140,255,${(a * 0.35).toFixed(3)})`],
                                    [4, `rgba(200,170,255,${(a * 0.6).toFixed(3)})`],
                                    [1.8, `rgba(255,255,255,${a.toFixed(3)})`]]) {
            ctx.strokeStyle = color;
            bolt.forEach((path, j) => {
              ctx.lineWidth = j ? w * 0.65 : w;
              ctx.beginPath();
              path.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
              ctx.stroke();
            });
          }
        }
      }
    }
  }

  // ---- reduced motion: three stacked static panels ------------------------------------------
  if (reduceMQ.matches) {
    section.classList.add('static');
    const panels = [0.26, 0.56, 0.9].map((p) => {
      const panel = template.cloneNode(true);
      section.appendChild(panel);
      return [panel, p];
    });
    template.remove();
    const views = panels.map(([el, p]) => {
      const v = new Chapter(el, { isStatic: true });
      v.p = p;
      return v;
    });
    const paint = () => views.forEach((v) => { v.resize(); v.staticBolt = null; v.render(v.p, 0); });
    paint();
    new ResizeObserver(paint).observe(section);
    reduceMQ.addEventListener('change', () => location.reload());
    return;
  }
  reduceMQ.addEventListener('change', () => location.reload());

  // ---- pinned mode -------------------------------------------------------------------------
  const view = new Chapter(template, { skyEl: section });
  let travel = 1;
  const measure = () => {
    view.resize();
    travel = Math.max(1, section.offsetHeight - template.offsetHeight);
  };
  // Rain on the glass, over the whole stage; kept off the words band.
  const glass = new GlassDrops(template.querySelector('.glass'), 2);
  const copyEl = template.querySelector('.copy');
  const measureGlass = () => {
    const W = template.clientWidth, H = template.clientHeight;
    glass.resize(W, H);
    const s = template.getBoundingClientRect(), c = copyEl.getBoundingClientRect(), pad = 10;
    glass.setMask({ l: c.left - s.left - pad, t: c.top - s.top - pad, r: c.right - s.left + pad, b: c.bottom - s.top + pad },
      Math.max(44, Math.min(W, H) * 0.09));
  };
  measure();
  measureGlass();
  const ro = new ResizeObserver(() => { measure(); measureGlass(); });
  ro.observe(template);
  ro.observe(copyEl);

  // Frame timing, only with #perf in the URL: window.__waterPerf holds per-frame averages.
  const perf = location.hash === '#perf' ? (window.__waterPerf = { frames: 0, sceneMs: 0, glassMs: 0, maxMs: 0, drops: 0 }) : null;

  let raf = 0, stageTop = 0, glassLast = 0;
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const t0 = perf ? performance.now() : 0;
    const top = section.getBoundingClientRect().top;
    stageTop = top + clamp(-top, 0, travel); // where the sticky stage sits in the viewport
    const p = clamp(-top / travel);
    view.render(p, now);
    const t1 = perf ? performance.now() : 0;
    const dt = glassLast ? clamp((now - glassLast) / 1000, 0, 0.05) : 0;
    glassLast = now;
    // Drops fade out as the chapter releases and scrolls away.
    const released = Math.max(0, -top - travel);
    glass.step(dt, rainDensity(p));
    glass.draw(1 - seg(released, 0, template.clientHeight * 0.35));
    if (perf) {
      const t2 = performance.now();
      perf.frames++; perf.drops = glass.n;
      perf.sceneMs += t1 - t0; perf.glassMs += t2 - t1; perf.maxMs = Math.max(perf.maxMs, t2 - t0);
    }
  };
  const start = () => { if (!raf) { view.last = 0; glassLast = 0; raf = requestAnimationFrame(frame); } };
  const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };

  new IntersectionObserver((entries) => {
    entries[entries.length - 1].isIntersecting ? start() : stop();
  }, { rootMargin: '80px 0px' }).observe(section);

  view.render(clamp(-section.getBoundingClientRect().top / travel), performance.now());

  // Wiping: a moving cursor, or a finger dragged across the glass, clears drops along its path.
  // Listeners are passive and only watch: scrolling is never blocked or redirected. Touch uses
  // touch events because pointer events are cancelled as soon as the browser starts scrolling.
  let mouse = null;
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !raf) { mouse = null; return; }
    const x = e.clientX, y = e.clientY - stageTop;
    if (mouse) glass.wipe(mouse[0], mouse[1], x, y, 20);
    mouse = [x, y];
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => { mouse = null; });
  const touches = new Map();
  const touchStart = (e) => {
    for (const t of e.changedTouches) touches.set(t.identifier, [t.clientX, t.clientY - stageTop]);
  };
  const touchMove = (e) => {
    for (const t of e.changedTouches) {
      const prev = touches.get(t.identifier), x = t.clientX, y = t.clientY - stageTop;
      if (prev && raf) glass.wipe(prev[0], prev[1], x, y, 26);
      touches.set(t.identifier, [x, y]);
    }
  };
  const touchEnd = (e) => { for (const t of e.changedTouches) touches.delete(t.identifier); };
  window.addEventListener('touchstart', touchStart, { passive: true });
  window.addEventListener('touchmove', touchMove, { passive: true });
  window.addEventListener('touchend', touchEnd, { passive: true });
  window.addEventListener('touchcancel', touchEnd, { passive: true });

  // A tap (click) is the user activation that lets the page vibrate. Scrolls don't count.
  document.addEventListener('click', () => {
    const first = !unlocked;
    unlocked = true;
    view.updateHint();
    if (first && view.s === 2 && raf) view.fire(performance.now());
  });
})();
