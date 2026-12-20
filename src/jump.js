import * as THREE from 'three';
import { clamp, lerp, smoothstep, smoother, mulberry32, fbm2, vnoise2, TAU, makeCanvasTexture, mergeGeometries } from './utils.js';
import { terrainHeight } from './terrain.js';
import { SHARED_TOON, vertexColorToonMat, TOON_RAMP_SOFT, GLSL_NOISE } from './materials.js';

// ---------------------------------------------------------------------------
//  Second stage (after the white flash): the castle walks in on the right cliff, plants its feet,
//  crouches, leaps LEFT across the rocky gorge (mirroring the reference 30–38 s jump), lands on the
//  left cliff and keeps walking a few steps. All coordinates are world-space; root plane z = STAGE_Z.
// ---------------------------------------------------------------------------
const WALK_V = 0.70, T_GAIT = 3.40, D_STANCE = 0.595;
const AMP = WALK_V * D_STANCE * T_GAIT / 2; // 0.708 m foot swing amplitude
const C_STOP = 1 + 0.5 * D_STANCE;          // 1.2975 cycles: phase-0 legs mid-stance (dx 0), phase-0.5 legs mid-swing above hip
const C_WALKOUT = 0.5 * D_STANCE;           // 0.2975: start walking out from the planted neutral stance
const TA_WALK = C_STOP * T_GAIT;            // 4.4115 s walking in
const T_SET = 0.42, T_CROUCH = 1.10, T_DEEP = 0.35, T_PUSH = 0.30, T_FLIGHT = 3.8, T_RECOVER = 1.45, LEN = 17.0;
const T_CROUCH0 = TA_WALK + T_SET;
const T_CROUCH_END = T_CROUCH0 + T_CROUCH;
const T_PUSH0 = T_CROUCH_END + T_DEEP;
const T_TAKEOFF = T_PUSH0 + T_PUSH;
const T_LAND = T_TAKEOFF + T_FLIGHT;
const T_DEP = T_LAND + T_RECOVER;
const BODY_Y = 1.25;

export const JUMP = {
  S1: 44.0, LEN,
  STAGE_Z: 26.0,
  XA: 105.2, XB: 84.8,                       // take-off on the RIGHT cliff → landing on the LEFT cliff (walking direction −X)
  TOP_A: 7.2, TOP_B: 6.6,                    // LEFT (landing) cliff top 7.2, RIGHT (start) cliff top 6.6
  LEFT: [65.0, 93.4], RIGHT: [100.9, 130.0], Z0: 18.5, Z1: 35.0,
  H: 6.4,
  WALK_V, T_GAIT, D_STANCE, AMP, C_STOP, C_WALKOUT,
  TA_WALK, T_SET, T_CROUCH0, T_CROUCH_END, T_PUSH0, T_TAKEOFF, T_LAND, T_DEP, T_RECOVER, T_FLIGHT,
};
const STAND_R = JUMP.TOP_B + BODY_Y; // 7.85 on the right cliff
const STAND_L = JUMP.TOP_A + BODY_Y; // 8.45 on the left cliff
const BOB_STOP = 0.065 * Math.sin(TAU * 2 * C_STOP + 0.5) - 0.012;

function keyed(t, ks) {
  if (t <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) {
    if (t <= ks[i][0]) {
      const [t0, v0] = ks[i - 1], [t1, v1] = ks[i];
      const u = clamp((t - t0) / (t1 - t0));
      return lerp(v0, v1, u * u * (3 - 2 * u));
    }
  }
  return ks[ks.length - 1][1];
}

