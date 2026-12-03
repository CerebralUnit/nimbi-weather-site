/* Lab chapter engine, shared by water, sky and air.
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
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    reduce.addEventListener('change', () => location.reload());

    const setup = (el, isStatic, skyEl) => {
      const view = new View(el, isStatic);
      view.skyEl = skyEl;
      view.scene = makeScene(view);
      return view;
    };
    const size = (view) => {
      view.W = view.stage.clientWidth;
      view.H = view.stage.clientHeight;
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

    // Frame timing, only with #perf in the URL: window.__labPerf holds the sums.
    const perf = location.hash === '#perf' ? (window.__labPerf = { frames: 0, ms: 0, maxMs: 0 }) : null;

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

  window.Lab = { clamp, seg, ease, smooth, lerp, rand, ramp, sample, rgb, stageOf, fitCanvas, DPR, chapter };
})();
