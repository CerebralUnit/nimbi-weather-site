/* nimbiweather.app: one script for the homepage. The hero (a sun and long shadows that swing with
 * scroll), then the Water, Sky and Air chapters on the shared chapter engine, from the lab prototypes;
 * the lab pages keep their own copies. Plain script, no build step. */

/* Chapter engine, shared by water, sky and air.
 *
 * Native scroll drives everything: a requestAnimationFrame loop reads the pinned section's
 * position and maps it to progress 0..1 through three stages. No snapping and no wheel
 * listeners; the only touch listeners are passive ones that watch fingers for wiping. The loop
 * runs only while the chapter is on screen (IntersectionObserver). With prefers-reduced-motion
 * the stage becomes three stacked static panels.
 *
 * A chapter calls Lab.chapter({ section, sky, panels, scene }) where scene(view) returns:
 *   resize(W, H)               the stage changed size (CSS px)
 *   frame(f)                   draw; f = { p, s, now, t, dt, released, isStatic }
 *   stage(s, prev, now)        optional: the stage index changed
 *   wipe(x0, y0, x1, y1, r)    optional: a cursor or finger moved across the stage
 *   tap(x, y)                  optional: a click or tap on the stage (a user activation)
 *   hint(s)                    optional: whether to show the stage's .hint
 */
(() => {
  'use strict';

  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const seg = (p, a, b) => clamp((p - a) / (b - a));
  const ease = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
  const smooth = (t) => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  /** Color stops [[progress, '#rrggbb'], ...] ready for sample(). */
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
  const rgb = (c, a) => (a === undefined ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);
  const stageOf = (p) => (p < 1 / 3 ? 0 : p < 2 / 3 ? 1 : 2);
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  reduce.addEventListener('change', () => location.reload());

  /** Sizes a canvas to W x H CSS px: devicePixelRatio capped at 2, and near 2.4 MP at most. */
  function fitCanvas(canvas, W, H, maxPx = 2.4e6) {
    const scale = Math.min(DPR, Math.sqrt(maxPx / Math.max(1, W * H)));
    canvas.width = Math.max(1, Math.round(W * scale));
    canvas.height = Math.max(1, Math.round(H * scale));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    return ctx;
  }

  /** One stage element: the pinned one, or a static panel. */
  class View {
    constructor(stage, isStatic) {
      this.stage = stage;
      this.isStatic = isStatic;
      this.s = -1;
      this.sky = '';
      this.lines = [...stage.querySelectorAll('.line')];
      this.dots = [...stage.querySelectorAll('.dots span')];
      this.screens = [...stage.querySelectorAll('.screen img')];
      this.hintEl = stage.querySelector('.hint');
    }
    $(sel) { return this.stage.querySelector(sel); }
    $$(sel) { return [...this.stage.querySelectorAll(sel)]; }
    /** An element's box relative to the stage, in CSS px. */
    rectOf(el) {
      const s = this.stage.getBoundingClientRect(), r = el.getBoundingClientRect();
      return { l: r.left - s.left, t: r.top - s.top, r: r.right - s.left, b: r.bottom - s.top, w: r.width, h: r.height };
    }
    setStage(s) {
      this.s = s;
      const mark = (els) => els.forEach((el, i) => el.classList.toggle('on', i === s));
      mark(this.dots);
      mark(this.screens);
      this.lines.forEach((el, i) => {
        el.classList.toggle('on', i === s);
        el.setAttribute('aria-hidden', i === s ? 'false' : 'true');
      });
      this.stage.dataset.stage = String(s);
    }
    updateHint() {
      if (!this.hintEl) return;
      const show = !this.isStatic && !!(this.scene.hint && this.scene.hint(this.s));
      this.hintEl.classList.toggle('show', show);
    }
  }

  function chapter({ section, sky, panels = [0.17, 0.5, 0.86], scene: makeScene }) {
    const template = section.querySelector('.stage');

    const setup = (el, isStatic, skyEl) => {
      const view = new View(el, isStatic);
      view.skyEl = skyEl;
      view.scene = makeScene(view);
      return view;
    };
    const size = (view) => {
      const W = view.stage.clientWidth, H = view.stage.clientHeight;
      if (!W || !H) return; // not laid out (hidden, or a zero-size frame): keep the last size
      view.W = W;
      view.H = H;
      if (view.scene.resize) view.scene.resize(view.W, view.H);
    };
    const draw = (view, p, now, dt, released) => {
      const s = stageOf(p);
      if (s !== view.s) {
        const prev = view.s;
        view.setStage(s);
        if (view.scene.stage) view.scene.stage(s, prev, now);
        view.updateHint();
      }
      if (sky) {
        const c = rgb(sample(sky, p));
        if (c !== view.sky) { view.sky = c; view.skyEl.style.backgroundColor = c; }
      }
      view.scene.frame({ p, s, now, t: view.isStatic ? 0 : now, dt, released, isStatic: view.isStatic });
    };

    // ---- reduced motion: three stacked static panels ----------------------------------------
    if (reduce.matches) {
      section.classList.add('static');
      const views = panels.map((p) => {
        const el = template.cloneNode(true);
        section.appendChild(el);
        const v = setup(el, true, el);
        v.p = p;
        return v;
      });
      template.remove();
      const paint = () => views.forEach((v) => { size(v); draw(v, v.p, 0, 0, 0); });
      paint();
      new ResizeObserver(paint).observe(section);
      return views;
    }

    // ---- pinned ------------------------------------------------------------------------------
    const view = setup(template, false, section);
    let travel = 1;
    const measure = () => {
      size(view);
      travel = Math.max(1, section.offsetHeight - template.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(template);
    const copy = template.querySelector('.copy');
    if (copy) ro.observe(copy);

    // Frame timing, only with #perf in the URL: window.__labPerf[id] holds the sums.
    const perf = location.hash === '#perf'
      ? ((window.__labPerf = window.__labPerf || {})[section.id] = { frames: 0, ms: 0, maxMs: 0 }) : null;

    let raf = 0, last = 0, stageTop = 0;
    const frame = (now) => {
      raf = requestAnimationFrame(frame);
      const t0 = perf ? performance.now() : 0;
      const top = section.getBoundingClientRect().top;
      stageTop = top + clamp(-top, 0, travel); // where the sticky stage sits in the viewport
      const dt = last ? clamp((now - last) / 1000, 0, 0.05) : 0;
      last = now;
      draw(view, clamp(-top / travel), now, dt, Math.max(0, -top - travel));
      if (perf) {
        const ms = performance.now() - t0;
        perf.frames++; perf.ms += ms; perf.maxMs = Math.max(perf.maxMs, ms);
      }
    };
    const start = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } };
    const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };
    new IntersectionObserver((entries) => {
      entries[entries.length - 1].isIntersecting ? start() : stop();
    }, { rootMargin: '80px 0px' }).observe(section);

    {
      const top = section.getBoundingClientRect().top;
      stageTop = top + clamp(-top, 0, travel);
      draw(view, clamp(-top / travel), performance.now(), 0, Math.max(0, -top - travel));
    }

    // ---- input: watch only, never block scrolling ---------------------------------------------
    const scene = view.scene;
    if (scene.wipe) {
      let mouse = null;
      window.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || !raf) { mouse = null; return; }
        const x = e.clientX, y = e.clientY - stageTop;
        if (mouse) scene.wipe(mouse[0], mouse[1], x, y, 22);
        mouse = [x, y];
      }, { passive: true });
      document.documentElement.addEventListener('mouseleave', () => { mouse = null; });
      // Touch events, not pointer events: those are cancelled as soon as the browser scrolls.
      const touches = new Map();
      window.addEventListener('touchstart', (e) => {
        for (const t of e.changedTouches) touches.set(t.identifier, [t.clientX, t.clientY - stageTop]);
      }, { passive: true });
      window.addEventListener('touchmove', (e) => {
        for (const t of e.changedTouches) {
          const prev = touches.get(t.identifier), x = t.clientX, y = t.clientY - stageTop;
          if (prev && raf) scene.wipe(prev[0], prev[1], x, y, 28);
          touches.set(t.identifier, [x, y]);
        }
      }, { passive: true });
      const end = (e) => { for (const t of e.changedTouches) touches.delete(t.identifier); };
      window.addEventListener('touchend', end, { passive: true });
      window.addEventListener('touchcancel', end, { passive: true });
    }
    // A click (a tap on touch screens, never a scroll) is the user activation browsers ask for.
    document.addEventListener('click', (e) => {
      if (!raf || !scene.tap) return;
      const x = e.clientX, y = e.clientY - stageTop;
      if (y < 0 || y > view.H) return;
      scene.tap(x, y);
      view.updateHint();
    });

    return [view];
  }

  window.Lab = { clamp, seg, ease, smooth, lerp, rand, ramp, sample, rgb, stageOf, fitCanvas, DPR, reduce, chapter };
})();


/* Rain on the glass: the visitor's screen as a wet window.
 * A lighter port of the app's RainSimulation: beads land at a rate set by the rain, merge when they
 * touch, and once heavy enough run down in jerky stretches (catching on the glass now and then),
 * gathering beads in their path and shedding a short trail of tiny beads that dry away.
 * Wiping clears the glass along the path; the rain takes a while to wet it again.
 *
 * Arrays are preallocated (structure of arrays); a step and a draw allocate nothing. Each drop is one
 * drawImage of a pre-rendered sprite: slight lens darkening, a caustic and a highlight, no blur. */