// body lean (bodySway.rotation.z; positive = top leans toward −X = forward when walking / jumping left)
const LEAN_Z = [
  [0, 0.0], [T_CROUCH0, 0.0], [T_CROUCH_END, -0.050], [T_PUSH0 + 0.10, -0.032],
  [T_TAKEOFF - 0.06, 0.112], [T_TAKEOFF, 0.165], [T_TAKEOFF + 0.9, 0.155],
  [T_TAKEOFF + 1.9, 0.050], [T_TAKEOFF + 2.7, -0.045], [T_LAND - 0.30, -0.105],
  [T_LAND, -0.075], [T_LAND + 0.25, 0.095], [T_LAND + 0.80, 0.030],
  [T_LAND + 1.05, -0.032], [T_DEP, 0.006], [T_DEP + 0.8, 0.0], [LEN, 0.0],
];

// ---------------------------------------------------------------------------
//  Kinematics of scene 2 (pure functions of jump-local time lt in seconds)
//  modes: 'walk' (gait on a cliff) · 'settle' (plant airborne pair) · 'ground' (crouch + push-off)
//         · 'air' (ballistic flight right→left) · 'land' (absorb + recover)
// ---------------------------------------------------------------------------
export function jumpPose(lt) {
  const J = JUMP;
  // 1) walking in on the right cliff, heading left toward the gorge
  if (lt < J.TA_WALK) {
    const x = J.XA + J.WALK_V * (J.TA_WALK - lt);
    return { mode: 'walk', x, cyc: lt / J.T_GAIT, groundTop: J.TOP_B, ramp: 1, bobRamp: 1, air: false, airArc: 0, boost: 1 };
  }
  // 5) walking on after landing on the left cliff
  if (lt >= J.T_DEP) {
    const u = lt - J.T_DEP;
    const x = J.XB - J.WALK_V * u;
    return { mode: 'walk', x, cyc: J.C_WALKOUT + u / J.T_GAIT, groundTop: J.TOP_A, ramp: smoothstep(0, 0.22, u), bobRamp: smoothstep(0, 0.5, u), air: false, airArc: 0, boost: 1 };
  }
  // 1b) both feet planted under the hips, settle from walking bob
  if (lt < J.T_CROUCH0) {
    const u = clamp((lt - J.TA_WALK) / J.T_SET);
    const y = STAND_R + BOB_STOP * Math.pow(1 - u, 2) - 0.05 * Math.sin(Math.PI * u);
    return {
      mode: 'settle', u, x: J.XA, y, groundTop: J.TOP_B, leanZ: keyed(lt, LEAN_Z),
      leanX: 0.010 * Math.sin(lt * 0.8 + 0.3) * u, yaw: 0.006 * Math.sin(lt * 0.55 + 1.0) * u, swayY: 0,
      air: false, airArc: 0, boost: 1 + 0.45 * smoothstep(J.T_PUSH0, J.T_TAKEOFF, lt),
    };
  }
  // 2) crouch + push-off while the feet stay planted on the right cliff
  if (lt < J.T_TAKEOFF) {
    let dy;
    if (lt < J.T_CROUCH_END) dy = -1.05 * smoother((lt - J.T_CROUCH0) / (J.T_CROUCH_END - J.T_CROUCH0));
    else if (lt < J.T_PUSH0) dy = -1.05 - 0.08 * smoothstep(J.T_CROUCH_END, J.T_PUSH0, lt);
    else { const u = clamp((lt - J.T_PUSH0) / (J.T_TAKEOFF - J.T_PUSH0)); dy = -1.13 + 1.13 * Math.pow(u, 1.55); }
    const takeoffEnv = smoothstep(J.T_PUSH0, J.T_TAKEOFF, lt);
    return {
      mode: 'ground', x: J.XA, y: STAND_R + dy, groundTop: J.TOP_B, leanZ: keyed(lt, LEAN_Z),
      leanX: 0.008 * Math.sin(lt * 0.8 + 0.3), yaw: 0.005 * Math.sin(lt * 0.55 + 1.0), swayY: 0,
      air: false, airArc: 0, boost: 1 + 0.45 * takeoffEnv,
    };
  }
  // 3) airborne: ballistic arc from the right cliff to the left cliff (moving −X, landing slightly higher)
  if (lt < J.T_LAND) {
    const s = (lt - J.T_TAKEOFF) / J.T_FLIGHT;
    const arc = 4 * s * (1 - s);
    const x = lerp(J.XA, J.XB, s);
    const y = lerp(STAND_R, STAND_L, s) + J.H * arc;
    const leanX = 0.010 * Math.sin(lt * 0.8 + 0.3) + 0.028 * Math.sin(TAU * s * 1.35 + 0.4) * Math.sin(Math.PI * s);
    const yaw = 0.006 * Math.sin(lt * 0.55 + 1.0) + 0.022 * Math.sin(TAU * s) * Math.sin(Math.PI * s);
    const takeoffEnv = Math.exp(-(lt - J.T_TAKEOFF) * 2.4);
    return {
      mode: 'air', s, x, y, air: true, airArc: arc, leanZ: keyed(lt, LEAN_Z), leanX, yaw,
      swayY: 0.016 * Math.sin(lt * 1.4 + 0.2) * Math.sin(Math.PI * s), boost: 1 + 0.45 * takeoffEnv,
    };
  }
  // 4) landed on the left cliff: absorb the impact and recover
  const td = lt - J.T_LAND;
  const press = smoothstep(0, 0.16, td);
  const recover = 1 - smoothstep(0.30, 1.20, td);
  const ripple = 1 + 0.09 * Math.sin(td * 10.5) * Math.exp(-td * 3.0) * smoothstep(0.10, 0.30, td);
  const compress = 0.95 * press * recover * ripple;
  const settle = 0.030 * Math.sin((td - 1.2) * 3.6) * Math.exp(-Math.max(0, td - 1.2) * 2.4) * smoothstep(1.2, 1.32, td);
  const impact = Math.exp(-td * 1.9) * smoothstep(0, 0.06, td);
  return {
    mode: 'land', x: J.XB, y: STAND_L - compress + settle, groundTop: J.TOP_A, leanZ: keyed(lt, LEAN_Z),
    leanX: 0.010 * Math.sin(lt * 0.8 + 0.3) * (1 - smoothstep(1.1, 1.45, td)),
    yaw: 0.006 * Math.sin(lt * 0.55 + 1.0) * (1 - smoothstep(1.1, 1.45, td)), swayY: 0,
    air: false, airArc: 0, boost: 1 + 1.0 * impact,
  };
}

