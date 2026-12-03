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
