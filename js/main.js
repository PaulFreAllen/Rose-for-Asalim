(() => {
  'use strict';

  const TAU = Math.PI * 2, GOLD = 2.399963;
  const cv = document.getElementById('gl');
  const gl = cv.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!gl) {
    const ld = document.getElementById('load');
    if (ld) ld.textContent = 'WebGL is not supported in this browser.';
    return;
  }

  let _s = 20261204;
  function rand() { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 4294967296; }
  const rnd = (a, b) => a + rand() * (b - a);
  const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
  const smooth = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const neg = a => [-a[0], -a[1], -a[2]];
  const LIGHT = norm([-0.35, 0.55, 0.78]);

  /* ------------------------------------------------------------------ palettes
     Every rose point stores weights (deep, mid, light) instead of a fixed RGB.
     The vertex shader blends them with the active palette, so switching colour
     is instant and needs no rebuild.                                           */
  const PAL = {
    red:   [[0.30, 0.00, 0.05], [0.82, 0.04, 0.10], [1.00, 0.42, 0.36]],
    pink:  [[0.60, 0.06, 0.30], [0.96, 0.38, 0.60], [1.00, 0.83, 0.89]],
    white: [[0.55, 0.58, 0.72], [0.95, 0.94, 0.92], [1.00, 1.00, 1.00]],
    blue:  [[0.02, 0.05, 0.32], [0.10, 0.36, 0.92], [0.64, 0.85, 1.00]],
  };
  const DUST = [[0.16, 0.09, 0.05], [0.52, 0.36, 0.22], [0.92, 0.80, 0.58]];   // withered tones
  const MIX_NAMES = ['white', 'red', 'blue', 'pink', 'red'];                  // bloom 1-3, withered, bud
  const WILT = [0, 0, 0, 0.55, 0];
  const NROSE = 5;

  const PTS = [], HAIR = [], CONN = [];
  const surfSamples = [];
  function put(arr, p, c, v, seed, flag, kind) {
    arr.push(p[0], p[1], p[2], c[0], c[1], c[2], v[0], v[1], v[2], seed, flag, kind || 0);
  }

  function frame(center, axis) {
    const Z = norm(axis);
    let X = cross([0, 1, 0], Z); if (Math.hypot(...X) < 1e-3) X = [1, 0, 0]; X = norm(X);
    const Y = cross(Z, X);
    return {
      pt: p => [center[0] + X[0] * p[0] + Y[0] * p[1] + Z[0] * p[2], center[1] + X[1] * p[0] + Y[1] * p[1] + Z[1] * p[2], center[2] + X[2] * p[0] + Y[2] * p[1] + Z[2] * p[2]],
      dir: p => [X[0] * p[0] + Y[0] * p[1] + Z[0] * p[2], X[1] * p[0] + Y[1] * p[1] + Z[1] * p[2], X[2] * p[0] + Y[2] * p[1] + Z[2] * p[2]],
    };
  }

  /* ------------------------------------------------------------------ leaf / sepal blade */
  function petalSurface(o) {
    const N = 140, R = new Float32Array(N + 1), Zt = new Float32Array(N + 1), PH = new Float32Array(N + 1);
    let r = 0.03 * o.L, z = 0;
    for (let i = 0; i <= N; i++) {
      const u = i / N, ph = o.phi0 + o.a1 * u + o.a2 * u * u * u;
      R[i] = r; Zt[i] = z; PH[i] = ph;
      r += Math.sin(ph) * o.L / N; z += Math.cos(ph) * o.L / N;
    }
    const ca = Math.cos(o.az), sa = Math.sin(o.az);
    const width = u => {
      const uc = clamp(u, 0, 1);
      let w = o.W * Math.pow(Math.sin(Math.PI * Math.pow(uc, 0.78)), 0.72);
      if (o.serr) w *= 1 + o.serr * (((uc * o.sn) % 1) - 0.5);            // serrated margin
      return w;
    };
    function pos(u, v) {
      const uc = clamp(u, 0, 1), f = uc * N, i = Math.min(N - 1, f | 0), t = f - i;
      const rr = R[i] + (R[i + 1] - R[i]) * t, zz = Zt[i] + (Zt[i + 1] - Zt[i]) * t, ph = PH[i] + (PH[i + 1] - PH[i]) * t;
      const w = width(uc);
      const nr = -Math.cos(ph), nz = Math.sin(ph);
      const tw = o.tw * uc, ct = Math.cos(tw), st = Math.sin(tw);
      const off = w * (-o.k * v * v
        + o.ruf * Math.sin(uc * o.fr + o.ph + v * 1.3) * v * v * smooth(0.15, 0.6, uc)
        - 0.10 * Math.exp(-(v * v) / 0.02));                                // midrib groove
      const sv = v * w;
      const sideAmt = sv * ct - off * st, nAmt = sv * st + off * ct;
      const rad = rr + nr * nAmt, zloc = zz + nz * nAmt, tang = sideAmt + o.bend * uc * uc * o.L;
      return [ca * rad - sa * tang, sa * rad + ca * tang, zloc];
    }
    function inner(u) { const i = Math.round(clamp(u, 0, 1) * N), ph = PH[i]; return [-Math.cos(ph) * ca, -Math.cos(ph) * sa, Math.sin(ph)]; }
    return { pos, width, inner };
  }

  const C = {
    leafD: [0.06, 0.21, 0.08], leafL: [0.30, 0.54, 0.19], leafEdge: [0.52, 0.13, 0.11],
  };

  function addLeafPetal(fr, o, nPts, nHair) {
    const S = petalSurface(o);
    for (let i = 0; i < nPts; i++) {
      const u = Math.pow(rand(), 0.85), v = rnd(-1, 1), av = Math.abs(v);
      const P = S.pos(u, v), e = 0.004;
      const Pu = S.pos(u + e, v), Pv = S.pos(u, v + e);
      let nl = norm(cross(sub(Pu, P), sub(Pv, P)));
      const ni = S.inner(u); if (dot(nl, ni) < 0) nl = neg(nl);
      let n = fr.dir(nl);
      const W = fr.pt(P);
      if (n[2] <= 0) n = neg(n);
      let c = mix3(C.leafD, C.leafL, 0.25 + 0.5 * rand() * u);
      if (av < 0.06) c = mix3(c, C.leafL, 0.6);
      c = mix3(c, C.leafEdge, 0.45 * smooth(0.8, 1, av) * smooth(0.25, 0.8, u));   // red-tinged rose-leaf margin
      const diff = Math.max(0, dot(n, LIGHT));
      let sh = (0.36 + 0.8 * diff) * (0.55 + 0.45 * smooth(0, 0.3, u)) * (0.84 + 0.3 * rand());
      if (rand() < 0.04) sh *= 1.5;
      c = [Math.min(1, c[0] * sh), Math.min(1, c[1] * sh), Math.min(1, c[2] * sh)];
      put(PTS, W, c, [0, 0, 0], rand(), 0);
      if (i % 14 === 0) surfSamples.push(W);
    }
    for (let i = 0; i < nHair; i++) {
      const u = 0.06 + 0.94 * Math.pow(rand(), 0.8), v = rand() < 0.5 ? -1 : 1;
      const P = S.pos(u, v), Q = S.pos(Math.min(1.02, u + 0.03 * rnd(-1, 2)), v * 1.3);
      let d = norm(sub(Q, P));
      d = norm([d[0] + rnd(-.45, .45), d[1] + rnd(-.45, .45), d[2] + rnd(-.45, .45)]);
      const len = o.L * rnd(0.025, 0.075) * 0.6;
      const W = fr.pt(P), V = fr.dir(d).map(x => x * len), seed = rand();
      put(HAIR, W, [0.45, 0.6, 0.3], V, seed, 0); put(HAIR, W, [0.7, 0.8, 0.55], V, seed, 1);
    }
  }

  /* ------------------------------------------------------------------ rose petal
     A petal is a patch wrapped around the flower axis: its profile (radius/height
     vs u) is an arc that curls outward, and v sweeps it around the axis.         */
  function roseSurface(o) {
    const N = 110, R = new Float32Array(N + 1), Zt = new Float32Array(N + 1), PH = new Float32Array(N + 1);
    let r = o.r0, z = 0;
    for (let i = 0; i <= N; i++) {
      const u = i / N, ph = o.phi0 + o.a1 * u + o.a2 * u * u * u;
      R[i] = Math.max(0.004, r); Zt[i] = z; PH[i] = ph;
      r += Math.sin(ph) * o.L / N; z += Math.cos(ph) * o.L / N;
    }
    // rounded shell outline: narrow claw at the base, broad, round-topped rim
    const wf = u => { u = clamp(u); return (0.38 + 0.62 * smooth(0, 0.42, u)) * Math.sqrt(Math.max(0, 1 - Math.pow(u, 3.2))); };
    const cdf = new Float32Array(N + 1);
    for (let i = 1; i <= N; i++) cdf[i] = cdf[i - 1] + 0.5 * (R[i - 1] + R[i]) * wf((i - 0.5) / N) * 2 * o.arc * o.L / N;
    const area = cdf[N];
    function sampleU(x) {                              // area-uniform sampling along u
      x *= area; let lo = 0, hi = N;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cdf[m] < x) lo = m; else hi = m; }
      return (lo + (x - cdf[lo]) / Math.max(1e-9, cdf[hi] - cdf[lo])) / N;
    }
    const theta = (u, v) => { const uc = clamp(u); return o.az + v * o.arc * wf(uc) + o.sp * uc; };
    function prof(u) {
      const uc = clamp(u), f = uc * N, i = Math.min(N - 1, f | 0), t = f - i;
      return [R[i] + (R[i + 1] - R[i]) * t, Zt[i] + (Zt[i + 1] - Zt[i]) * t, PH[i] + (PH[i + 1] - PH[i]) * t];
    }
    function pos(u, v) {
      const uc = clamp(u), [rr, zz, ph] = prof(uc), av = Math.abs(v);
      const nr = -Math.cos(ph), nz = Math.sin(ph), rim = smooth(0.4, 1, uc);
      const d = o.L * (-o.flare * v * v * smooth(0.25, 1, uc)                                   // margins roll outward
        + o.ruf * Math.sin(uc * o.fr + o.ph + v * 2.4) * rim * (0.3 + 0.7 * av)                   // rim ruffle
        + o.ruf * 0.6 * Math.sin(v * o.fv + o.ph * 1.7) * rim * rim);
      const rad = Math.max(0.003, rr + nr * d), zl = zz + nz * d, th = theta(uc, v);
      return [Math.cos(th) * rad, Math.sin(th) * rad, zl];
    }
    function inner(u, v) {
      const ph = prof(u)[2], th = theta(u, v), nr = -Math.cos(ph);
      return [nr * Math.cos(th), nr * Math.sin(th), Math.sin(ph)];
    }
    return { pos, inner, area, sampleU, width: wf };
  }

  const DENS = 30000, HDENS = 1300;
  function addRosePetal(fr, o, kind, t) {
    const S = roseSurface(o);
    const nPts = Math.max(220, Math.min(15000, Math.round(S.area * DENS * (1 - 0.4 * t))));
    const nHair = Math.max(14, Math.min(1400, Math.round(S.area * HDENS * (1 - 0.5 * t))));
    for (let i = 0; i < nPts; i++) {
      const u = S.sampleU(rand()), v = rnd(-1, 1), av = Math.abs(v);
      const P = S.pos(u, v), e = 0.004, du = u > 0.99 ? -e : e, dv = v > 0.99 ? -e : e;
      const Pu = S.pos(u + du, v), Pv = S.pos(u, v + dv);
      let nl = norm(cross(sub(Pu, P), sub(Pv, P)));
      const ni = S.inner(u, v); if (dot(nl, ni) < 0) nl = neg(nl);
      let n = fr.dir(nl);
      const W = fr.pt(P);
      const front = n[2] > 0; if (!front) n = neg(n);

      // weights over the palette: [deep, mid, light]
      let wD, wL;
      if (front) {                                  // inner (velvet) face: deep at the heart, pale at the rim
        const vein = 1 + 0.14 * Math.sin(v * (24 + o.fv) + o.ph + u * 3);
        wD = clamp((0.72 * (1 - smooth(0, 0.55, u)) + 0.32 * o.dark) * vein, 0, 0.9);
        wL = 0.72 * smooth(0.72, 1, u) + 0.22 * smooth(0.8, 1, av) * smooth(0.3, 0.8, u);
      } else {                                      // outer face: lighter, softer
        wD = 0.14 * (1 - smooth(0, 0.5, u)) + 0.12 * o.dark;
        wL = 0.26 + 0.40 * smooth(0.6, 1, u) + 0.2 * smooth(0.8, 1, av);
      }
      if (wD + wL > 1) { const k = 1 / (wD + wL); wD *= k; wL *= k; }
      const wM = 1 - wD - wL;

      const diff = Math.max(0, dot(n, LIGHT));
      let sh = (0.38 + 0.82 * diff) * (0.6 + 0.4 * smooth(0, 0.35, u)) * (1 - 0.28 * o.dark) * (0.84 + 0.3 * rand());
      if (rand() < 0.04) sh *= 1.5;
      put(PTS, W, [wD * sh, wM * sh, wL * sh], [0, 0, 0], rand(), 0, kind);
      if (i % 14 === 0) surfSamples.push(W);
    }
    for (let i = 0; i < nHair; i++) {
      const u = rand() < 0.7 ? rnd(0.82, 1) : rnd(0.1, 1), v = rnd(-1, 1);
      const P = S.pos(u, v), Q = S.pos(Math.min(1, u + 0.04), v * 1.08);
      let d = norm(sub(Q, P));
      d = norm([d[0] + rnd(-.5, .5), d[1] + rnd(-.5, .5), d[2] + rnd(-.5, .5)]);
      const len = o.L * rnd(0.02, 0.06) * (rand() < 0.08 ? 2.2 : 1);
      const W = fr.pt(P), V = fr.dir(d).map(x => x * len), seed = rand();
      put(HAIR, W, [0, 0.45, 0.55], V, seed, 0, kind); put(HAIR, W, [0, 0.12, 1.0], V, seed, 1, kind);
    }
  }

  function addCalyx(fr, s, withSepals) {
    for (let i = 0; i < 1500; i++) {                    // green hip under the bloom
      const th = rnd(0, TAU), cz = rnd(-1, 1), sr = Math.sqrt(1 - cz * cz);
      const d = [sr * Math.cos(th), sr * Math.sin(th), cz];
      const p = fr.pt([d[0] * 0.11 * s, d[1] * 0.11 * s, -0.06 * s + d[2] * 0.13 * s]);
      const sh = (0.3 + 0.8 * Math.max(0, dot(fr.dir(d), LIGHT))) * rnd(0.8, 1.15);
      put(PTS, p, mix3(C.leafD, C.leafL, 0.55).map(x => Math.min(1, x * sh)), [0, 0, 0], rand(), 0);
      if (i % 14 === 0) surfSamples.push(p);
    }
    if (!withSepals) return;
    const b = rnd(0, TAU);
    for (let i = 0; i < 5; i++) {                       // long recurved sepals
      addLeafPetal(fr, { L: 0.66 * s, W: 0.05 * s, az: b + i * TAU / 5 + rnd(-.15, .15), phi0: 1.3, a1: 0.5, a2: 0.9,
        tw: rnd(-.3, .3), bend: rnd(-.1, .1), k: 0.3, ruf: 0.03, fr: 8, ph: rnd(0, TAU) }, 650, 40);
    }
  }

  function addRose(center, axis, L, kind, o = {}) {
    const fr = frame(center, axis);
    const K = o.K || 20, s = L * (o.size || 0.8), base = rnd(0, TAU);
    const E0 = o.E0 ?? 1.8, E1 = o.E1 ?? -0.45, P0 = o.P0 ?? 0.55, P1 = o.P1 ?? 0.1;
    const shrink = o.shrink ?? 0.5, loose = o.loose || 1;
    for (let k = 0; k < K; k++) {                       // outermost petal first, golden-angle spiral inward
      const t = k / (K - 1), tt = Math.pow(t, 0.9);
      const phi0 = P0 + (P1 - P0) * t + rnd(-0.04, 0.04);
      const end = E0 + (E1 - E0) * tt + rnd(-0.1, 0.1), D = end - phi0;
      addRosePetal(fr, {
        L: s * (1 - shrink * t) * rnd(0.95, 1.05), r0: s * (0.012 + 0.10 * (1 - t)),
        phi0, a1: 0.3 * D, a2: 0.7 * D,
        az: base + k * GOLD + rnd(-0.1, 0.1), arc: 0.95 + 0.55 * t,
        flare: (0.02 + 0.10 * (1 - t)) * loose, ruf: (0.03 + 0.02 * (1 - t)) * loose,
        fr: rnd(9, 17), fv: rnd(5, 9), ph: rnd(0, TAU), sp: rnd(-0.18, 0.18), dark: Math.pow(t, 1.1),
      }, kind, t);
    }
    addCalyx(fr, s, o.sepals !== false);
  }

  /* ------------------------------------------------------------------ stems and leaves */
  function addStem(a, ctrl, b, rad, n = 4200) {
    for (let i = 0; i < n; i++) {
      const t = rand(), m = 1 - t, th = rnd(0, TAU);
      const c = [0, 1, 2].map(q => m * m * a[q] + 2 * m * t * ctrl[q] + t * t * b[q]);
      const nn = [Math.cos(th), 0, Math.sin(th)];
      const p = [c[0] + nn[0] * rad, c[1], c[2] + nn[2] * rad];
      const sh = (0.25 + 0.75 * Math.max(0, nn[0] * LIGHT[0] + Math.abs(nn[2]) * LIGHT[2])) * rnd(0.8, 1.15);
      put(PTS, p, [0.24 * sh, 0.40 * sh, 0.13 * sh], [0, 0, 0], rand(), 0);
      if (i % 40 === 0) surfSamples.push(p);
    }
  }
  const bez = (a, c, b, t) => [0, 1, 2].map(q => (1 - t) * (1 - t) * a[q] + 2 * (1 - t) * t * c[q] + t * t * b[q]);
  function azToward(fr, d) { return Math.atan2(dot(d, fr.dir([0, 1, 0])), dot(d, fr.dir([1, 0, 0]))); }

  function addLeaflet(origin, axis, az, L, phi0, a1, a2) {
    const fr = frame(origin, axis), W = L * 0.30;
    const n = Math.round(L * W * 2 * 0.65 * 40000);
    addLeafPetal(fr, { L, W, az, phi0, a1, a2, tw: rnd(-.4, .4), bend: rnd(-.08, .08), k: 0.5, ruf: 0.05, fr: 9, ph: rnd(0, TAU), serr: 0.14, sn: 12 }, n, 90);
  }
  function addLeafSet(P0, up, sideX, s) {                // petiole + three leaflets, like a real rose leaf
    up = norm(up);
    const pd = norm([up[0] * 0.6 + sideX * 0.8, up[1] * 0.6, up[2] * 0.6 + 0.12]);
    const P1 = [P0[0] + pd[0] * 0.42 * s, P0[1] + pd[1] * 0.42 * s, P0[2] + pd[2] * 0.42 * s];
    addStem(P0, [P0[0] + up[0] * 0.3 * s, P0[1] + up[1] * 0.3 * s, P0[2] + up[2] * 0.3 * s], P1, 0.011, 500);
    const down = [0, -1, 0], lat = norm(cross(pd, [0, 0, 1]));
    const frT = frame(P1, pd);                            // terminal leaflet
    addLeaflet(P1, pd, azToward(frT, down), 0.66 * s, 0.22, 0.35, 0.25);
    const Pl = [P0[0] + pd[0] * 0.26 * s, P0[1] + pd[1] * 0.26 * s, P0[2] + pd[2] * 0.26 * s];
    const frL = frame(Pl, pd), a = azToward(frL, lat);    // lateral pair
    addLeaflet(Pl, pd, a, 0.52 * s, 1.0, 0.2, 0.35);
    addLeaflet(Pl, pd, a + Math.PI, 0.52 * s, 1.0, 0.2, 0.35);
  }

  function buildScene() {
    const root = [0.12, -2.5, -0.35];
    const F = [
      { c: [-0.52, 0.70, 0.00], a: [-0.72, 0.28, 0.63], L: 1.15 },
      { c: [0.52, 0.18, 0.28], a: [0.30, 0.02, 0.95], L: 1.2 },
      { c: [-0.60, -0.85, 0.12], a: [-0.42, -0.5, 0.75], L: 1.18 },
    ];
    const wilt = { c: [0.78, -0.8, -0.1], a: [0.30, -0.78, 0.55], L: 0.95 };
    const bud = { c: [0.34, 1.0, -0.3], a: [0.25, 0.95, 0.15], L: 0.70 };
    const all = [...F, wilt, bud], stems = [];
    for (const f of all) {
      const ax = norm(f.a), back = [f.c[0] - ax[0] * 0.7, f.c[1] - ax[1] * 0.7 - 0.3, f.c[2] - ax[2] * 0.7];
      stems.push({ a: f.c, c: back, b: root });
      addStem(f.c, back, root, 0.03);
    }
    // [stem, position along stem (0 = bloom, 1 = root), side, size]
    const sets = [[0, 0.40, -1, 1.15], [1, 0.32, 1, 1.2], [2, 0.45, -1, 1.1], [3, 0.38, 1, 1.0],
                  [4, 0.35, 1, 0.95], [1, 0.66, -1, 1.2], [2, 0.74, 1, 1.1]];
    for (const [si, t, side, sz] of sets) {
      const st = stems[si], P = bez(st.a, st.c, st.b, t);
      const up = norm(sub(bez(st.a, st.c, st.b, t - 0.02), bez(st.a, st.c, st.b, t + 0.02)));
      addLeafSet(P, up, side, sz);
    }
    addRose(bud.c, bud.a, bud.L, 5, { K: 12, E0: 0.45, E1: -0.55, P0: 0.2, P1: 0.03, shrink: 0.4, size: 0.85 });
    addRose(wilt.c, wilt.a, wilt.L, 4, { K: 15, E0: 2.15, E1: 0.35, P0: 0.75, P1: 0.3, loose: 1.9, size: 0.85 });
    F.forEach((f, i) => addRose(f.c, f.a, f.L, i + 1, { K: 20, size: 0.76 }));

    const bins = new Map(), bh = 0.022;
    surfSamples.forEach((p, i) => { const k = Math.floor(p[1] / bh); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(i); });
    let made = 0, guard = 0;
    while (made < 6000 && guard++ < 200000) {
      const a = surfSamples[rand() * surfSamples.length | 0];
      const row = bins.get(Math.floor(a[1] / bh) + (rand() * 3 | 0) - 1); if (!row) continue;
      const b = surfSamples[row[rand() * row.length | 0]], dx = Math.abs(a[0] - b[0]);
      if (dx < 0.25 || dx > 1.3) continue;
      const z = Math.min(a[2], b[2]) - rnd(0.2, 0.5), g = rnd(0.3, 0.9);
      const col = [g, g * 0.95, g * 0.93];
      put(CONN, [a[0], a[1], z], col, [0, 0, 0], rand(), 0);
      put(CONN, [b[0], b[1], z], col, [0, 0, 0], rand(), 0);
      made++;
    }
  }

  /* ------------------------------------------------------------------ shaders */
  const VS = `
  attribute vec3 aPos, aCol, aVec; attribute vec2 aSF; attribute float aKind;
  uniform mat3 uR; uniform float uT, uF, uAsp, uPs, uAlpha, uBias, uHair;
  uniform vec3 uPal[${NROSE * 3}];
  varying vec4 vC;
  vec3 flow(vec3 p, float t){
    return vec3(
      sin(p.y*1.9 + t*0.55) + 0.6*sin(p.z*3.1 + p.x*1.3 + t*0.37),
      sin(p.x*2.2 + t*0.47 + 1.7) + 0.6*sin(p.z*2.7 - t*0.41 + p.y*0.9),
      sin(p.x*2.9 + p.y*1.1 + t*0.43) + 0.6*sin(p.y*2.5 - t*0.52));
  }
  void main(){
    float s = aSF.x, tip = aSF.y;
    vec3 p = aPos;
    p += 0.045 * flow(p, uT);
    p += 0.012 * flow(p*3.7 + 4.0, uT*1.9);
    p += 0.0035 * vec3(sin(uT*2.3 + s*90.0), cos(uT*2.9 + s*70.0), sin(uT*1.7 + s*50.0));
    vec3 hv = aVec * uHair * (0.7 + 0.5*sin(uT*1.4 + s*40.0));
    hv += length(aVec) * 0.4 * vec3(sin(uT*2.1 + s*61.0), cos(uT*1.7 + s*47.0), sin(uT*1.3 + s*29.0));
    p += tip * hv;
    vec3 q = uR * p;
    float w = 6.0 - q.z;
    gl_Position = vec4(q.x*uF/uAsp, (q.y + 0.30)*uF, (-q.z*0.15 - uBias)*w, w);
    gl_PointSize = uPs * 6.0 / w;
    vec3 col = aCol;
    if (aKind > 0.5) {
      int b = (int(aKind + 0.5) - 1) * 3;
      col = min(aCol.x * uPal[b] + aCol.y * uPal[b + 1] + aCol.z * uPal[b + 2], vec3(1.0));
    }
    vC = vec4(col, uAlpha * (1.0 - 0.45*tip));
  }`;
  const FS = `precision mediump float; varying vec4 vC; void main(){ gl_FragColor = vC; }`;
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }

  /* ------------------------------------------------------------------ colour picker */
  const ORDER = ['mix', 'red', 'pink', 'white', 'blue'];
  const LABEL = { mix: 'Mix', red: 'Red', pink: 'Pink', white: 'White', blue: 'Blue' };
  const css = c => `rgb(${c.map(x => Math.round(clamp(x) * 255)).join(',')})`;
  function dotStyle(name) {
    if (name === 'mix') return `conic-gradient(${['red', 'pink', 'white', 'blue', 'red'].map(n => css(PAL[n][1])).join(',')})`;
    const [d, m, l] = PAL[name];
    return `radial-gradient(circle at 35% 30%, ${css(l)}, ${css(m)} 55%, ${css(d)})`;
  }
  function targetFor(name) {
    const out = new Float32Array(NROSE * 9);
    for (let r = 0; r < NROSE; r++) {
      const pal = PAL[name === 'mix' ? MIX_NAMES[r] : name];
      for (let j = 0; j < 3; j++) out.set(WILT[r] ? mix3(pal[j], DUST[j], WILT[r]) : pal[j], (r * 3 + j) * 3);
    }
    return out;
  }
  let tgt = targetFor('mix'), cur = Float32Array.from(tgt);
  const ui = document.getElementById('ui'), btns = {};
  for (const name of ORDER) {
    const b = document.createElement('button');
    b.className = 'sw'; b.type = 'button'; b.setAttribute('role', 'radio'); b.title = LABEL[name] + ' roses';
    b.innerHTML = `<i style="background:${dotStyle(name)}"></i><span>${LABEL[name]}</span>`;
    b.addEventListener('click', () => pick(name));
    ui.appendChild(b); btns[name] = b;
  }
  function pick(name) {
    tgt = targetFor(name);
    for (const n of ORDER) btns[n].setAttribute('aria-checked', String(n === name));
  }
  pick('mix');
  addEventListener('keydown', e => { const i = '12345'.indexOf(e.key); if (i >= 0) pick(ORDER[i]); });

  /* ------------------------------------------------------------------ run */
  let prog, loc = {}, U = {}, B, W, H, DPR;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  let paused = false, t = 0, last = 0;

  function buf(arr) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); return { b, n: arr.length / 12 }; }
  function bind(o) {
    gl.bindBuffer(gl.ARRAY_BUFFER, o.b); const S = 48;
    gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(loc.aCol); gl.vertexAttribPointer(loc.aCol, 3, gl.FLOAT, false, S, 12);
    gl.enableVertexAttribArray(loc.aVec); gl.vertexAttribPointer(loc.aVec, 3, gl.FLOAT, false, S, 24);
    gl.enableVertexAttribArray(loc.aSF); gl.vertexAttribPointer(loc.aSF, 2, gl.FLOAT, false, S, 36);
    gl.enableVertexAttribArray(loc.aKind); gl.vertexAttribPointer(loc.aKind, 1, gl.FLOAT, false, S, 44);
  }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR;
    gl.viewport(0, 0, cv.width, cv.height);
  }

  function frameLoop(now) {
    const rdt = Math.min(0.05, (now - last) / 1000); last = now; if (!paused) t += rdt;
    mouse.x += (mouse.tx - mouse.x) * 0.05; mouse.y += (mouse.ty - mouse.y) * 0.05;
    const k = 1 - Math.exp(-rdt * 4.5);                                  // smooth colour crossfade
    for (let i = 0; i < cur.length; i++) cur[i] += (tgt[i] - cur[i]) * k;
    const ay = Math.sin(t * 0.23) * 0.10 + mouse.x * 0.28, ax = Math.sin(t * 0.17 + 1) * 0.04 + mouse.y * 0.16;
    const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
    const R = [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy];
    const asp = cv.width / cv.height;
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.uniformMatrix3fv(U.uR, false, R);
    gl.uniform3fv(U.uPal, cur);
    gl.uniform1f(U.uT, t); gl.uniform1f(U.uAsp, asp);
    gl.uniform1f(U.uF, Math.min(6 / 2.0, 6 * asp / 1.8));
    gl.uniform1f(U.uPs, Math.max(1.8, Math.min(cv.height, cv.width * 1.2) / 900 * 2.8));
    gl.uniform1f(U.uHair, 1.0 + 0.45 * Math.sin(t * 0.55));

    gl.disable(gl.BLEND); gl.depthMask(true);
    gl.uniform1f(U.uAlpha, 1); gl.uniform1f(U.uBias, 0);
    bind(B.pts); gl.drawArrays(gl.POINTS, 0, B.pts.n);

    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.uniform1f(U.uAlpha, 0.2);
    bind(B.conn); gl.drawArrays(gl.LINES, 0, B.conn.n);
    gl.uniform1f(U.uAlpha, 0.7); gl.uniform1f(U.uBias, 0.004);
    bind(B.hair); gl.drawArrays(gl.LINES, 0, B.hair.n);
    requestAnimationFrame(frameLoop);
  }

  function init() {
    buildScene();
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog); gl.useProgram(prog);
    for (const n of ['aPos', 'aCol', 'aVec', 'aSF', 'aKind']) loc[n] = gl.getAttribLocation(prog, n);
    for (const n of ['uR', 'uT', 'uF', 'uAsp', 'uPs', 'uAlpha', 'uBias', 'uHair']) U[n] = gl.getUniformLocation(prog, n);
    U.uPal = gl.getUniformLocation(prog, 'uPal[0]');
    B = { pts: buf(PTS), hair: buf(HAIR), conn: buf(CONN) };
    window.__counts = { pts: B.pts.n, hair: B.hair.n / 2, conn: B.conn.n / 2 };
    addEventListener('resize', resize); resize();
    addEventListener('pointermove', e => { mouse.tx = e.clientX / W * 2 - 1; mouse.ty = e.clientY / H * 2 - 1; });
    addEventListener('keydown', e => { if (e.key === ' ') { paused = !paused; e.preventDefault(); } });
    const ld = document.getElementById('load'); ld.style.opacity = 0; setTimeout(() => ld.remove(), 700);
    ui.classList.add('on');
    last = performance.now(); window.__ready = true;
    requestAnimationFrame(frameLoop);
  }

  requestAnimationFrame(() => setTimeout(init, 30)); // let the loading text paint first
})();
