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

  Lab.chapter({
    section: document.querySelector('.chapter'),
    sky: SKY,
    panels: [0.14, 0.55, 0.92],
    scene: skyScene,
  });
})();