class GlassDrops {
  constructor(canvas, dprCap = 2) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dprCap = dprCap;
    this.MAX = 900;
    const F = Float32Array, M = this.MAX;
    this.x = new F(M); this.y = new F(M); this.r = new F(M);
    this.run = new Uint8Array(M);   // 1 while running down the glass
    this.hold = new F(M);           // seconds left caught on the glass
    this.v = new F(M);              // current speed, px/s
    this.slant = new F(M);          // sideways drift, px across per px down
    this.shed = new F(M);           // distance left until the next trail bead
    this.dry = new F(M);            // >0: a trail bead, drying at this rate (share of radius per second)
    this.n = 0;
    this.spawnDebt = 0;
    this.mask = null;               // the words band, in canvas px: {l, t, r, b}
    this.cleared = true;
    this.cell = 24;
    this.sprite = GlassDrops.makeSprite(64);
  }

  static makeSprite(S) {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d'), R = S / 2;
    // Lens: the glass behind a bead reads slightly darker, most at the rim.
    const body = g.createRadialGradient(R, R * 1.08, 0, R, R, R);
    body.addColorStop(0, 'rgba(6,14,32,0.06)');
    body.addColorStop(0.72, 'rgba(6,14,32,0.16)');
    body.addColorStop(0.94, 'rgba(6,14,32,0.34)');
    body.addColorStop(1, 'rgba(6,14,32,0)');
    g.fillStyle = body;
    g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.fill();
    // Caustic: light focused through the bead, a soft crescent low on the far side.
    g.save();
    g.beginPath(); g.arc(R, R, R * 0.9, 0, Math.PI * 2); g.clip();
    const caustic = g.createRadialGradient(R * 1.08, R * 1.62, 0, R * 1.08, R * 1.62, R * 0.75);
    caustic.addColorStop(0, 'rgba(255,255,255,0.26)');
    caustic.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = caustic;
    g.fillRect(0, 0, S, S);
    g.restore();
    // Highlight: the sky caught upper left.
    g.fillStyle = 'rgba(255,255,255,0.78)';
    g.beginPath(); g.ellipse(R * 0.66, R * 0.58, R * 0.2, R * 0.13, -0.6, 0, Math.PI * 2); g.fill();
    return c;
  }

  resize(W, H) {
    if (W === this.W && H === this.H) return;
    const sx = this.W ? W / this.W : 1, sy = this.H ? H / this.H : 1;
    this.W = W; this.H = H;
    const scale = Math.min(this.dprCap, window.devicePixelRatio || 1, Math.sqrt(2.4e6 / Math.max(1, W * H)));
    this.canvas.width = Math.round(W * scale);
    this.canvas.height = Math.round(H * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.u = Math.max(1.5, Math.min(2.6, Math.min(W, H) / 400)); // size unit: drop sizes follow the screen, within limits
    for (let i = 0; i < this.n; i++) { this.x[i] *= sx; this.y[i] *= sy; }
    this.cols = Math.ceil(W / this.cell);
    this.rows = Math.ceil(H / this.cell);
    this.dryness = new Float32Array(this.cols * this.rows);
    // Beads at rest are capped by glass area (about 110 on a phone); trail beads may use the rest of MAX.
    this.cap = Math.min(this.MAX - 120, Math.round(110 * (W * H) / (400 * 800)));
    this.cleared = true;
  }

  /** The words band to keep clear, in CSS px relative to the canvas, plus how far the fade reaches. */
  setMask(rect, fade) { this.mask = rect; this.fade = fade; }

  /** 0 inside the words band, rising to 1 at `fade` px outside it. */
  maskAt(px, py) {
    const m = this.mask;
    if (!m) return 1;
    const dx = Math.max(m.l - px, 0, px - m.r), dy = Math.max(m.t - py, 0, py - m.b);
    const d = Math.sqrt(dx * dx + dy * dy) / this.fade;
    if (d >= 1) return 1;
    return d * d * (3 - 2 * d);
  }

  remove(i) {
    const j = --this.n;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.r[i] = this.r[j]; this.run[i] = this.run[j];
    this.hold[i] = this.hold[j]; this.v[i] = this.v[j]; this.slant[i] = this.slant[j];
    this.shed[i] = this.shed[j]; this.dry[i] = this.dry[j];
  }

  add(px, py, r, dry) {
    if (this.n >= this.MAX) return -1;
    const i = this.n++;
    this.x[i] = px; this.y[i] = py; this.r[i] = r; this.run[i] = 0; this.hold[i] = 0;
    this.v[i] = 0; this.slant[i] = 0; this.shed[i] = 0; this.dry[i] = dry;
    return i;
  }

  /** A bead lands at (px, py); landing on a bead merges into it, keeping the water (area). */
  land(px, py, r) {
    for (let i = 0; i < this.n; i++) {
      const dx = this.x[i] - px, dy = this.y[i] - py, rr = this.r[i] + r;
      if (dx * dx + dy * dy < rr * rr) {
        const a = this.r[i] * this.r[i], b = r * r;
        if (!this.run[i]) {
          this.x[i] = (this.x[i] * a + px * b) / (a + b);
          this.y[i] = (this.y[i] * a + py * b) / (a + b);
        }
        this.r[i] = Math.sqrt(a + b);
        this.dry[i] = 0;
        return;
      }
    }
    if (this.n < this.cap) { this.add(px, py, r, 0); return; }
    // Glass full: the rain feeds a bead already there, so drops keep growing and running.
    const i = Math.random() * this.n | 0;
    if (!this.run[i]) { this.r[i] = Math.sqrt(this.r[i] * this.r[i] + r * r); this.dry[i] = 0; }
  }

  /** Advance dt seconds at rain `intensity` 0..1. */
  step(dt, intensity) {
    if (dt <= 0) return;
    const { u, W, H } = this;
    const runR = 4.4 * u;

    // Wiped glass slowly becomes wettable again (about 12 s).
    const dry = this.dryness;
    for (let k = 0; k < dry.length; k++) if (dry[k] > 0) dry[k] = Math.max(0, dry[k] - dt * 0.085);

    // New beads: rate follows the rain and the glass area.
    if (intensity > 0) {
      const area = (W * H) / (400 * 800);
      this.spawnDebt += dt * area * 40 * Math.pow(intensity, 1.3);
      while (this.spawnDebt >= 1) {
        this.spawnDebt -= 1;
        const px = Math.random() * W, py = Math.random() * H;
        if (this.maskAt(px, py) < 0.35) continue; // the words band stays calm
        const c = Math.min(this.cols - 1, px / this.cell | 0) + Math.min(this.rows - 1, py / this.cell | 0) * this.cols;
        if (Math.random() < dry[c]) continue;
        const big = Math.random() < 0.04 * intensity ? 1.8 : 1;
        this.land(px, py, (0.9 + Math.random() * (1.6 + 1.4 * intensity)) * u * big);
      }
    } else {
      this.spawnDebt = 0;
    }

    for (let i = 0; i < this.n; i++) {
      // Trail beads dry away; with the rain gone, all the water dries off over a few seconds.
      const shrink = this.dry[i] + (intensity === 0 ? 0.55 : 0);
      if (shrink > 0) {
        this.r[i] *= Math.exp(-shrink * dt);
        if (this.r[i] < 0.6 * u) { this.remove(i--); continue; }
      }
      if (!this.run[i]) {
        if (this.r[i] > runR && intensity > 0) {
          this.run[i] = 1; this.v[i] = 0; this.hold[i] = 0;
          this.slant[i] = (Math.random() - 0.5) * 0.25;
          this.shed[i] = (6 + Math.random() * 8) * u;
        }
        continue;
      }
      i = this.runStep(i, dt, runR); // gathering can move the runner to another slot
      if (this.y[i] - this.r[i] * 1.3 > H) this.remove(i--);
    }
  }

  /** One running drop's motion; returns its index, which gathering may have changed. */
  runStep(i, dt, runR) {
    const u = this.u;
    if (this.hold[i] > 0) { this.hold[i] -= dt; this.v[i] = 0; return i; }
    const r = this.r[i];
    const runaway = r > runR * 2.1;
    // Small drops creep, big ones slide; each eases toward its speed.
    const target = (26 + 34 * (r / u - 4.4)) * u;
    this.v[i] += (Math.max(14 * u, target) - this.v[i]) * Math.min(1, dt * 6);
    const dy = this.v[i] * dt;
    if (Math.random() < 0.02) this.slant[i] = (Math.random() - 0.5) * 0.3;
    this.x[i] += dy * this.slant[i];
    this.y[i] += dy;

    // Gather beads it runs into.
    const x = this.x[i], y = this.y[i];
    for (let j = 0; j < this.n; j++) {
      if (j === i || this.run[j]) continue;
      const dx = this.x[j] - x, ddy = this.y[j] - y, rr = this.r[i] * 1.1 + this.r[j];
      if (dx * dx + ddy * ddy < rr * rr) {
        this.r[i] = Math.sqrt(this.r[i] * this.r[i] + this.r[j] * this.r[j]);
        this.remove(j);
        if (i === this.n) i = j; // i was the last slot and moved into j
        j--;
      }
    }

    // Shed a tiny trail bead every so often, losing that much water.
    this.shed[i] -= dy;
    if (this.shed[i] <= 0) {
      const tr = this.r[i] * (0.22 + Math.random() * 0.12);
      if (this.add(this.x[i] + (Math.random() - 0.5) * this.r[i] * 0.4, this.y[i] - this.r[i] * 1.4, tr, 0.9 + Math.random() * 0.6) >= 0) {
        this.r[i] = Math.sqrt(Math.max(0, this.r[i] * this.r[i] - tr * tr));
      }
      this.shed[i] = (runaway ? 14 : 9 + Math.random() * 9) * u;
      if (this.r[i] < runR * 0.7) { this.run[i] = 0; return i; } // spent: it stops and sits
    }

    // Catch on the glass now and then: small drops often and long, runaways never.
    if (!runaway && Math.random() < dy * 0.018 / u * Math.pow(runR / this.r[i], 2)) {
      this.hold[i] = (0.08 + Math.random() * 0.5) * (runR / this.r[i]);
    }
    return i;
  }

  /** A finger or cursor moved from (x0, y0) to (x1, y1): clear the glass along the stroke. */
  wipe(x0, y0, x1, y1, radius) {
    const sx = x1 - x0, sy = y1 - y0, len2 = sx * sx + sy * sy || 1;
    for (let i = 0; i < this.n; i++) {
      const t = Math.max(0, Math.min(1, ((this.x[i] - x0) * sx + (this.y[i] - y0) * sy) / len2));
      const dx = this.x[i] - (x0 + sx * t), dy = this.y[i] - (y0 + sy * t), rr = radius + this.r[i] * 0.5;
      if (dx * dx + dy * dy < rr * rr) this.remove(i--);
    }
    // Mark the path dry, so new rain lands there only slowly.
    const c = this.cell, steps = Math.max(1, Math.ceil(Math.sqrt(len2) / (c * 0.5)));
    const reach = Math.ceil(radius / c);
    for (let s = 0; s <= steps; s++) {
      const px = x0 + (sx * s) / steps, py = y0 + (sy * s) / steps;
      const cx = px / c | 0, cy = py / c | 0;
      for (let gy = cy - reach; gy <= cy + reach; gy++) {
        if (gy < 0 || gy >= this.rows) continue;
        for (let gx = cx - reach; gx <= cx + reach; gx++) {
          if (gx < 0 || gx >= this.cols) continue;
          const ddx = (gx + 0.5) * c - px, ddy = (gy + 0.5) * c - py;
          if (ddx * ddx + ddy * ddy <= (radius + c * 0.5) * (radius + c * 0.5)) this.dryness[gx + gy * this.cols] = 1;
        }
      }
    }
  }

  /** Draw at overall opacity `alpha` (fades as the chapter releases). */
  draw(alpha) {
    const ctx = this.ctx;
    if (this.n === 0 || alpha <= 0.01) {
      if (!this.cleared) { ctx.clearRect(0, 0, this.W, this.H); this.cleared = true; }
      return;
    }
    this.cleared = false;
    ctx.clearRect(0, 0, this.W, this.H);
    const spr = this.sprite;
    for (let i = 0; i < this.n; i++) {
      const m = this.maskAt(this.x[i], this.y[i]);
      if (m <= 0.01) continue;
      ctx.globalAlpha = alpha * m;
      const r = this.r[i];
      // Running drops are narrower and longer.
      const rx = this.run[i] && this.hold[i] <= 0 ? r * 0.86 : r;
      const ry = this.run[i] && this.hold[i] <= 0 ? r * 1.24 : r;
      ctx.drawImage(spr, this.x[i] - rx, this.y[i] - ry, rx * 2, ry * 2);
    }
    ctx.globalAlpha = 1;
  }
}