// smooth camera follow (critically-damped target tracking precomputed at 120 Hz → deterministic, framerate independent)
const CAM_STEP = 1 / 120;
const CAM_TAB = (() => {
  const J = JUMP, n = Math.ceil(J.LEN / CAM_STEP) + 4;
  const xs = new Float32Array(n), ys = new Float32Array(n);
  const kX = 1 - Math.exp(-CAM_STEP * 2.2), kY = 1 - Math.exp(-CAM_STEP * 3.0);
  let cx = jumpPose(0).x + 0.6, cy = 0;
  for (let i = 0; i < n; i++) {
    const t = Math.min(J.LEN, i * CAM_STEP);
    const p = jumpPose(t);
    cx += (p.x + 0.6 - cx) * (i === 0 ? 1 : kX);
    cy += ((p.air ? p.airArc : 0) - cy) * (i === 0 ? 1 : kY);
    xs[i] = cx; ys[i] = cy;
  }
  return { xs, ys, n };
})();
export function jumpCamera(lt) {
  const f = clamp(lt, 0, JUMP.LEN) / CAM_STEP;
  const i = Math.min(CAM_TAB.n - 2, Math.floor(f)), u = f - i;
  return { x: lerp(CAM_TAB.xs[i], CAM_TAB.xs[i + 1], u), lift: lerp(CAM_TAB.ys[i], CAM_TAB.ys[i + 1], u) };
}

// ---------------------------------------------------------------------------
//  Stage geometry: two grassy cliffs separated by a rocky gorge
// ---------------------------------------------------------------------------
const C = (h) => new THREE.Color(h);

