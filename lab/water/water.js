/* Water chapter: cloudy -> rain -> storm. The engine (../shared/chapter.js) pins and drives it. */
(() => {
  'use strict';
  const { clamp, seg, ease, lerp, rand, ramp, sample, rgb, fitCanvas } = Lab;

  const canVibrate = typeof navigator.vibrate === 'function';
  const RUMBLE = [60, 40, 120, 50, 30];
  let unlocked = false; // set by the visitor's first tap (browsers require a user gesture to vibrate)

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

    function makeBolt() {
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

    function fire(now) {
      flash = { t0: now, bolt: makeBolt() };
      nextFlashAt = now + rand(1400, 4200);
      if (unlocked && canVibrate) navigator.vibrate(RUMBLE);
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

      tap() {
        // A tap during the storm strikes at once, so the first rumble comes right away.
        const first = !unlocked;
        unlocked = true;
        if (first && s === 2) fire(performance.now());
      },

      hint: (st) => st === 2 && canVibrate && !unlocked,
    };
  }

  const [view] = Lab.chapter({
    section: document.querySelector('.chapter'),
    sky: SKY,
    panels: [0.26, 0.56, 0.9],
    scene: waterScene,
  });

  // Any tap on the page counts as the user activation, not only taps on the stage.
  document.addEventListener('click', () => {
    if (unlocked) return;
    unlocked = true;
    if (view) view.updateHint();
  });
})();
