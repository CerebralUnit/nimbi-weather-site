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
  const fogged = loadImage('img/screen-fog-fogged.webp');
  const leaves = loadImage('img/leaves.webp');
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

  const views = Lab.chapter({
    section: document.querySelector('.chapter'),
    sky: SKY,
    panels: [0.12, 0.5, 0.92],
    scene: airScene,
  });
  // The freezing stage's hint names the gesture for the device in hand.
  const label = matchMedia('(pointer: coarse)').matches ? 'Tap to throw' : 'Click to throw';
  for (const v of views) if (v.hintEl) v.hintEl.textContent = label;
})();