function makeCliffGeometries(x0, x1, topY, z0, z1, seed) {
  const baseY = -2.2;
  // perimeter loop (clockwise seen from above starting front-left): front, right, back, left. Outward normal per edge.
  const per = [];
  const step = 0.72;
  const addEdge = (xa, za, xb, zb, nx, nz) => {
    const len = Math.hypot(xb - xa, zb - za), n = Math.max(2, Math.round(len / step));
    for (let i = 0; i < n; i++) { const u = i / n; per.push({ x: lerp(xa, xb, u), z: lerp(za, zb, u), nx, nz }); }
  };
  addEdge(x0, z1, x1, z1, 0, 1);
  addEdge(x1, z1, x1, z0, 1, 0);
  addEdge(x1, z0, x0, z0, 0, -1);
  addEdge(x0, z0, x0, z1, -1, 0);
  const P = per.length, ROWS = 12, rowN = ROWS + 1;

  // ---- rock walls ----
  const rpos = [], rcol = [], ridx = [];
  const rA = C('#6a6254'), rB = C('#827662'), rC = C('#48423b'), rD = C('#2c2927'), rE = C('#3c4240'), rMoss = C('#48553d');
  const tmp = new THREE.Color();
  for (let i = 0; i < P; i++) {
    const pt = per[i];
    for (let r = 0; r <= ROWS; r++) {
      const v = r / ROWS;
      const y = lerp(topY - 0.03, baseY, Math.pow(v, 0.94));
      const n1 = fbm2(pt.x * 0.19 + seed, pt.z * 0.19 - seed, 2);
      const n2 = vnoise2(pt.x * 0.62 + y * 0.45 + seed * 0.3, pt.z * 0.62 - y * 0.3 + seed);
      const n3 = vnoise2(pt.x * 1.5 - seed * 0.4, pt.z * 1.5 + y * 0.9 + seed);
      const strata = 0.38 * Math.sin(v * 12.5 + n1 * 5.0 + pt.x * 0.06 + seed) * smoothstep(0.03, 0.28, v);
      const bulge = 0.05 + 0.52 * Math.pow(v, 1.45) + strata + (n1 - 0.5) * 0.62 * smoothstep(0, 0.24, v) + (n2 - 0.5) * 0.30 * smoothstep(0, 0.18, v) + (n3 - 0.5) * 0.11 * smoothstep(0, 0.14, v);
      const px = pt.x + pt.nx * bulge, pz = pt.z + pt.nz * bulge;
      rpos.push(px, y, pz);
      const band = fbm2(px * 0.26 + seed * 1.7, y * 1.35 + pz * 0.13, 3);
      tmp.copy(rC).lerp(rA, smoothstep(0.30, 0.64, band));
      tmp.lerp(rB, smoothstep(0.52, 0.82, fbm2(px * 0.55 + y * 0.45, y * 1.05 + seed, 2)) * 0.78);
      tmp.lerp(rD, smoothstep(0.42, 0.82, 1 - band) * 0.58 * smoothstep(0.05, 0.36, v));
      tmp.lerp(rE, smoothstep(0.15, 0.5, v) * smoothstep(0.5, 0.8, fbm2(px * 0.12 - seed, y * 0.9 + pz * 0.2, 2)) * 0.45);
      tmp.lerp(rMoss, (1 - smoothstep(0.0, 0.11, v)) * 0.7);
      const shade = 0.80 + 0.34 * fbm2(px * 1.05 + 2.0, y * 1.0 + pz * 0.8, 2);
      rcol.push(tmp.r * shade, tmp.g * shade, tmp.b * shade);
    }
  }
  for (let i = 0; i < P; i++) {
    const j = (i + 1) % P;
    for (let r = 0; r < ROWS; r++) {
      const a = i * rowN + r, b = j * rowN + r, c = i * rowN + r + 1, d = j * rowN + r + 1;
      ridx.push(a, c, b, b, c, d);
    }
  }
  const rock = new THREE.BufferGeometry();
  rock.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
  rock.setAttribute('color', new THREE.Float32BufferAttribute(rcol, 3));
  rock.setIndex(ridx);
  rock.computeVertexNormals();

  // ---- grassy top slab (slightly overhanging the rock rim) ----
  const tpos = [], tcol = [], tidx = [];
  const NX = Math.max(10, Math.round((x1 - x0) / 0.8)), NZ = Math.max(8, Math.round((z1 - z0) / 0.8));
  const gA = C('#526d43'), gB = C('#47603b'), gC = C('#61794e'), gD = C('#3e5937'), gRim = C('#585540');
  const tx0 = x0 - 0.14, tx1 = x1 + 0.14, tz0 = z0 - 0.14, tz1 = z1 + 0.14;
  const span = (z1 - z0) / (x1 - x0);
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const u = i / NX, w = j / NZ;
      const x = lerp(tx0, tx1, u), z = lerp(tz0, tz1, w);
      const edge = Math.min(u, 1 - u, (w * 0.9 + 0.03) * span, ((1 - w) * 0.9 + 0.03) * span);
      const rim = 1 - smoothstep(0.0, 0.05, edge);
      const bump = (fbm2(x * 0.42 + seed, z * 0.42 - seed, 2) - 0.5) * 0.13;
      tpos.push(x, topY + 0.02 - rim * 0.11 + bump * (1 - rim), z);
      const n1 = fbm2(x * 0.21 + seed * 0.7, z * 0.21 + 3.1, 3);
      const n2 = fbm2(x * 0.75 - seed, z * 0.75 + 1.7, 2);
      tmp.copy(gB).lerp(gA, smoothstep(0.30, 0.68, n1)).lerp(gC, smoothstep(0.55, 0.84, n2) * 0.55).lerp(gD, smoothstep(0.45, 0.2, n1) * 0.45);
      tmp.lerp(gRim, rim * 0.8);
      const shade = 0.84 + 0.24 * fbm2(x * 1.3 + 5.0, z * 1.3 + seed, 2);
      tcol.push(tmp.r * shade, tmp.g * shade, tmp.b * shade);
    }
  }
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      tidx.push(a, c, b, b, c, d);
    }
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(tpos, 3));
  top.setAttribute('color', new THREE.Float32BufferAttribute(tcol, 3));
  top.setIndex(tidx);
  top.computeVertexNormals();
  return { rock, top };
}