/* Water chapter: cloudy -> rain -> storm. The engine (../shared/chapter.js) pins and drives it. */
(() => {
  'use strict';
  const { clamp, seg, ease, lerp, rand, ramp, sample, rgb, fitCanvas } = Lab;

  const canVibrate = typeof navigator.vibrate === 'function';
  const RUMBLE = [60, 40, 120, 50, 30];
  let unlocked = false; // set by the visitor's first tap (browsers require a user gesture to vibrate)
  let struck = false, lastTap = 0; // the visitor has called down lightning; when they last did
  // The storm's hint says what this device can do: a touch phone that vibrates feels the thunder.
  const coarse = matchMedia('(pointer: coarse)').matches;
  const HINT = coarse ? (canVibrate ? 'Tap to feel it' : 'Tap for lightning') : 'Click for lightning';
  // With #vibe in the URL, the hint stays up during the storm and reports what the browser said.
  const VIBE_DEBUG = location.hash === '#vibe';
  const report = (msg) => { for (const h of document.querySelectorAll('#water .hint')) h.textContent = msg; };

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

  function waterScene(view) {
    const clouds = view.$$('.cloud');
    const city = view.$('.city');
    const cityLayers = [...city.querySelectorAll('img')];
    const canvas = view.$('.rain');
    const flashEl = view.$('.flash');
    const copyEl = view.$('.copy');
    const glass = view.isStatic ? null : new GlassDrops(view.$('.glass'), 2);
    let ctx = canvas.getContext('2d');
    let W = 0, H = 0, cloudW = [], drops = [], cleared = true;
    let colors = { cloud: '', shade: '' };
    let flash = null, nextFlashAt = Infinity, staticBolt = null, s = -1;

    function newDrop() {
      const near = Math.random() < 0.4, k = H / 800;
      return {
        near,
        x: rand(-H * 0.5, W),
        y: rand(-40, H),
        len: (near ? rand(20, 32) : rand(11, 19)) * k,
        v: (near ? rand(1150, 1450) : rand(700, 900)) * k,
      };
    }

    function makeBolt(atX) {
      const paths = [];
      let x = atX === undefined ? W * rand(0.12, 0.88) : atX, y = -10;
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

    function fire(now, atX) {
      flash = { t0: now, bolt: makeBolt(atX) };
      nextFlashAt = now + rand(1400, 4200);
      if (unlocked && canVibrate) {
        const ok = navigator.vibrate(RUMBLE);
        if (VIBE_DEBUG) report(`vibrate: ${ok ? 'accepted' : 'refused'} · tap active: ${navigator.userActivation ? navigator.userActivation.isActive : '?'}`);
      } else if (VIBE_DEBUG) report(canVibrate ? 'vibrate: waiting for a tap' : 'vibrate: not supported here');
    }

    // Flash brightness over time since the strike: bright, dip, re-strike, fade.
    function flashLevel(dt) {
      if (dt < 70) return 1;
      if (dt < 120) return 0.25;
      if (dt < 190) return 0.85;
      if (dt < 650) return 0.85 * Math.exp(-(dt - 190) / 140);
      return 0;
    }

    function drawRain(p, dt, level) {
      const density = rainDensity(p);
      const showBolt = flash || (view.isStatic && s === 2);
      if (density === 0 && !showBolt) {
        if (!cleared) { ctx.clearRect(0, 0, W, H); cleared = true; }
        return;
      }
      cleared = false;
      ctx.clearRect(0, 0, W, H);
      const slope = lerp(0.26, 0.42, seg(p, 0.5, 0.85)); // wind leans the rain as the storm builds
      const active = Math.round(drops.length * density);
      ctx.lineCap = 'round';
      for (let layer = 0; layer < 2; layer++) {
        const near = layer === 1;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const d = drops[i];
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
        const bolt = flash ? flash.bolt : (staticBolt ||= makeBolt());
        const a = flash ? clamp(level * 1.15) : 1;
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

    return {
      resize(w, h) {
        W = w; H = h;
        ctx = fitCanvas(canvas, W, H);
        cleared = true;
        staticBolt = null;
        const base = clamp(W, 360, 1200) * (W < 700 ? 1.3 : 1);
        cloudW = CLOUDS.map((c) => Math.round(c.w * base));
        clouds.forEach((el, i) => { el.style.width = cloudW[i] + 'px'; });
        const max = Math.min(900, Math.round((W * H) / 1000)); // rain pool sized to the area, capped
        drops = [];
        for (let i = 0; i < max; i++) drops.push(newDrop());
        if (glass) {
          glass.resize(W, H);
          const c = view.rectOf(copyEl), pad = 10;
          glass.setMask({ l: c.l - pad, t: c.t - pad, r: c.r + pad, b: c.b + pad }, Math.max(44, Math.min(W, H) * 0.09));
        }
      },

      stage(next, prev, now) {
        s = next;
        if (view.isStatic) return;
        if (s === 2) {
          nextFlashAt = now + (prev === 2 ? rand(1400, 4200) : 450);
        } else {
          nextFlashAt = Infinity;
          flash = null;
          flashEl.style.opacity = '0';
        }
      },

      frame({ p, now, t, dt, released }) {
        const cloud = rgb(sample(CLOUD, p)), shade = rgb(sample(SHADE, p));
        if (cloud !== colors.cloud) { colors.cloud = cloud; view.stage.style.setProperty('--cloud', cloud); }
        if (shade !== colors.shade) { colors.shade = shade; view.stage.style.setProperty('--shade', shade); }

        // Clouds drift in from the sides, then idle.
        for (let i = 0; i < CLOUDS.length; i++) {
          const c = CLOUDS[i], w = cloudW[i];
          const restX = c.x * W, startX = c.from < 0 ? -w - 60 : W + 60;
          const k = ease(seg(p, c.a, c.b));
          const idle = Math.sin(t * 0.00012 * c.sp + i * 1.7) * W * 0.018;
          const x = lerp(startX, restX, k) + idle * k;
          const y = c.y * H * (W < 700 ? 0.9 : 1);
          clouds[i].style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
        }

        // Skyline: fades and rises in with the rain, parallax by depth.
        const cityK = ease(seg(p, 0.30, 0.42));
        const rise = ease(seg(p, 0.30, 0.56));
        const drift = seg(p, 0.66, 1);
        city.style.opacity = cityK.toFixed(3);
        if (cityK > 0) {
          for (let i = 0; i < 3; i++) {
            const y = (1 - rise) * CITY_RISE[i] * H - drift * CITY_DRIFT[i] * H;
            cityLayers[i].style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
          }
        }

        // Lightning (stage 3 only).
        let level = 0;
        if (!view.isStatic && s === 2) {
          if (now >= nextFlashAt) fire(now);
          if (flash) {
            level = flashLevel(now - flash.t0);
            if (level === 0) flash = null;
          }
          flashEl.style.opacity = (level * 0.5).toFixed(3);
        }
        drawRain(p, dt, level);

        // Drops on the glass: they fade out as the chapter releases.
        if (glass) {
          glass.step(dt, rainDensity(p));
          glass.draw(1 - seg(released, 0, H * 0.35));
        }
      },

      wipe(x0, y0, x1, y1, r) { if (glass) glass.wipe(x0, y0, x1, y1, r); },

      tap(x) {
        // Every tap in the storm calls down lightning where it landed (a rumble too, where the
        // phone can vibrate), at most about three a second.
        unlocked = true;
        const now = performance.now();
        if (s !== 2 || now - lastTap < 320) return;
        lastTap = now;
        struck = true;
        fire(now, x);
      },

      hint: (st) => st === 2 && (VIBE_DEBUG || !struck),
    };
  }

  const section = document.getElementById('water');
  if (!section) return;
  const [view] = Lab.chapter({
    section,
    sky: SKY,
    panels: [0.26, 0.56, 0.9],
    scene: waterScene,
  });

  for (const v of document.querySelectorAll('#water .hint')) v.textContent = HINT;
  // Any tap on the page counts as the user activation for vibration, not only taps on the stage.
  document.addEventListener('click', () => { unlocked = true; });
})();


/* Sky chapter: noon -> golden hour -> night, a flat poster desert on one canvas.
 * Noon is hot orange with heat shimmer over the ground. Through golden hour the sun drops toward
 * the horizon and every shadow swings and stretches with it. At night the moon rises over stars.
 * Shadows are the objects' own strokes projected along the sun's direction, so they stay in shape. */
(() => {
  'use strict';
  const { clamp, seg, ease, smooth, lerp, ramp, sample, rgb, fitCanvas } = Lab;

  // Stage 1 (0..1/3) noon, stage 2 (1/3..2/3) golden hour, stage 3 (2/3..1) night.
  const SKY = ramp([[0, '#E8622B'], [0.28, '#EE6E2C'], [0.40, '#F0913A'], [0.55, '#EFA94A'], [0.64, '#DD7A4C'],
    [0.70, '#6E3A5E'], [0.78, '#1E2550'], [1, '#0F1F3B']]);
  const GLOW = ramp([[0, '#F6A24A'], [0.45, '#FFD98A'], [0.62, '#FFB070'], [0.70, '#E0708A'], [0.8, '#2A3060'], [1, '#14244A']]);
  const GLOW_A = [[0, 0.25], [0.45, 0.6], [0.64, 0.7], [0.76, 0.25], [1, 0.12]];
  const MESA_FAR = ramp([[0, '#D2532A'], [0.4, '#D06A36'], [0.62, '#B05A48'], [0.74, '#2C2C56'], [1, '#18264C']]);
  const MESA_NEAR = ramp([[0, '#B6421F'], [0.4, '#B0522C'], [0.62, '#8A3E40'], [0.74, '#22244A'], [1, '#131E40']]);
  const GROUND = ramp([[0, '#E88A48'], [0.4, '#E99E55'], [0.62, '#CF7E4E'], [0.74, '#2D2B4E'], [1, '#151F3E']]);
  const ROAD = ramp([[0, '#5C2D24'], [0.62, '#4C2A34'], [0.74, '#1C1D36'], [1, '#0F1730']]);
  const LINE = ramp([[0, '#F7C56A'], [0.62, '#F2B36A'], [0.74, '#6B6A80'], [1, '#4A5272']]);
  const OBJ = ramp([[0, '#7A2D18'], [0.4, '#6E2C1E'], [0.62, '#4E2230'], [0.74, '#131A34'], [1, '#0A1228']]);
  const SHADOW = ramp([[0, '#93300F'], [0.4, '#7E2E22'], [0.62, '#5A2236'], [1, '#2A2240']]);
  const SUN = ramp([[0, '#FDEFC8'], [0.4, '#FFF0C4'], [0.62, '#FFD9A0'], [1, '#FFC48A']]);

  const scalarRamp = (stops, p) => {
    if (p <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (p <= stops[i][0]) return lerp(stops[i - 1][1], stops[i][1], (p - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
    }
    return stops[stops.length - 1][1];
  };

  // Things standing on the ground: x as a fraction of the width, d depth (0 horizon .. 1 bottom).
  const CACTI = [
    { x: 0.30, d: 0.16, arms: [[-1, 0.45, 0.8], [1, 0.62, 0.6]] },
    { x: 0.70, d: 0.10, arms: [[1, 0.5, 0.7]] },
    { x: 0.03, d: 0.28, arms: [[1, 0.4, 0.9], [-1, 0.6, 0.5]] },
    { x: 0.88, d: 0.46, arms: [[-1, 0.5, 0.8], [1, 0.38, 0.7]] },
    { x: 0.11, d: 0.66, arms: [[1, 0.44, 0.9], [-1, 0.58, 0.7]] },
    { x: 0.97, d: 0.9, arms: [[-1, 0.42, 0.8]] },
  ];
  const POLES = [0.06, 0.16, 0.32, 0.58, 0.95];
  const MESAS_FAR = [[0.16, 0.26, 5.5], [0.44, 0.12, 3], [0.8, 0.34, 7]];
  const MESAS_NEAR = [[0.63, 0.18, 3.6], [0.04, 0.2, 4.2], [0.95, 0.12, 2.6]];

  function skyScene(view) {
    const canvas = view.$('.world');
    const shadowCanvas = document.createElement('canvas');
    let ctx = canvas.getContext('2d'), sctx = null;
    const bezel = view.$('.bezel');
    let W = 0, H = 0, u = 1, y0 = 0, stars = [], phone = null;

    const yAt = (d) => y0 + d * (H - y0);
    const sAt = (d) => 0.35 + 1.5 * d; // size at depth
    const roadHalf = (d) => (0.012 + 0.34 * d) * W;

    // A cactus or pole as strokes: [lineWidth, [[dx, height], ...]] relative to its base.
    function cactusStrokes(c, s) {
      const h = 15 * u * s, w = 2.4 * u * s;
      const strokes = [[w, [[0, 0], [0, h]]]];
      for (const [side, at, len] of c.arms) {
        const ay = h * at, out = side * w * 1.3, up = h * 0.28 * len;
        strokes.push([w * 0.72, [[0, ay], [out, ay], [out, ay + up]]]);
      }
      return strokes;
    }
    function poleStrokes(s) {
      const h = 24 * u * s, w = 0.9 * u * s, bar = 3.2 * u * s;
      return [[w, [[0, 0], [0, h]]], [w * 0.8, [[-bar, h * 0.9], [bar, h * 0.9]]]];
    }

    // Stroke a shape standing at (bx, by); with a shadow vector (vx, vy per unit of height) it's
    // the shape's shadow on the ground instead.
    function strokeShape(strokes, bx, by, vx, vy, shadow, c = ctx) {
      for (const [w, pts] of strokes) {
        c.lineWidth = w;
        c.beginPath();
        pts.forEach(([dx, z], i) => {
          const x = shadow ? bx + dx + vx * z : bx + dx;
          const y = shadow ? by + vy * z : by - z;
          i ? c.lineTo(x, y) : c.moveTo(x, y);
        });
        c.stroke();
      }
    }

    // The phone's outline (rounded corners as short polylines), relative to the stage.
    function phoneOutline() {
      const b = view.rectOf(bezel);
      const r = Math.min(parseFloat(getComputedStyle(bezel).borderTopLeftRadius) || 0, b.w / 2, b.h / 2);
      const pts = [];
      const corner = (cx, cy, a0) => {
        for (let k = 0; k <= 5; k++) {
          const a = a0 + (k / 5) * (Math.PI / 2);
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
      };
      corner(b.r - r, b.t + r, -Math.PI / 2);
      corner(b.r - r, b.b - r, 0);
      corner(b.l + r, b.b - r, Math.PI / 2);
      corner(b.l + r, b.t + r, Math.PI);
      return { pts, h: b.h };
    }

    // The phone's long shadow: its outline swept along the sun's shadow direction (convex hull).
    function phoneShadow(c, dx, dy, length) {
      const pts = phone.pts.concat(phone.pts.map(([x, y]) => [x + dx * length, y + dy * length]));
      pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lower = [], upper = [];
      for (const q of pts) {
        while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
      }
      for (let i = pts.length - 1; i >= 0; i--) {
        const q = pts[i];
        while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
      }
      const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
      c.beginPath();
      hull.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fill();
    }

    function mesa(cx, w, h, color) {
      const x0 = cx * W - (w * W) / 2, x1 = cx * W + (w * W) / 2, top = y0 - h * u, slope = h * u * 0.55;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + 1);
      ctx.lineTo(x0 + slope, top);
      ctx.lineTo(x1 - slope, top);
      ctx.lineTo(x1, y0 + 1);
      ctx.fill();
    }

    return {
      resize(w, h) {
        W = w; H = h;
        ctx = fitCanvas(canvas, W, H);
        sctx = fitCanvas(shadowCanvas, W, H);
        sctx.lineCap = 'round';
        sctx.lineJoin = 'round';
        phone = phoneOutline();
        u = Math.min(W, H) / 100;
        const wide = W >= 820 && W >= H;
        y0 = H * (wide ? 0.64 : 0.6);
        stars = [];
        const n = Math.round(clamp((W * H) / 9000, 40, 140));
        for (let i = 0; i < n; i++) {
          stars.push({ x: Math.random() * W, y: Math.random() * y0 * 0.92, r: 0.5 + Math.random() * 1.3, ph: Math.random() * 6.3 });
        }
      },

      frame({ p, t }) {
        ctx.clearRect(0, 0, W, H);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Horizon glow, strongest at golden hour.
        const glowA = scalarRamp(GLOW_A, p);
        const g = ctx.createLinearGradient(0, y0 - H * 0.45, 0, y0);
        g.addColorStop(0, rgb(sample(GLOW, p), 0));
        g.addColorStop(1, rgb(sample(GLOW, p), glowA));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, y0);

        // Stars and moon (night).
        const night = seg(p, 0.7, 0.86);
        if (night > 0) {
          ctx.fillStyle = '#F3EAD3';
          for (const s of stars) {
            ctx.globalAlpha = night * (0.55 + 0.45 * Math.sin(t * 0.002 + s.ph));
            ctx.fillRect(s.x, s.y, s.r, s.r);
          }
          ctx.globalAlpha = 1;
        }
        const moonK = ease(seg(p, 0.7, 0.95));
        if (moonK > 0) {
          const mr = 6.5 * u, mx = lerp(0.76, 0.82, moonK) * W, my = lerp(y0 + mr, H * 0.1 + mr, moonK);
          const halo = ctx.createRadialGradient(mx, my, mr, mx, my, mr * 4);
          halo.addColorStop(0, 'rgba(243,234,211,0.22)');
          halo.addColorStop(1, 'rgba(243,234,211,0)');
          ctx.fillStyle = halo;
          ctx.fillRect(mx - mr * 4, my - mr * 4, mr * 8, mr * 8);
          ctx.fillStyle = '#F3EAD3';
          ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(160,150,140,0.28)';
          for (const [cx, cy, cr] of [[-0.3, -0.2, 0.22], [0.25, 0.1, 0.16], [-0.05, 0.4, 0.12], [0.35, -0.35, 0.1]]) {
            ctx.beginPath(); ctx.arc(mx + cx * mr, my + cy * mr, cr * mr, 0, Math.PI * 2); ctx.fill();
          }
        }

        // The sun: high at noon, sliding down to set behind the far right of the horizon.
        const set = smooth(seg(p, 0.33, 0.69));
        const sr = lerp(7, 9.5, set) * u;
        const sx = lerp(lerp(0.74, 0.79, seg(p, 0, 0.33)), 0.9, set) * W;
        const sy = lerp(H * 0.14, y0 + sr * 0.6, set);
        if (sy - sr < y0) {
          const sunC = sample(SUN, p);
          const halo = ctx.createRadialGradient(sx, sy, sr * 0.9, sx, sy, sr * (2.2 + 1.6 * set));
          halo.addColorStop(0, rgb(sunC, 0.35 + 0.25 * set));
          halo.addColorStop(1, rgb(sunC, 0));
          ctx.fillStyle = halo;
          ctx.fillRect(sx - sr * 4, sy - sr * 4, sr * 8, sr * 8);
          ctx.fillStyle = rgb(sunC);
          ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
        }

        // Mesas on the horizon, then the ground (which hides the setting sun).
        const far = rgb(sample(MESA_FAR, p)), near = rgb(sample(MESA_NEAR, p));
        for (const [cx, w, h] of MESAS_FAR) mesa(cx, w, h, far);
        for (const [cx, w, h] of MESAS_NEAR) mesa(cx, w, h, near);
        ctx.fillStyle = rgb(sample(GROUND, p));
        ctx.fillRect(0, y0, W, H - y0);

        // Road to the vanishing point, with its center line.
        const cx = W * 0.5;
        ctx.fillStyle = rgb(sample(ROAD, p));
        ctx.beginPath();
        ctx.moveTo(cx - roadHalf(0), y0); ctx.lineTo(cx + roadHalf(0), y0);
        ctx.lineTo(cx + roadHalf(1.05), H * 1.03); ctx.lineTo(cx - roadHalf(1.05), H * 1.03);
        ctx.fill();
        ctx.fillStyle = rgb(sample(LINE, p));
        for (let i = 0; i < 9; i++) {
          const d0 = Math.pow(i / 9, 1.7) + 0.01, d1 = d0 + 0.03 + 0.05 * d0;
          const ya = yAt(d0), yb = yAt(Math.min(1.05, d1)), wa = 0.25 * u * sAt(d0), wb = 0.25 * u * sAt(d1);
          ctx.beginPath();
          ctx.moveTo(cx - wa, ya); ctx.lineTo(cx + wa, ya); ctx.lineTo(cx + wb, yb); ctx.lineTo(cx - wb, yb);
          ctx.fill();
        }

        // The light that casts shadows. By day the sun: its elevation drops from near overhead to
        // the horizon and the shadows swing from straight down the screen to long and leftward.
        // At night the moon: rising on the right, it casts fainter shadows, long and leftward at
        // first, shortening as it climbs. The sun's fade out at dusk before the moon's fade in.
        const byMoon = p >= 0.68;
        const el = (byMoon ? lerp(4, 38, moonK) : p < 0.33 ? lerp(78, 62, p / 0.33) : lerp(62, 2.5, set)) * Math.PI / 180;
        const th = (byMoon ? lerp(176, 138, moonK) : p < 0.33 ? lerp(96, 110, p / 0.33) : lerp(110, 162, set)) * Math.PI / 180;
        const len = Math.min(14, 1 / Math.tan(el));
        const vx = Math.cos(th) * len, vy = Math.sin(th) * len * 0.42;
        const shadowA = byMoon ? 0.22 * seg(p, 0.74, 0.86) : lerp(0.4, 0.58, set) * (1 - seg(p, 0.64, 0.68));

        // Everything on the ground, far to near: shadows first, then the things.
        const items = [];
        for (const c of CACTI) items.push({ d: c.d, x: c.x * W, strokes: cactusStrokes(c, sAt(c.d)) });
        for (const d of POLES) items.push({ d, x: cx + roadHalf(d) + (0.02 + 0.05 * d) * W, strokes: poleStrokes(sAt(d)), pole: true });
        items.sort((a, b) => a.d - b.d);
        // Shadows are drawn opaque offscreen and laid down once, so overlaps don't darken.
        if (shadowA > 0.01) {
          sctx.clearRect(0, 0, W, H);
          sctx.strokeStyle = sctx.fillStyle = byMoon ? '#03071A' : rgb(sample(SHADOW, p));
          for (const it of items) strokeShape(it.strokes, it.x, yAt(it.d), vx, vy, true, sctx);
          // The phone stands in the same light: its shadow points the same way, short at noon,
          // stretching as the sun drops, and faint by moonlight.
          const mag = Math.hypot(vx, vy) || 1;
          phoneShadow(sctx, vx / mag, vy / mag, phone.h * clamp(0.5 * len, 0.06, 6));
          ctx.globalAlpha = shadowA;
          ctx.drawImage(shadowCanvas, 0, 0, W, H);
          ctx.globalAlpha = 1;
        }
        // Wires between pole tops, sagging a little.
        const poles = items.filter((it) => it.pole);
        ctx.strokeStyle = rgb(sample(OBJ, p), 0.7);
        ctx.lineWidth = Math.max(0.6, 0.18 * u);
        for (let i = 1; i < poles.length; i++) {
          const a = poles[i - 1], b = poles[i];
          const ha = 24 * u * sAt(a.d) * 0.9, hb = 24 * u * sAt(b.d) * 0.9;
          const ax = a.x, ay = yAt(a.d) - ha, bx = b.x, by = yAt(b.d) - hb;
          ctx.beginPath(); ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + 1.5 * u * sAt(b.d), bx, by);
          ctx.stroke();
        }
        ctx.strokeStyle = rgb(sample(OBJ, p));
        for (const it of items) strokeShape(it.strokes, it.x, yAt(it.d), 0, 0, false);

        // Heat shimmer: wavering bands rising off the ground at noon, and a mirage on the road.
        const heat = 1 - seg(p, 0.24, 0.4);
        if (heat > 0 && t) {
          ctx.lineWidth = 0.7 * u;
          for (let k = 0; k < 8; k++) {
            const f = 1 - (((k / 8) + t * 0.00009) % 1);
            const y = y0 + f * (H - y0) * 0.9 + u;
            ctx.strokeStyle = `rgba(255,236,205,${(0.075 * heat * Math.sin(Math.PI * f)).toFixed(3)})`;
            ctx.beginPath();
            for (let x = -10; x <= W + 16; x += 16) {
              const yy = y + Math.sin(x * 0.028 + t * 0.0045 + k * 1.9) * 1.2 * u * (0.5 + f);
              x < 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
            }
            ctx.stroke();
          }
          const mw = W * 0.05 * (1 + 0.15 * Math.sin(t * 0.003));
          ctx.fillStyle = `rgba(255,214,160,${(0.45 * heat).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(cx, yAt(0.05), mw, 0.45 * u, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      },
    };
  }

  const section = document.getElementById('sky');
  if (!section) return;
  Lab.chapter({
    section,
    sky: SKY,
    panels: [0.14, 0.55, 0.92],
    scene: skyScene,
  });
})();


/* Air chapter: fog -> wind -> freezing.
 * Fog covers the visitor's glass, the phone included; a cursor or finger wipes it clear, and over
 * the phone that reveals the real screen beneath a fogged copy. Then the wind blows the fog off and
 * gusts leaves and flakes across the storm. Last, frost creeps in from the edges, and a tap throws
 * a snowball that splats on the glass and slowly slides and melts away (8 at most). */
(() => {
  'use strict';
  const { clamp, seg, ease, smooth, lerp, rand, ramp, fitCanvas } = Lab;

  // Stage 1 (0..1/3) fog, stage 2 (1/3..2/3) wind, stage 3 (2/3..1) freezing.
  const SKY = ramp([[0, '#7A929C'], [0.28, '#768E99'], [0.40, '#2C4458'], [0.62, '#2E4A62'], [0.72, '#8DB4D4'], [1, '#A9CBE6']]);
  const MAX_SPLATS = 8;
  const FOG_CELL = 12; // px per cell of the wiped-clear grid
  const FOG_RETURN = 1 / 14; // the fog fills back in over about 14 s

  const loadImage = (src) => { const i = new Image(); i.decoding = 'async'; i.src = src; return i; };
  if (!document.getElementById('air')) return;
  const fogged = loadImage('assets/img/air/screen-fog-fogged.webp');
  const leaves = loadImage('assets/img/air/leaves.webp');
  const LEAF_CELL = 64, LEAF_COUNT = 8;

  // A snowball splat, drawn once per variant: a lumpy white blob with a shaded side and a highlight.
  function makeSplat(S, seed) {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d'), R = S * 0.3, m = S / 2;
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#F6FAFF';
    g.beginPath(); g.arc(m, m, R, 0, Math.PI * 2); g.fill();
    const lumps = 11 + Math.floor(rnd() * 5);
    for (let i = 0; i < lumps; i++) {
      const a = (i / lumps) * Math.PI * 2 + rnd() * 0.4, d = R * (0.7 + rnd() * 0.45), r = R * (0.18 + rnd() * 0.22);
      g.beginPath(); g.arc(m + Math.cos(a) * d, m + Math.sin(a) * d, r, 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < 9; i++) { // flung bits
      const a = rnd() * Math.PI * 2, d = R * (1.25 + rnd() * 0.5), r = R * (0.05 + rnd() * 0.08);
      g.beginPath(); g.arc(m + Math.cos(a) * d, m + Math.sin(a) * d, r, 0, Math.PI * 2); g.fill();
    }
    g.globalCompositeOperation = 'source-atop';
    const shade = g.createRadialGradient(m - R * 0.4, m - R * 0.5, R * 0.2, m, m, R * 1.6);
    shade.addColorStop(0, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(120,160,200,0.45)');
    g.fillStyle = shade;
    g.fillRect(0, 0, S, S);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath(); g.ellipse(m - R * 0.35, m - R * 0.4, R * 0.28, R * 0.16, -0.5, 0, Math.PI * 2); g.fill();
    return c;
  }
  const SPLATS = [makeSplat(160, 7), makeSplat(160, 1234), makeSplat(160, 98765)];

  function airScene(view) {
    const glass = view.$('.glass');
    const gusts = view.$('.gusts');
    const wind = view.$('.wind');
    const tree = view.$('.wind-tree');
    const screen = view.$('.screen');
    let gctx = glass.getContext('2d'), pctx = gusts.getContext('2d');
    let W = 0, H = 0, u = 1;
    const fogTex = document.createElement('canvas');
    const mask = document.createElement('canvas');
    let mctx = null, maskData = null, clear = null, cols = 0, rows = 0, clearing = false;
    const frost = document.createElement('canvas'), frostLayer = document.createElement('canvas');
    let frostK = -1;
    let flakes = [], leafs = [];
    let splats = [], thrown = false, s = -1;
    let windOn = -1;

    // ---- fog -------------------------------------------------------------------------------
    function buildFog() {
      const c = fitCanvas(fogTex, W, H, 0.6e6); // soft anyway: a low resolution is enough
      c.clearRect(0, 0, W, H);
      c.fillStyle = 'rgba(228,233,228,0.9)';
      c.fillRect(0, 0, W, H);
      for (let i = 0; i < 46; i++) { // a little texture: lighter and darker drifts
        const x = Math.random() * W, y = Math.random() * H, r = rand(0.12, 0.35) * Math.max(W, H);
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        const light = Math.random() < 0.6;
        g.addColorStop(0, light ? 'rgba(250,252,248,0.28)' : 'rgba(170,184,176,0.18)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // Over the phone, a fogged copy of its screen, so wiping there reveals the real one.
      if (fogged.complete && fogged.naturalWidth) {
        const r = view.rectOf(screen);
        const rad = parseFloat(getComputedStyle(screen).borderTopLeftRadius) || 0;
        const k = Math.max(r.w / fogged.naturalWidth, r.h / fogged.naturalHeight);
        const iw = fogged.naturalWidth * k, ih = fogged.naturalHeight * k;
        c.save();
        c.beginPath();
        c.roundRect(r.l, r.t, r.w, r.h, rad);
        c.clip();
        c.drawImage(fogged, r.l + (r.w - iw) / 2, r.t, iw, ih);
        c.fillStyle = 'rgba(228,233,228,0.35)';
        c.fillRect(r.l, r.t, r.w, r.h);
        c.restore();
      }
    }

    function wipeFog(x0, y0, x1, y1, r) {
      const R = r * 1.7, sx = x1 - x0, sy = y1 - y0, len2 = sx * sx + sy * sy || 1;
      const c0 = Math.max(0, Math.floor((Math.min(x0, x1) - R) / FOG_CELL)), c1 = Math.min(cols - 1, Math.ceil((Math.max(x0, x1) + R) / FOG_CELL));
      const r0 = Math.max(0, Math.floor((Math.min(y0, y1) - R) / FOG_CELL)), r1 = Math.min(rows - 1, Math.ceil((Math.max(y0, y1) + R) / FOG_CELL));
      for (let gy = r0; gy <= r1; gy++) {
        for (let gx = c0; gx <= c1; gx++) {
          const px = (gx + 0.5) * FOG_CELL, py = (gy + 0.5) * FOG_CELL;
          const t = clamp(((px - x0) * sx + (py - y0) * sy) / len2);
          const d = Math.hypot(px - (x0 + sx * t), py - (y0 + sy * t)) / R;
          if (d < 1) {
            const k = gx + gy * cols, v = 1 - smooth(d);
            if (v > clear[k]) { clear[k] = v; clearing = true; }
          }
        }
      }
    }

    function drawFog(alpha, drift, dt) {
      if (dt && clearing) { // the fog slowly returns
        let any = false;
        for (let k = 0; k < clear.length; k++) {
          if (clear[k] > 0) { clear[k] = Math.max(0, clear[k] - dt * FOG_RETURN); any = true; }
        }
        clearing = any;
      }
      gctx.globalAlpha = alpha;
      gctx.drawImage(fogTex, drift, 0, W, H);
      gctx.globalAlpha = 1;
      if (clearing || view.isStatic) {
        const d = maskData.data;
        for (let k = 0; k < clear.length; k++) d[k * 4 + 3] = clear[k] * 255;
        mctx.putImageData(maskData, 0, 0);
        gctx.globalCompositeOperation = 'destination-out';
        gctx.imageSmoothingEnabled = true;
        gctx.drawImage(mask, 0, 0, cols * FOG_CELL, rows * FOG_CELL);
        gctx.globalCompositeOperation = 'source-over';
      }
    }

    // ---- frost -----------------------------------------------------------------------------
    function buildFrost() {
      const c = fitCanvas(frost, W, H, 1.2e6);
      fitCanvas(frostLayer, W, H, 1.2e6);
      frostK = -1;
      const m = Math.min(W, H), edge = m * 0.16;
      for (const [x0, y0, x1, y1] of [[0, 0, edge, 0], [W, 0, W - edge, 0], [0, 0, 0, edge], [0, H, 0, H - edge]]) {
        const g = c.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, 'rgba(240,248,255,0.48)');
        g.addColorStop(1, 'rgba(240,248,255,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
      }
      // Ice ferns: random walks inward from the edges, branching as they go.
      c.strokeStyle = 'rgba(255,255,255,0.5)';
      c.lineCap = 'round';
      const fern = (x, y, a, len, depth) => {
        c.lineWidth = Math.max(0.6, 1.4 - depth * 0.35);
        c.beginPath(); c.moveTo(x, y);
        const steps = Math.ceil(len / 6);
        for (let i = 0; i < steps; i++) {
          a += rand(-0.25, 0.25);
          x += Math.cos(a) * 6; y += Math.sin(a) * 6;
          c.lineTo(x, y);
          if (depth < 2 && Math.random() < 0.28) {
            c.stroke();
            fern(x, y, a + (Math.random() < 0.5 ? -1 : 1) * rand(0.7, 1.1), len * rand(0.25, 0.45), depth + 1);
            c.lineWidth = Math.max(0.6, 1.4 - depth * 0.35);
            c.beginPath(); c.moveTo(x, y);
          }
        }
        c.stroke();
      };
      const n = Math.round((W + H) / 26);
      for (let i = 0; i < n; i++) {
        const side = Math.floor(Math.random() * 4);
        const x = side === 1 ? W : side === 3 ? 0 : Math.random() * W;
        const y = side === 0 ? 0 : side === 2 ? H : Math.random() * H;
        const inward = [Math.PI / 2, Math.PI, -Math.PI / 2, 0][side];
        fern(x, y, inward + rand(-0.6, 0.6), m * rand(0.06, 0.2), 0);
      }
    }

    // Frost reaches inward from the edges as k goes 0..1: an elliptical window, feathered.
    function drawFrost(k, alpha) {
      if (k <= 0) return;
      if (Math.abs(k - frostK) > 0.002) {
        frostK = k;
        const c = frostLayer.getContext('2d');
        c.globalCompositeOperation = 'source-over';
        c.clearRect(0, 0, W, H);
        c.drawImage(frost, 0, 0, W, H);
        c.globalCompositeOperation = 'destination-in';
        c.save();
        c.translate(W / 2, H / 2);
        c.scale(W / 2 * Math.SQRT2, H / 2 * Math.SQRT2); // unit circle reaches the corners
        const inner = lerp(1.02, 0.6, k);
        const g = c.createRadialGradient(0, 0, inner, 0, 0, Math.min(1.05, inner + 0.22));
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        c.fillStyle = g;
        c.fillRect(-1, -1, 2, 2);
        c.restore();
        c.globalCompositeOperation = 'source-over';
      }
      gctx.globalAlpha = alpha;
      gctx.drawImage(frostLayer, 0, 0, W, H);
      gctx.globalAlpha = 1;
    }

    // ---- snowballs -------------------------------------------------------------------------
    function throwAt(x, y, now) {
      if (splats.length >= MAX_SPLATS) splats.shift();
      splats.push({ x, y, t0: now, v: 0, size: rand(0.85, 1.2) * clamp(14 * u, 46, 84), rot: rand(0, Math.PI * 2), img: SPLATS[splats.length % SPLATS.length], fx: W * rand(0.35, 0.65) });
      thrown = true;
    }

    function drawSplats(now, dt, alpha) {
      for (let i = 0; i < splats.length; i++) {
        const sp = splats[i], age = (now - sp.t0) / 1000;
        if (age < 0.24) { // in flight: from below, growing as it nears the glass
          const k = ease(age / 0.24);
          const bx = lerp(sp.fx, sp.x, k), by = lerp(H + 30, sp.y, k) - Math.sin(k * Math.PI) * H * 0.12;
          const br = lerp(0.12, 0.3, k) * sp.size;
          gctx.globalAlpha = alpha;
          gctx.drawImage(sp.img, bx - br * 2.4, by - br * 2.4, br * 4.8, br * 4.8);
          continue;
        }
        const hit = age - 0.24;
        const pop = hit < 0.12 ? lerp(0.65, 1.06, hit / 0.12) : hit < 0.24 ? lerp(1.06, 1, (hit - 0.12) / 0.12) : 1;
        if (hit > 1.4 && dt) { // then it slides, slowly at first
          sp.v = Math.min(sp.v + dt * 6 * u, 16 * u);
          sp.y += sp.v * dt;
        }
        const melt = seg(hit, 3.5, 9);
        if (melt >= 1) { splats.splice(i--, 1); continue; }
        const sz = sp.size * pop * 2.4;
        gctx.globalAlpha = alpha * (1 - melt);
        gctx.save();
        gctx.translate(sp.x, sp.y);
        gctx.rotate(sp.rot);
        gctx.scale(1 - 0.2 * melt, 1 + 0.25 * melt);
        gctx.drawImage(sp.img, -sz / 2, -sz / 2, sz, sz);
        gctx.restore();
      }
      gctx.globalAlpha = 1;
    }

    // ---- gusts: leaves and flakes ------------------------------------------------------------
    function seedParticles() {
      const area = (W * H) / (400 * 800);
      flakes = [];
      for (let i = 0, n = Math.round(clamp(90 * area, 60, 420)); i < n; i++) {
        flakes.push({ x: Math.random() * W, y: Math.random() * H, r: rand(0.8, 2.6), v: rand(0.6, 1.3), ph: rand(0, 6.3) });
      }
      leafs = [];
      for (let i = 0, n = Math.round(clamp(14 * area, 12, 40)); i < n; i++) {
        leafs.push({ x: Math.random() * W, y: Math.random() * H, s: rand(14, 30) * (u / 4 + 0.5), v: rand(0.7, 1.3), rot: rand(0, 6.3), spin: rand(-4, 4), cell: i % LEAF_COUNT, ph: rand(0, 6.3) });
      }
    }

    function drawGusts(p, t, dt) {
      const leafK = seg(p, 0.3, 0.4) * (1 - seg(p, 0.62, 0.72));
      const flakeK = seg(p, 0.32, 0.45);
      pctx.clearRect(0, 0, W, H);
      if (leafK <= 0 && flakeK <= 0) return 0;
      // Gusting: two slow waves multiplied, so the wind surges and lulls unevenly.
      const gust = 0.5 + 0.5 * Math.sin(t * 0.0011) * Math.sin(t * 0.00073 + 1.3);
      const storm = 1 - seg(p, 0.62, 0.76) * 0.8; // the wind dies down as it freezes
      const k = H / 800;
      const vx = (160 + 420 * gust) * storm * k, vy = (70 + 90 * gust) * k * (0.6 + 0.4 * storm);
      if (flakeK > 0) {
        pctx.fillStyle = 'rgba(244,249,255,0.85)';
        pctx.beginPath();
        const n = Math.round(flakes.length * flakeK);
        for (let i = 0; i < n; i++) {
          const f = flakes[i];
          if (dt) {
            f.x += (vx * f.v + Math.sin(t * 0.002 + f.ph) * 20 * k) * dt;
            f.y += (vy * f.v + 25 * k) * dt;
            if (f.x > W + 10) { f.x = -10; f.y = Math.random() * H; }
            if (f.y > H + 10) { f.y = -10; f.x = Math.random() * W; }
          }
          pctx.moveTo(f.x + f.r, f.y);
          pctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        }
        pctx.fill();
      }
      if (leafK > 0 && leaves.complete && leaves.naturalWidth) {
        const n = Math.round(leafs.length * leafK);
        for (let i = 0; i < n; i++) {
          const l = leafs[i];
          if (dt) {
            l.x += vx * 1.15 * l.v * dt;
            l.y += (vy * l.v + Math.sin(t * 0.003 + l.ph) * 60 * k) * dt;
            l.rot += l.spin * (0.5 + gust) * dt;
            if (l.x > W + 40) { l.x = -40; l.y = Math.random() * H * 0.8; }
            if (l.y > H + 40) { l.y = -40; l.x = Math.random() * W; }
          }
          pctx.save();
          pctx.translate(l.x, l.y);
          pctx.rotate(l.rot);
          pctx.scale(1, 0.55 + 0.45 * Math.abs(Math.sin(t * 0.004 + l.ph))); // tumbling
          pctx.drawImage(leaves, l.cell * LEAF_CELL, 0, LEAF_CELL, LEAF_CELL, -l.s / 2, -l.s / 2, l.s, l.s);
          pctx.restore();
        }
      }
      return gust;
    }

    fogged.addEventListener('load', () => { if (W) buildFog(); });

    return {
      resize(w, h) {
        W = w; H = h;
        u = Math.min(W, H) / 100;
        gctx = fitCanvas(glass, W, H);
        pctx = fitCanvas(gusts, W, H);
        cols = Math.ceil(W / FOG_CELL); rows = Math.ceil(H / FOG_CELL);
        mask.width = cols; mask.height = rows;
        mctx = mask.getContext('2d');
        maskData = mctx.createImageData(cols, rows);
        clear = new Float32Array(cols * rows);
        buildFog();
        buildFrost();
        seedParticles();
        if (view.isStatic) {
          // A still picture of a wipe across the fog, and one splat on the frost.
          wipeFog(W * 0.12, H * 0.42, W * 0.88, H * 0.3, 30);
          splats = [{ x: W * 0.7, y: H * 0.3, t0: -5000, v: 0, size: clamp(14 * u, 46, 84), rot: 0.6, img: SPLATS[0], fx: 0 }];
        }
      },

      stage(next) { s = next; },

      frame({ p, now, t, dt, released, isStatic }) {
        gctx.clearRect(0, 0, W, H);
        const fade = 1 - seg(released, 0, H * 0.35);

        // Wind backdrop: in with the wind, out as it freezes; the tree bends with the gusts.
        const windK = seg(p, 0.3, 0.42) * (1 - seg(p, 0.62, 0.72));
        if (windK !== windOn) { windOn = windK; wind.style.opacity = windK.toFixed(3); }
        const gust = drawGusts(p, t, dt);
        if (windK > 0) tree.style.transform = `rotate(${(-1.5 - 4.5 * gust * windK).toFixed(2)}deg)`;

        // Fog, blown off to the right as the wind arrives.
        const fogA = 1 - seg(p, 0.28, 0.4);
        if (fogA > 0) drawFog(fogA * fade, seg(p, 0.27, 0.4) * W * 0.7, dt);

        // Frost creeping in from the edges.
        drawFrost(ease(seg(p, 0.68, 0.95)), fade);

        // Snowballs stay on the glass until they melt, whatever the stage. (A still panel shows
        // its one splat only in the freezing panel.)
        if (splats.length && (!isStatic || s === 2)) drawSplats(isStatic ? 0 : now, dt, fade);
      },

      wipe(x0, y0, x1, y1, r) { wipeFog(x0, y0, x1, y1, r); },

      tap(x, y) { if (s === 2) throwAt(x, y, performance.now()); },

      hint: (st) => st === 2 && !thrown,
    };
  }

  const section = document.getElementById('air');
  if (!section) return;
  const views = Lab.chapter({
    section,
    sky: SKY,
    panels: [0.12, 0.5, 0.92],
    scene: airScene,
  });
  // The freezing stage's hint names the gesture for the device in hand.
  const label = matchMedia('(pointer: coarse)').matches ? 'Tap to throw' : 'Click to throw';
  for (const v of views) if (v.hintEl) v.hintEl.textContent = label;
})();



/* Hero: a flat blue poster. The sun starts behind Nimbi at the upper left, as in the logo, and
 * swings over to the right as the page scrolls; every long hard shadow (the headline's, the
 * button's, Nimbi's and the phone's) swings with it. The hero isn't pinned: the loop only
 * reads how far it has scrolled away.
 *
 * Shadows: the casters are drawn once, opaque, into a base canvas (on resize and when the font
 * arrives). Each time the light moves, the base is swept along the light by drawing the canvas onto
 * itself shifted 1, 2, 4, 8... px: a dozen draws make a shadow two thousand px long. */
(() => {
  'use strict';
  const { clamp, smooth, lerp, fitCanvas, DPR, reduce } = Lab;
  const hero = document.querySelector('.hero');
  if (!hero) return;
  const canvas = hero.querySelector('.hero-sky');
  const art = hero.querySelector('.hero-art');
  const phone = hero.querySelector('.hero-phone');
  const nimbi = hero.querySelector('.hero-nimbi');
  const pill = hero.querySelector('.pill');
  const words = [...hero.querySelectorAll('.cast span')];

  const BLUE = '#2E6FAE', SUN = '#FDDE74', SHADOW = '#0F1F3B', SHADOW_A = 0.34;

  const base = document.createElement('canvas'), sweep = document.createElement('canvas');
  let ctx = null, bctx = null, sctx = null, fade = null;
  let W = 0, H = 0, sScale = 1, sun = { x: 0, y: 0, R: 1, r: 1 }, lastTheta = NaN;

  const boxOf = (el) => {
    const h = hero.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { l: r.left - h.left, t: r.top - h.top, w: r.width, h: r.height };
  };

  /** The casters, opaque, in hero coordinates. */
  function drawCasters() {
    const g = bctx;
    g.setTransform(sScale, 0, 0, sScale, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#000';
    // Headline, word by word, where the page laid each one out.
    for (const el of words) {
      const cs = getComputedStyle(el), b = boxOf(el);
      g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      g.textBaseline = 'alphabetic';
      if ('letterSpacing' in g) g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
      const text = cs.textTransform === 'uppercase' ? el.textContent.toUpperCase() : el.textContent;
      // The baseline where the page put it: the font's ascent plus descent sits centred in the box
      // (an inline-block word's box is its line height, which here is less than the font's).
      const m = g.measureText(text), fs = parseFloat(cs.fontSize);
      const asc = m.fontBoundingBoxAscent || fs * 0.9, desc = m.fontBoundingBoxDescent || fs * 0.25;
      g.fillText(text, b.l, b.t + (b.h - asc - desc) / 2 + asc);
    }
    if (pill) {
      const b = boxOf(pill);
      g.beginPath(); g.roundRect(b.l, b.t, b.w, b.h, b.h / 2); g.fill();
    }
    // The phone and Nimbi: their own pictures, by their alpha.
    for (const img of [phone, nimbi]) {
      if (!img.complete || !img.naturalWidth) continue;
      const b = boxOf(img);
      g.drawImage(img, b.l, b.t, b.w, b.h);
    }
    // The sun sits around the phone's centre, behind Nimbi to begin with.
    const a = boxOf(art);
    sun = { x: a.l + a.w / 2, y: a.t + a.h / 2, R: a.h * 0.56, r: Math.max(26, a.h * 0.14) };
  }

  function resize() {
    W = hero.clientWidth; H = hero.clientHeight;
    if (!W || !H) return;
    ctx = fitCanvas(canvas, W, H);
    // The shadow canvases stay under about 1 MP: a dozen full draws each time the light moves.
    sScale = Math.min(DPR, Math.sqrt(1e6 / (W * H)));
    for (const c of [base, sweep]) { c.width = Math.round(W * sScale); c.height = Math.round(H * sScale); }
    bctx = base.getContext('2d');
    sctx = sweep.getContext('2d');
    fade = sctx.createLinearGradient(0, sweep.height * 0.7, 0, sweep.height);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    drawCasters();
    lastTheta = NaN;
    paint(progress());
  }

  const progress = () => (reduce.matches ? 0 : clamp(-hero.getBoundingClientRect().top / Math.max(1, hero.offsetHeight)));

  function paint(p) {
    if (!ctx) return;
    // Shadow direction: 45 degrees down-right at the top of the page, swinging to down-left.
    const theta = (45 + 95 * smooth(clamp(p / 0.55))) * Math.PI / 180;
    if (Math.abs(theta - lastTheta) < 0.0006) return;
    lastTheta = theta;
    const dx = Math.cos(theta), dy = Math.sin(theta);

    // Sweep the casters along the light.
    const g = sctx, cw = sweep.width, ch = sweep.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.drawImage(base, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.imageSmoothingEnabled = false;
    const reach = Math.hypot(cw, ch);
    for (let step = 1; step < reach; step *= 2) g.drawImage(sweep, dx * step, dy * step);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = SHADOW;
    g.fillRect(0, 0, cw, ch);
    // The Water chapter below opens on the same blue: the shadows thin out before the hero ends.
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = fade;
    g.fillRect(0, ch * 0.7, cw, ch * 0.3);
    g.globalCompositeOperation = 'source-over';

    // The poster: blue, the sun, the shadows.
    ctx.fillStyle = BLUE;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = SUN;
    ctx.beginPath();
    ctx.arc(sun.x - dx * sun.R, sun.y - dy * sun.R, sun.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = SHADOW_A;
    ctx.drawImage(sweep, 0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  // Frame timing, only with #perf in the URL.
  const perf = location.hash === '#perf' ? ((window.__labPerf = window.__labPerf || {}).hero = { frames: 0, ms: 0, maxMs: 0 }) : null;
  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const t0 = perf ? performance.now() : 0;
    paint(progress());
    if (perf) { const ms = performance.now() - t0; perf.frames++; perf.ms += ms; perf.maxMs = Math.max(perf.maxMs, ms); }
  };
  if (!reduce.matches) {
    new IntersectionObserver((entries) => {
      if (entries[entries.length - 1].isIntersecting) { if (!raf) raf = requestAnimationFrame(frame); }
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }).observe(hero);
  }

  new ResizeObserver(resize).observe(hero);
  // The casters change shape when the font or Nimbi arrive.
  const recast = () => { if (bctx) { drawCasters(); lastTheta = NaN; paint(progress()); } };
  if (document.fonts) document.fonts.ready.then(recast);
  nimbi.addEventListener('load', recast);
  phone.addEventListener('load', recast);
})();

/* Bridges between the chapters: not pinned. Each draws on its own canvas from how far it has
 * scrolled through the screen (p: 0 as it enters at the bottom, 1 as it leaves at the top), plus a
 * little idle motion in time. The loop runs only while a bridge is on screen. Reduced motion: one
 * still frame. */
(() => {
  'use strict';
  const { clamp, seg, ease, smooth, lerp, rand, fitCanvas, reduce } = Lab;
  const TAU = Math.PI * 2;

  // The water chapter's poster cloud, as a path in a 240 x 110 box.
  const CLOUD = new Path2D();
  for (const [x, y, r] of [[70, 62, 34], [118, 46, 44], [172, 64, 32]]) { CLOUD.moveTo(x + r, y); CLOUD.arc(x, y, r, 0, TAU); }
  CLOUD.roundRect(34, 62, 176, 40, 20);
  function cloud(ctx, x, y, w, body, shade, alpha = 1) {
    const s = w / 240;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.fillStyle = shade; ctx.translate(9, 11); ctx.fill(CLOUD);
    ctx.fillStyle = body; ctx.translate(-9, -11); ctx.fill(CLOUD);
    ctx.restore();
  }

  function stars(n, y0, y1) {
    return Array.from({ length: n }, () => ({ x: Math.random(), y: rand(y0, y1), r: rand(0.6, 1.7), ph: rand(0, TAU), sp: rand(1, 2.6) }));
  }
  function drawStars(ctx, list, W, H, alpha, t, weight) {
    if (alpha <= 0.01) return;
    ctx.fillStyle = '#F3EAD3';
    for (const s of list) {
      const a = alpha * (0.55 + 0.45 * Math.sin(t * s.sp + s.ph)) * (weight ? weight(s.y) : 1);
      if (a <= 0.02) continue;
      ctx.globalAlpha = a;
      ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---- The storm passes: light breaks through. Sun shafts come through the parting clouds, the
  // clouds catch a rim of sun, and a rainbow is drawn across the sky by a front of light: a soft
  // prismatic bow (added, like light, onto the sky), a faint reversed secondary bow, the sky brighter
  // inside the bow, the feet lost in mist. Drops falling through the bow light up in its colours. ----
  function storm() {
    const N = 150, rx = new Float32Array(N), ry = new Float32Array(N), rl = new Float32Array(N), rv = new Float32Array(N);
    const CLOUDS = [
      { x: 0.04, y: -0.02, w: 0.44, dir: -1 }, { x: 0.52, y: -0.05, w: 0.52, dir: 1 },
      { x: 0.24, y: 0.12, w: 0.34, dir: -1 }, { x: 0.66, y: 0.15, w: 0.36, dir: 1 },
    ];
    // Inside to outside, as in a primary bow.
    const SPECTRUM = [[138, 92, 255], [74, 139, 255], [63, 208, 224], [95, 224, 138], [255, 227, 106], [255, 154, 60], [255, 74, 58]];
    const SHAFTS = [{ a: 0.95, w: 0.05, ph: 0 }, { a: 1.08, w: 0.035, ph: 1.7 }, { a: 1.2, w: 0.06, ph: 3.1 }, { a: 1.33, w: 0.03, ph: 4.4 }, { a: 1.45, w: 0.045, ph: 5.6 }];
    const SPRITE_SCALE = 0.5;
    let bow = null, mask = null, glint = null, sky = null, geo = null;

    const glow = (r, g, b) => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, `rgba(${r},${g},${b},1)`); gr.addColorStop(0.25, `rgba(${r},${g},${b},0.45)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
      x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
      return c;
    };

    /** The bow, once per size, at half resolution (it is all soft light). */
    function buildBow(W, H) {
      const cx = W / 2, cy = H * 0.64, R = Math.min(W * 0.46, H * 0.5), bw = R * 0.2, r0 = R - bw;
      const R2 = R * 1.34, bw2 = bw * 1.35;
      geo = { cx, cy, R, r0, bw };
      const sw = Math.ceil(W * SPRITE_SCALE), sh = Math.ceil(cy * SPRITE_SCALE) + 2;
      bow = bow || document.createElement('canvas'); bow.width = sw; bow.height = sh;
      mask = mask || document.createElement('canvas'); mask.width = sw; mask.height = sh;
      const g = bow.getContext('2d');
      g.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0);
      const outer = R2 + bw2;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, outer);
      const at = (r) => clamp(r / outer);
      // Brighter sky inside the bow, dark (nothing added) between the bows.
      gr.addColorStop(0, 'rgba(255, 236, 214, 0.03)');
      gr.addColorStop(at(r0 * 0.9), 'rgba(255, 236, 214, 0.1)');
      // Primary: violet inside to red outside, each colour's strength rising and falling across the band.
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps, f = u * (SPECTRUM.length - 1), j = Math.min(SPECTRUM.length - 2, Math.floor(f)), m = f - j;
        const c = SPECTRUM[j].map((v, k) => Math.round(v + (SPECTRUM[j + 1][k] - v) * m));
        const a = 0.62 * Math.pow(Math.sin(Math.PI * u), 0.8);
        gr.addColorStop(at(r0 + bw * u), `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`);
      }
      // Secondary: fainter, wider, colours reversed.
      gr.addColorStop(at(R2 - 1), 'rgba(0,0,0,0)');
      for (let i = 0; i <= steps; i++) {
        const u = i / steps, f = (1 - u) * (SPECTRUM.length - 1), j = Math.min(SPECTRUM.length - 2, Math.floor(f)), m = f - j;
        const c = SPECTRUM[j].map((v, k) => Math.round(v + (SPECTRUM[j + 1][k] - v) * m));
        const a = 0.2 * Math.sin(Math.PI * u);
        gr.addColorStop(at(R2 + bw2 * u), `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`);
      }
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.clearRect(0, 0, W, cy + 4);
      g.fillStyle = gr;
      g.fillRect(0, 0, W, cy + 4);
      // The feet fade into the mist above the horizon line.
      g.globalCompositeOperation = 'destination-out';
      const fade = g.createLinearGradient(0, cy - R * 0.55, 0, cy);
      fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,1)');
      g.fillStyle = fade;
      g.fillRect(0, cy - R * 0.55, W, R * 0.55 + 4);
      g.globalCompositeOperation = 'source-over';
    }

    return {
      still: 0.66,
      resize(W, H, ctx) {
        for (let i = 0; i < N; i++) { rx[i] = rand(-0.1, 1.05) * W; ry[i] = rand(0, H); rl[i] = rand(14, 26); rv[i] = rand(700, 1000); }
        sky = ctx.createLinearGradient(0, 0, 0, H);
        sky.addColorStop(0, '#0A1730'); sky.addColorStop(1, '#E8622B');
        glint = glint || glow(255, 246, 228);
        buildBow(W, H);
      },
      frame(ctx, p, t, dt, W, H) {
        const { cx, cy, R, r0, bw } = geo;
        const part = ease(seg(p, 0.08, 0.72));
        const light = smooth(seg(p, 0.16, 0.55)) * (1 - 0.4 * seg(p, 0.85, 1));
        const k = smooth(seg(p, 0.3, 0.7)); // how much of the bow the light has drawn

        // The sky itself, so light can be added to it.
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'lighter';

        // Sun shafts from high on the left, through the gaps: feathered (a wide faint pass under a
        // narrow one) and gone before the bottom edge, where the next chapter begins.
        if (light > 0.01) {
          const ox = -W * 0.12, oy = -H * 0.45;
          for (const sh of SHAFTS) {
            const a = sh.a + Math.sin(t * 0.18 + sh.ph) * 0.025 - part * 0.06;
            const ex = Math.cos(a), ey = Math.sin(a);
            const len = (H * 0.86 - oy) / ey; // reaches 86% down the bridge, no further
            const gr = ctx.createLinearGradient(ox, oy, ox + ex * len, oy + ey * len);
            gr.addColorStop(0.25, 'rgba(255, 214, 150, 0)');
            gr.addColorStop(0.55, 'rgba(255, 214, 150, 1)');
            gr.addColorStop(1, 'rgba(255, 214, 150, 0)');
            ctx.fillStyle = gr;
            const w0 = sh.w * (0.8 + 0.2 * Math.sin(t * 0.5 + sh.ph));
            for (const [wm, am] of [[2.2, 0.05], [1.3, 0.07], [0.6, 0.08]]) {
              const w = w0 * wm;
              ctx.globalAlpha = am * light;
              ctx.beginPath();
              ctx.moveTo(ox, oy);
              ctx.lineTo(ox + Math.cos(a - w) * len * 1.02, oy + Math.sin(a - w) * len * 1.02);
              ctx.lineTo(ox + Math.cos(a + w) * len * 1.02, oy + Math.sin(a + w) * len * 1.02);
              ctx.closePath();
              ctx.fill();
            }
          }
          ctx.globalAlpha = 1;
        }

        // The bow, drawn from its left foot over the top by a front of light.
        if (k > 0.001) {
          let src = bow;
          if (k < 0.999 && typeof ctx.createConicGradient === 'function') {
            const m = mask.getContext('2d');
            m.globalCompositeOperation = 'copy';
            m.drawImage(bow, 0, 0);
            m.globalCompositeOperation = 'destination-in';
            const cg = m.createConicGradient(Math.PI, cx * SPRITE_SCALE, cy * SPRITE_SCALE);
            const edge = k * 0.5;
            cg.addColorStop(0, 'rgba(0,0,0,1)');
            cg.addColorStop(Math.max(0, edge - 0.05), 'rgba(0,0,0,1)');
            cg.addColorStop(edge, 'rgba(0,0,0,0)');
            cg.addColorStop(1, 'rgba(0,0,0,0)');
            m.fillStyle = cg;
            m.fillRect(0, 0, mask.width, mask.height);
            m.globalCompositeOperation = 'source-over';
            src = mask;
          }
          ctx.globalAlpha = (0.55 + 0.45 * light) * (0.92 + 0.08 * Math.sin(t * 1.3));
          ctx.drawImage(src, 0, 0, src.width / SPRITE_SCALE, src.height / SPRITE_SCALE);
          ctx.globalAlpha = 1;

          // A flare at the drawing front; once drawn, a glint that keeps travelling along the bow.
          const rm = r0 + bw * 0.5;
          const spot = (ang, size, alpha) => {
            const x = cx + Math.cos(ang) * rm, y = cy + Math.sin(ang) * rm;
            if (y > cy - R * 0.2) alpha *= clamp((cy - y) / (R * 0.35));
            if (alpha <= 0.01) return;
            ctx.globalAlpha = alpha;
            ctx.drawImage(glint, x - size / 2, y - size / 2, size, size);
          };
          if (k < 0.999) spot(Math.PI + Math.PI * k, bw * 2.6, 0.75 * Math.sin(Math.PI * Math.min(1, k * 1.15)));
          const g = (t * 0.07) % 1;
          spot(Math.PI + Math.PI * g, bw * 2.2, 0.32 * k * Math.sin(Math.PI * g));
          ctx.globalAlpha = 1;
        }
        ctx.globalCompositeOperation = 'source-over';

        // Rain: the last of it; drops passing through the bow light up in its colours.
        const rain = 1 - smooth(seg(p, 0.12, 0.62));
        const n = Math.round(N * rain);
        if (n) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(243, 234, 211, 0.4)';
          ctx.beginPath();
          const lit = [];
          for (let i = 0; i < n; i++) {
            ry[i] += rv[i] * dt; rx[i] += rv[i] * dt * 0.18;
            if (ry[i] > H) { ry[i] = -rl[i]; rx[i] = rand(-0.1, 1.05) * W; }
            const d = Math.hypot(rx[i] - cx, ry[i] - cy), u = (d - r0) / bw;
            // lit only where the bow is drawn: angles from the left foot (pi) round to pi + pi*k
            if (k > 0.05 && ry[i] < cy && u > 0 && u < 1 && Math.atan2(ry[i] - cy, rx[i] - cx) + Math.PI * 2 <= Math.PI * (1 + k)) lit.push(i, u);
            else { ctx.moveTo(rx[i], ry[i]); ctx.lineTo(rx[i] + rl[i] * 0.18, ry[i] + rl[i]); }
          }
          ctx.stroke();
          if (lit.length) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineWidth = 2;
            for (let j = 0; j < lit.length; j += 2) {
              const i = lit[j], c = SPECTRUM[Math.min(SPECTRUM.length - 1, Math.floor(lit[j + 1] * SPECTRUM.length))];
              ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${(0.95 * k).toFixed(2)})`;
              ctx.beginPath(); ctx.moveTo(rx[i], ry[i]); ctx.lineTo(rx[i] + rl[i] * 0.18, ry[i] + rl[i]); ctx.stroke();
            }
            ctx.globalCompositeOperation = 'source-over';
          }
        }

        // Clouds: part to either side; the sun catches their upper-left edges.
        const body = part < 0.5 ? '#2E3A5E' : '#4A5878', shade = part < 0.5 ? '#1B2440' : '#2E3A5E';
        CLOUDS.forEach((c, i) => {
          const w = Math.min(c.w * W, 460), s = w / 240;
          const x = c.x * W + c.dir * part * W * 0.75 + Math.sin(t * 0.3 + i) * 6, y = c.y * H;
          if (light > 0.01) {
            ctx.save();
            ctx.globalAlpha = light * 0.9;
            ctx.translate(x - 4 * s, y - 4 * s); ctx.scale(s, s);
            ctx.fillStyle = '#FFC98A'; ctx.fill(CLOUD);
            ctx.restore();
          }
          cloud(ctx, x, y, w, body, shade, 1);
        });
      },
    };
  }

  // ---- Then the air turns: the night's stars go, wind curls across with leaves, fog rolls in. ----
  function air(el) {
    const turn = el.querySelector('.turn');
    const sky = stars(46, 0.03, 0.5);
    const LINES = Array.from({ length: 6 }, (_, i) => ({ y: 0.2 + i * 0.12 + rand(-0.03, 0.03), ph: rand(0, 1), sp: rand(0.75, 1.15), c: i % 2 ? '#F3EAD3' : '#85D6FC' }));
    const LEAVES = Array.from({ length: 10 }, (_, i) => ({ y: rand(0.2, 0.85), ph: rand(0, 1), sp: rand(0.9, 1.4), sz: rand(0.8, 1.3), c: ['#C9762E', '#E3A33B', '#8FA84A'][i % 3] }));
    let puff = null, lastTurn = '';
    const makePuff = () => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(236, 242, 244, 1)'); gr.addColorStop(1, 'rgba(236, 242, 244, 0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      return c;
    };
    return {
      still: 0.55,
      frame(ctx, p, t, dt, W, H) {
        drawStars(ctx, sky, W, H, 1 - smooth(seg(p, 0.15, 0.6)), t);
        const gust = smooth(seg(p, 0.12, 0.45)) * (1 - 0.45 * seg(p, 0.8, 1));
        const u = clamp(Math.min(W, H) / 500, 0.7, 1.6);

        // Wind: streaks running right and curling up at their heads, like Nimbi's.
        if (gust > 0.01) {
          const L = W * 0.42, span = W + L + 160, kx = TAU / (W * 0.55), A = H * 0.025, r = 16 * u;
          ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 3.2 * u;
          for (const ln of LINES) {
            const head = ((t * W * 0.32 * ln.sp + ln.ph * span + p * W * 1.4) % span) - 80;
            const yAt = (x) => ln.y * H + A * Math.sin(x * kx + t * 1.2 + ln.ph * 9);
            ctx.globalAlpha = gust * 0.85;
            ctx.strokeStyle = ln.c;
            ctx.beginPath();
            for (let x = head - L; x <= head; x += 10) ctx.lineTo(x, yAt(x));
            const hy = yAt(head), cx = head, cy = hy - r;
            for (let s = 0; s <= Math.PI * 1.7; s += 0.25) {
              const rr = r * (1 - s / (Math.PI * 2.6)), a = Math.PI / 2 - s;
              ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
            }
            ctx.stroke();
          }
          // Leaves, tumbling along.
          for (const lf of LEAVES) {
            const span2 = W + 120;
            const x = ((t * W * 0.38 * lf.sp + lf.ph * span2 + p * W * 1.8) % span2) - 60;
            const y = lf.y * H + Math.sin(t * 2.2 + lf.ph * 7) * H * 0.04;
            ctx.save();
            ctx.globalAlpha = gust;
            ctx.translate(x, y); ctx.rotate(t * 3 * lf.sp + lf.ph * 9);
            ctx.fillStyle = lf.c;
            ctx.beginPath(); ctx.ellipse(0, 0, 8 * u * lf.sz, 3.6 * u * lf.sz, 0, 0, TAU); ctx.fill();
            ctx.restore();
          }
          ctx.globalAlpha = 1;
        }

        // Fog, rolling in low from the right.
        const fog = smooth(seg(p, 0.4, 0.95));
        if (fog > 0.01) {
          puff = puff || makePuff();
          const s = Math.max(W * 0.42, 260);
          ctx.globalAlpha = 0.5 * fog;
          for (let i = 0; i < 8; i++) {
            const x = W * (i / 7) + (1 - fog) * W * 0.5 + Math.sin(t * 0.25 + i) * 18 - s / 2;
            ctx.drawImage(puff, x, H * (0.74 + (i % 3) * 0.07) - s / 2, s, s);
          }
          ctx.globalAlpha = 1;
        }

        // The word itself turns in the gusts.
        if (turn) {
          const deg = -11 * gust * (0.65 + 0.35 * Math.sin(t * 1.7));
          const v = `rotate(${deg.toFixed(2)}deg)`;
          if (v !== lastTurn) { lastTurn = v; turn.style.transform = v; }
        }
      },
    };
  }

  // ---- Clear skies: the last clouds evaporate, the stars come out, a shooting star crosses. ----
  function clear() {
    const sky = stars(80, 0.3, 0.98);
    const CLOUDS = [{ x: 0.06, y: 0.06, w: 0.36, dir: -1 }, { x: 0.6, y: 0.03, w: 0.4, dir: 1 }, { x: 0.34, y: 0.2, w: 0.26, dir: 1 }];
    return {
      still: 0.7,
      frame(ctx, p, t, dt, W, H) {
        const gone = smooth(seg(p, 0.12, 0.55));
        if (gone < 1) {
          CLOUDS.forEach((c, i) => {
            const k = 1 - 0.65 * gone, w = Math.min(c.w * W, 420) * k;
            const x = c.x * W + c.dir * gone * W * 0.12 + (Math.min(c.w * W, 420) - w) / 2 + Math.sin(t * 0.3 + i) * 5;
            cloud(ctx, x, c.y * H + gone * 30, w, '#F6EEDB', '#C8D3DE', 1 - gone);
          });
        }
        drawStars(ctx, sky, W, H, smooth(seg(p, 0.3, 0.75)), t, (y) => seg(y, 0.3, 0.8));
        // One shooting star, crossing as the page scrolls.
        const q = seg(p, 0.5, 0.82);
        if (q > 0 && q < 1) {
          const e = ease(q), hx = lerp(W * 0.12, W * 0.9, e), hy = lerp(H * 0.42, H * 0.7, e);
          const len = Math.min(W * 0.22, 260) * Math.sin(Math.PI * q);
          const dx = W * 0.78, dy = H * 0.28, m = Math.hypot(dx, dy);
          const tx = hx - (dx / m) * len, ty = hy - (dy / m) * len;
          const g = ctx.createLinearGradient(tx, ty, hx, hy);
          g.addColorStop(0, 'rgba(243, 234, 211, 0)'); g.addColorStop(1, 'rgba(243, 234, 211, 0.95)');
          ctx.strokeStyle = g; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
          ctx.fillStyle = '#F3EAD3';
          ctx.beginPath(); ctx.arc(hx, hy, 2.6, 0, TAU); ctx.fill();
        }
      },
    };
  }

  const SCENES = { storm, air, clear };
  const perfAll = location.hash === '#perf' ? (window.__labPerf = window.__labPerf || {}) : null;

  for (const el of document.querySelectorAll('.bridge[data-bridge]')) {
    const make = SCENES[el.dataset.bridge];
    const canvas = el.querySelector('.bridge-fx');
    if (!make || !canvas) continue;
    const scene = make(el);
    const perf = perfAll ? (perfAll['bridge-' + el.dataset.bridge] = { frames: 0, ms: 0, maxMs: 0 }) : null;
    let ctx = null, W = 0, H = 0, last = 0, raf = 0;
    const progress = () => {
      const r = el.getBoundingClientRect(), vh = window.innerHeight;
      return clamp((vh - r.top) / (vh + r.height));
    };
    const draw = (now) => {
      if (!ctx) return;
      const still = reduce.matches;
      const dt = !still && last ? clamp((now - last) / 1000, 0, 0.05) : 0;
      last = now;
      ctx.clearRect(0, 0, W, H);
      scene.frame(ctx, still ? scene.still : progress(), still ? 0 : now / 1000, dt, W, H);
    };
    const resize = () => {
      W = el.clientWidth; H = el.clientHeight;
      if (!W || !H) return;
      ctx = fitCanvas(canvas, W, H, 1.6e6);
      if (scene.resize) scene.resize(W, H, ctx);
      draw(performance.now());
    };
    new ResizeObserver(resize).observe(el);
    if (reduce.matches) continue;
    const frame = (now) => {
      raf = requestAnimationFrame(frame);
      const t0 = perf ? performance.now() : 0;
      draw(now);
      if (perf) { const ms = performance.now() - t0; perf.frames++; perf.ms += ms; perf.maxMs = Math.max(perf.maxMs, ms); }
    };
    new IntersectionObserver((entries) => {
      if (entries[entries.length - 1].isIntersecting) { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }).observe(el);
  }
})();