function makeBoulderGeometry(r, seed, tint = 0) {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const rng = mulberry32(seed);
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  const ca = C('#8f8373'), cb = C('#6b655d'), cc = C('#a4977f');
  const tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const k = 0.78 + 0.42 * vnoise2(p.getX(i) * 3.1 + seed, p.getY(i) * 3.1 + p.getZ(i) * 2.3);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.82, p.getZ(i) * k);
    tmp.copy(cb).lerp(ca, rng() * 0.7 + tint).lerp(cc, rng() * 0.35);
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

function makeTuftGeometry(seed = 3, blades = 6) {
  const rng = mulberry32(seed);
  const pos = [], col = [], uv = [], idx = [];
  const cBase = C('#4a633e'), cMid = C('#647f51'), cTip = C('#8d9d75'), cTipWarm = C('#9da789');
  for (let b = 0; b < blades; b++) {
    const a = rng() * TAU, len = 0.42 + rng() * 0.42, bw = 0.026 + rng() * 0.02, bend = (rng() - 0.5) * 0.5 + 0.22, rot = rng() * TAU;
    const dx = Math.cos(rot), dz = Math.sin(rot), sx = -dz, sz = dx;
    const base = pos.length / 3, segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, w = bw * (1 - t * 0.92), lean = bend * t * t * len;
      const cx = lean * Math.cos(a), cz = lean * Math.sin(a), cy = len * t;
      pos.push(cx - sx * w, cy, cz - sz * w); uv.push(0, t);
      pos.push(cx + sx * w, cy, cz + sz * w); uv.push(1, t);
      const c = cBase.clone().lerp(cMid, smoothstep(0.0, 0.55, t)).lerp(t > 0.65 ? cTipWarm : cTip, smoothstep(0.55, 1.0, t));
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (s < segs) { const o = base + s * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function swayTuftMat(amp = 0.12) {
  const mat = vertexColorToonMat({ ramp: TOON_RAMP_SOFT, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED_TOON.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
          float bendAmt = uv.y * uv.y * ${amp.toFixed(3)};
          transformed.x += sin(uTime * 1.7 + ph) * bendAmt;
          transformed.z += cos(uTime * 1.3 + ph * 1.3) * bendAmt * 0.55;
        #endif
      `);
  };
  mat.customProgramCacheKey = () => 'jump_sway_' + amp;
  return mat;
}

function worldPos(colorFrag, frag) {
  return (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${frag}`);
  };
}

function makeDustTexture() {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    const rng = mulberry32(515);
    ctx.clearRect(0, 0, w, h);
    ctx.filter = 'blur(7px)';
    for (let i = 0; i < 16; i++) {
      const a = rng() * TAU, rr = Math.sqrt(rng()) * 30;
      const x = 64 + Math.cos(a) * rr, y = 68 + Math.sin(a) * rr * 0.68, r = 16 + rng() * 24;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const alpha = 0.20 + rng() * 0.16;
      g.addColorStop(0, 'rgba(255,255,255,' + alpha + ')');
      g.addColorStop(0.55, 'rgba(255,255,255,' + alpha * 0.5 + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
  }, { srgb: true, aniso: 1 });
}

export function createJumpStage(scene, quality = 'high') {
  const J = JUMP;
  const group = new THREE.Group(); group.name = 'jump_stage';
  scene.add(group);
  const low = quality === 'low';

  // ---- cliffs + boulders: rock mesh (world-noise strata shader) & grassy top mesh ----
  const cA = makeCliffGeometries(J.LEFT[0], J.LEFT[1], J.TOP_A, J.Z0, J.Z1, 11);
  const cB = makeCliffGeometries(J.RIGHT[0], J.RIGHT[1], J.TOP_B, J.Z0, J.Z1, 23);
  const rng = mulberry32(771);
  const boulders = [];
  const addBoulder = (x, z, r, y, seed) => {
    const g = makeBoulderGeometry(r, seed, rng() * 0.3);
    g.rotateY(rng() * TAU); g.rotateX((rng() - 0.5) * 0.5);
    g.translate(x, y, z);
    boulders.push(g);
  };
  const baseZ = J.Z1 + 0.5;
  const [lx0, lx1] = J.LEFT, [rx0, rx1] = J.RIGHT;
  for (const [x, z, r, y] of [
    [lx0 + 6.5, baseZ, 1.55, 0.25], [lx0 + 11.0, baseZ + 0.3, 0.85, 0.1], [lx0 + 19.6, baseZ + 0.25, 1.15, 0.15], [lx1 - 1.2, baseZ - 0.1, 1.65, 0.3],
    [rx0 + 1.4, baseZ + 0.1, 1.55, 0.3], [rx0 + 4.2, baseZ + 0.45, 0.9, 0.15], [rx0 + 12.6, baseZ + 0.2, 1.2, 0.15], [rx1 - 8.0, baseZ + 0.35, 1.4, 0.2],
    [lx0 + 3.4, 22.0, 0.95, J.TOP_A - 0.2], [lx1 - 0.9, 27.2, 0.55, J.TOP_A - 0.05], [lx0 + 13.0, 20.4, 0.5, J.TOP_A + 0.0], [rx0 + 0.7, 30.4, 0.6, J.TOP_B - 0.05],
    [rx1 - 7.0, 23.4, 0.9, J.TOP_B - 0.25], [rx1 - 19.0, 32.2, 0.5, J.TOP_B - 0.02],
    // low rocks half-buried along the front rims to break the straight slab edge
    [lx0 + 9.5, J.Z1 - 0.55, 0.62, J.TOP_A - 0.3], [lx0 + 17.5, J.Z1 - 0.45, 0.5, J.TOP_A - 0.25], [lx1 - 2.3, J.Z1 - 0.6, 0.6, J.TOP_A - 0.28],
    [rx0 + 5.6, J.Z1 - 0.5, 0.62, J.TOP_B - 0.3], [rx0 + 15.6, J.Z1 - 0.45, 0.5, J.TOP_B - 0.25], [rx1 - 4.0, J.Z1 - 0.6, 0.66, J.TOP_B - 0.3],
  ]) addBoulder(x, z, r, y, 300 + boulders.length * 7);
  const rockGeo = mergeGeometries([cA.rock, cB.rock, ...boulders]);
  const topGeo = mergeGeometries([cA.top, cB.top]);
  for (const g of [cA.rock, cB.rock, cA.top, cB.top, ...boulders]) g.dispose();

  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.34 });
  rockMat.onBeforeCompile = worldPos('', `
        {
          float rn1 = gNoise(vec3(vWPos.x * 0.52, vWPos.y * 2.1, vWPos.z * 0.52) * 1.3 + 3.0);
          float rn2 = gNoise(vec3(vWPos.x * 1.9 + vWPos.z * 0.45, vWPos.y * 5.6, vWPos.z * 1.9 + 1.7));
          float rband = rn1 * 0.62 + rn2 * 0.38;
          diffuseColor.rgb *= 0.72 + 0.56 * smoothstep(0.26, 0.74, rband);
          float seam = smoothstep(0.82, 0.97, gNoise(vec3(vWPos.x * 0.31 + 5.1, vWPos.y * 3.6, vWPos.z * 0.31 + 2.2)));
          diffuseColor.rgb *= 1.0 - 0.36 * seam;
          float rsp = gNoise(vec3(vWPos.x * 4.2, vWPos.y * 4.6, vWPos.z * 4.2) + 9.0);
          diffuseColor.rgb *= 0.88 + 0.24 * rsp;
        }`);
  rockMat.customProgramCacheKey = () => 'jump_rock_v1';
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.castShadow = true; rockMesh.receiveShadow = true; rockMesh.layers.set(0); rockMesh.name = 'jump_rocks';
  group.add(rockMesh);

  const topMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0.0, envMapIntensity: 0.32 });
  topMat.onBeforeCompile = worldPos('', `
        {
          float tn = gNoise(vec3(vWPos.x * 0.8, 2.3, vWPos.z * 0.8)) * 0.58 + gNoise(vec3(vWPos.x * 2.7, 5.1, vWPos.z * 2.7)) * 0.42;
          diffuseColor.rgb *= 0.84 + 0.30 * tn;
        }`);
  topMat.customProgramCacheKey = () => 'jump_top_v1';
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.castShadow = true; topMesh.receiveShadow = true; topMesh.layers.set(0); topMesh.name = 'jump_cliff_tops';
  group.add(topMesh);

  // ---- swaying grass tufts on the clifftops + foreground meadow around the stage ----
  const tuftGeos = [makeTuftGeometry(31, 6), makeTuftGeometry(47, 7)];
  const grassMat = swayTuftMat(0.12);
  const dummy = new THREE.Object3D();
  const putTufts = (inst, count, seed) => {
    const r2 = mulberry32(seed);
    let n = 0, guard = 0;
    while (n < count && guard++ < count * 30) {
      let x, y, z;
      const kind = r2();
      if (kind < 0.44) { // left cliff top
        x = lerp(J.LEFT[0] + 0.9, J.LEFT[1] - 0.7, r2()); z = lerp(J.Z0 + 0.9, J.Z1 - 0.9, r2()); y = J.TOP_A;
      } else if (kind < 0.88) { // right cliff top
        x = lerp(J.RIGHT[0] + 0.8, J.RIGHT[1] - 0.9, r2()); z = lerp(J.Z0 + 0.9, J.Z1 - 0.9, r2()); y = J.TOP_B;
      } else { // foreground + surroundings on the existing terrain
        x = lerp(64, 130, r2()); z = lerp(J.Z1 + 0.7, J.Z1 + 15, Math.pow(r2(), 0.9));
        y = terrainHeight(x, z) - 0.02;
      }
      const sc = lerp(0.72, 1.32, r2()) * (z > 40 ? 1.15 : 1.0);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, r2() * TAU, 0);
      dummy.scale.set(sc * lerp(0.85, 1.3, r2()), sc, sc);
      dummy.updateMatrix();
      inst.setMatrixAt(n, dummy.matrix);
      inst.setColorAt(n, new THREE.Color().setHSL(lerp(0.19, 0.25, r2()), lerp(0.14, 0.24, r2()), lerp(0.30, 0.44, r2())));
      n++;
    }
    inst.count = n; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  };
  for (let gi = 0; gi < 2; gi++) {
    const per = low ? 170 : 470;
    const inst = new THREE.InstancedMesh(tuftGeos[gi], grassMat, per);
    putTufts(inst, per, 9100 + gi * 37);
    inst.layers.set(1); inst.frustumCulled = false; inst.name = 'jump_grass_' + gi;
    group.add(inst);
  }

  // ---- analytic dust puffs kicked up at take-off and landing (deterministic in jump-local time) ----
  const dustTex = makeDustTexture();
  const puffs = [];
  const addBurst = (t0, cx, topY, count, seed, dirBias) => {
    const r = mulberry32(seed);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({ map: dustTex, color: new THREE.Color('#d6c9b2'), transparent: true, opacity: 0, depthWrite: false, fog: true, toneMapped: false });
      const sp = new THREE.Sprite(mat); sp.visible = false; sp.layers.set(2); sp.renderOrder = 4;
      group.add(sp);
      const side = r() < 0.5 ? -1 : 1;
      puffs.push({
        sp, t0: t0 + r() * 0.18, life: 1.1 + r() * 0.8,
        p0: new THREE.Vector3(cx + side * (0.8 + r() * 2.9), topY + 0.15 + r() * 0.35, J.STAGE_Z + lerp(-1.8, 3.0, r())),
        v0: new THREE.Vector3(side * (1.0 + r() * 1.7) + dirBias * (0.6 + r() * 0.9), 0.55 + r() * 0.9, (r() - 0.5) * 0.7),
        s0: 1.0 + r() * 0.7, s1: 3.0 + r() * 1.8, rot: r() * TAU, rotSpd: (r() - 0.5) * 0.8, op: 0.28 + r() * 0.14,
      });
    }
  };
  // take-off: pushing left kicks dust backwards (+X, toward the right cliff edge); landing: dust splashes left (−X)
  addBurst(J.T_PUSH0, J.XA, J.TOP_B, low ? 8 : 14, 501, 0.65);
  addBurst(J.T_LAND - 0.03, J.XB, J.TOP_A, low ? 9 : 20, 733, -0.55);

  function update(lt, active) {
    for (const p of puffs) {
      const age = lt - p.t0;
      if (!active || age <= 0 || age >= p.life) { p.sp.visible = false; continue; }
      const u = age / p.life;
      p.sp.visible = true;
      p.sp.position.set(
        p.p0.x + p.v0.x * age * (1 - 0.22 * u),
        p.p0.y + p.v0.y * age * (1 - 0.35 * u),
        p.p0.z + p.v0.z * age,
      );
      const size = lerp(p.s0, p.s1, Math.pow(u, 0.6));
      p.sp.scale.set(size * 1.22, size, 1);
      p.sp.material.rotation = p.rot + p.rotSpd * age;
      p.sp.material.opacity = p.op * smoothstep(0, 0.10, u) * (1 - smoothstep(0.42, 1.0, u));
    }
  }
  return { group, update };
}
