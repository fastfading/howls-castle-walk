import * as THREE from 'three';
import { clamp, lerp, smoothstep, mulberry32, TAU, mergeGeometries, paintVertexColor, setGeomColorByFn, smoothNormals, makeCanvasTexture } from './utils.js';
import { vertexColorToonMat, TOON_RAMP_SOFT, SHARED_TOON } from './materials.js';
import { terrainHeight, WATER_Y, POND, HOUSE, HILL } from './terrain.js';

const C = (hex) => new THREE.Color(hex);

// ----------------------------------------------------------------------------
//  realistic spruce: stacked jagged, drooping branch skirts (not smooth cones)
// ----------------------------------------------------------------------------
export function makeSpruceGeom(seed = 1, { tiers = 9, segs = 8, detailed = false, neutral = false } = {}) {
  const rng = mulberry32(seed);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.016, 0.042, 0.6, 6, 1);
  trunk.translate(0, 0.3, 0);
  paintVertexColor(trunk, neutral ? C('#3a3a38') : C('#4a3528'));
  parts.push(trunk);
  const cDark = neutral ? C('#5f6a66') : C('#263c35');
  const cMid  = neutral ? C('#8a9690') : C('#38564a');
  const cLite = neutral ? C('#bcc7bf') : C('#567360');
  const cTip  = neutral ? C('#d6dfd6') : C('#6e8873');
  const rings = segs * 2;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y0 = 0.12 + f * 0.74;
    const r = (0.30 * Math.pow(1 - f, 0.82) + 0.032) * (0.9 + rng() * 0.22);
    const h = 0.17 + 0.10 * (1 - f) + rng() * 0.03;
    const build = (rad, rot, droop, colMul, yoff) => {
      const pos = [], col = [], idx = [];
      const topC = cLite.clone().lerp(cTip, 0.5).multiplyScalar(colMul);
      pos.push(0, y0 + h + yoff, 0); col.push(topC.r, topC.g, topC.b);
      for (let k = 0; k < rings; k++) {
        const a = rot + (k / rings) * TAU;
        const isTip = (k % 2 === 0);
        const jr = isTip ? (0.95 + rng() * 0.38) : (0.5 + rng() * 0.16);
        const rr = rad * jr;
        const yy = y0 + yoff - (isTip ? droop * (0.5 + rng() * 0.5) : 0.02 + rng() * 0.02);
        pos.push(Math.cos(a) * rr, yy, Math.sin(a) * rr);
        const c = cDark.clone().lerp(cMid, isTip ? 0.55 : 0.2).lerp(cLite, isTip ? rng() * 0.25 : 0);
        if (isTip) c.lerp(cTip, clamp((1 - f) * 0.35 + rng() * 0.22));
        c.multiplyScalar(colMul * (0.9 + rng() * 0.18));
        col.push(c.r, c.g, c.b);
      }
      for (let k = 0; k < rings; k++) {
        const a = 1 + k, b = 1 + ((k + 1) % rings);
        idx.push(0, a, b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals();
      return g;
    };
    parts.push(build(r * (0.94 + rng() * 0.14), rng() * TAU, 0.055 + rng() * 0.045 + f * 0.02, 0.88 + rng() * 0.2, 0));
    if (detailed || t % 2 === 0) parts.push(build(r * 0.62, rng() * TAU, 0.03, 0.64 + rng() * 0.12, h * 0.3));
  }
  const tipGeo = new THREE.ConeGeometry(0.05, 0.2, 6);
  tipGeo.translate(0, 0.96, 0);
  setGeomColorByFn(tipGeo, () => cLite.clone().lerp(cTip, 0.6));
  parts.push(tipGeo);
  return mergeGeometries(parts);
}

// ----------------------------------------------------------------------------
//  realistic broadleaf crown: ragged leaf-cluster cards (alpha-tested atlas) + trunk/branches
// ----------------------------------------------------------------------------
let _leafAtlas = null;
function getLeafAtlas() {
  if (_leafAtlas) return _leafAtlas;
  _leafAtlas = makeCanvasTexture(1024, 1024, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H);
    const cell = 512;
    const palettes = [
      ['#31573b', '#416c48', '#568355', '#6e9864', '#88ab76'],
      ['#355d3f', '#47744a', '#5c8c58', '#76a268', '#90b47d'],
      ['#2e543a', '#3e6847', '#527e53', '#689260', '#81a672'],
      ['#386043', '#4b794e', '#61915c', '#7aa76c', '#95b982'],
    ];
    for (let c = 0; c < 4; c++) {
      const rng = mulberry32(911 + c * 53);
      const ox = (c % 2) * cell, oy = Math.floor(c / 2) * cell;
      const cx = ox + cell / 2, cy = oy + cell / 2;
      const lobes = [];
      for (let i = 0; i < 8; i++) {
        const a = rng() * TAU, rr = Math.sqrt(rng()) * cell * 0.17;
        lobes.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr * 0.9, r: cell * (0.12 + rng() * 0.09) });
      }
      lobes.push({ x: cx - cell * 0.03, y: cy - cell * 0.02, r: cell * 0.22 });
      lobes.push({ x: cx + cell * 0.1, y: cy + cell * 0.08, r: cell * 0.17 });
      const pal = palettes[c];
      // dark under-layer first (gives depth), then mid, then bright leaves
      for (let layer = 0; layer < 3; layer++) {
        for (let li = 0; li < lobes.length; li++) {
          const L = lobes[li];
          const n = layer === 0 ? 34 : 46;
          for (let i = 0; i < n; i++) {
            const a = rng() * TAU, rr = Math.sqrt(rng()) * L.r;
            const x = L.x + Math.cos(a) * rr, y = L.y + Math.sin(a) * rr * 0.92;
            const gx = (x - cx) / (cell * 0.34), gy = (y - cy) / (cell * 0.34);
            let shade = clamp(0.5 - gy * 0.36 - gx * 0.2 + (rng() - 0.5) * 0.4 + (layer - 1) * 0.16);
            const rim = rr / L.r;
            if (rim > 0.7 && (gy < 0.05 || gx < 0.05)) shade = clamp(shade + 0.2);
            const ci = clamp(Math.round(shade * (pal.length - 1)), 0, pal.length - 1);
            ctx.fillStyle = pal[ci];
            const len = 10 + rng() * 13, wid = len * (0.4 + rng() * 0.22);
            ctx.save();
            ctx.translate(x, y); ctx.rotate(rng() * TAU);
            ctx.beginPath();
            ctx.moveTo(-len * 0.5, 0);
            ctx.quadraticCurveTo(0, -wid, len * 0.5, 0);
            ctx.quadraticCurveTo(0, wid, -len * 0.5, 0);
            ctx.fill();
            ctx.restore();
          }
        }
      }
      // clip cell to a soft circle
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const R = cell * 0.48;
      const grad = ctx.createRadialGradient(cx, cy, R * 0.84, cx, cy, R);
      grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }, { srgb: true, aniso: 4 });
  return _leafAtlas;
}

function addLeafCrown(partsCards, rng, cx, cy, cz, rx, ry, rz, cardSize, nCards, shadeBase = 0.72, atlasOffset = 0) {
  for (let i = 0; i < nCards; i++) {
    const u = rng() * 2 - 1, th = rng() * TAU;
    const rr = 0.42 + 0.58 * Math.sqrt(rng());
    const sy = Math.sqrt(1 - u * u);
    const px = cx + Math.cos(th) * sy * rx * rr;
    const py = cy + u * ry * rr;
    const pz = cz + Math.sin(th) * sy * rz * rr;
    const cs = cardSize * (0.82 + rng() * 0.36);
    const shade = clamp(shadeBase * (0.62 + u * 0.3 + rr * 0.26 + (rng() - 0.5) * 0.24), 0.25, 1.22);
    for (let c = 0; c < 2; c++) {
      const g = new THREE.PlaneGeometry(cs, cs);
      const cellIdx = (atlasOffset + i + c) % 4;
      const u0 = (cellIdx % 2) * 0.5, v0 = Math.floor(cellIdx / 2) * 0.5;
      const uv = g.getAttribute('uv');
      const flipU = rng() < 0.5, flipV = rng() < 0.5;
      for (let k = 0; k < uv.count; k++) {
        let uu = uv.getX(k), vv = uv.getY(k);
        if (flipU) uu = 1 - uu; if (flipV) vv = 1 - vv;
        uv.setXY(k, u0 + uu * 0.5, v0 + vv * 0.5);
      }
      const e = new THREE.Euler((rng() - 0.5) * 1.1 + (c ? Math.PI / 2.3 : 0), rng() * TAU, (rng() - 0.5) * 0.8, 'YXZ');
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e));
      g.translate(px, py, pz);
      const cnt = g.getAttribute('position').count;
      const cols = new Float32Array(cnt * 3);
      for (let k = 0; k < cnt; k++) { cols[k * 3] = shade; cols[k * 3 + 1] = shade; cols[k * 3 + 2] = shade; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      partsCards.push(g);
    }
  }
}

function addBroadleafTree(partsCards, partsBark, rng, x, y, z, height, spread = 1.0, atlasOffset = 0) {
  const s = height;
  const trunkH = s * 0.46, trunkR = s * 0.042;
  const trunk = new THREE.CylinderGeometry(trunkR * 0.6, trunkR * 1.1, trunkH, 6, 1);
  trunk.translate(x, y + trunkH * 0.5, z);
  setGeomColorByFn(trunk, (p, n) => C('#4a3a2d').lerp(C('#2f241c'), clamp(0.5 - n.x * 0.5)));
  partsBark.push(trunk);
  const crownC = new THREE.Vector3(x, y + s * 0.68, z);
  const rx = s * 0.41 * spread, ry = s * 0.31, rz = s * 0.41 * spread;
  // a few visible branches reaching into the crown
  for (let b = 0; b < 4; b++) {
    const a = rng() * TAU, rr = 0.55 + rng() * 0.3;
    const p0 = new THREE.Vector3(x, y + trunkH * (0.7 + rng() * 0.25), z);
    const p1 = new THREE.Vector3(crownC.x + Math.cos(a) * rx * rr, crownC.y + (rng() - 0.25) * ry * 0.9, crownC.z + Math.sin(a) * rz * rr);
    const dir = p1.clone().sub(p0), len = dir.length();
    const br = new THREE.CylinderGeometry(trunkR * 0.2, trunkR * 0.45, len, 5, 1);
    br.translate(0, len * 0.5, 0);
    br.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    br.translate(p0.x, p0.y, p0.z);
    paintVertexColor(br, C('#3d2e24'));
    partsBark.push(br);
  }
  addLeafCrown(partsCards, rng, crownC.x, crownC.y, crownC.z, rx, ry, rz, s * (0.28 + rng() * 0.08), 44, 0.90, atlasOffset);
}

// far forest neutral shading spruces (hue comes from instanceColor)
function makeFarSpruceGeom(seed, tiers = 7, segs = 6) {
  return makeSpruceGeom(seed, { tiers, segs, detailed: false, neutral: true });
}
function makeFarLeafGeom(seed) {
  const rng = mulberry32(seed);
  const geoms = [];
  const lobes = [[0, 0.66, 0, 0.34], [-0.25, 0.55, 0.05, 0.26], [0.25, 0.57, -0.05, 0.27], [0.03, 0.86, 0.02, 0.24], [-0.05, 0.62, -0.22, 0.24]];
  for (let k = 0; k < lobes.length; k++) {
    const [x, y, z, r] = lobes[k];
    const g = new THREE.IcosahedronGeometry(r * (0.9 + rng() * 0.2), 1);
    g.scale(1.12, 0.88, 1.0); g.translate(x, y, z);
    const pa = g.getAttribute('position');
    const cols = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const yy = clamp((pa.getY(i) - 0.3) / 0.8);
      const b = 0.64 + 0.36 * yy + 0.05 * clamp(pa.getX(i));
      cols[i * 3] = b * 0.92; cols[i * 3 + 1] = b * 0.99; cols[i * 3 + 2] = b * 1.0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geoms.push(g);
  }
  return mergeGeometries(geoms);
}

export function createForest(scene, quality = 'high') {
  const rng = mulberry32(20261);
  const low = quality === 'low';
  // ---- far forest: hazy blue-green spruce silhouettes (instanced, lit, fogged) ----
  const farMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, fog: true, side: THREE.DoubleSide });
  const farGeos = [makeFarSpruceGeom(11, 7, 6), makeFarSpruceGeom(22, 8, 6), makeFarSpruceGeom(33, 6, 6), makeFarSpruceGeom(55, 7, 7)];
  const farLeafGeo = makeFarLeafGeom(44);
  const counts = low ? [110, 105, 95, 90, 40] : [350, 330, 300, 270, 60];
  const nearT = ['#3c605a', '#456a62', '#375954', '#4a7068', '#3f645c'];
  const farT = ['#557e83', '#5e8a8e', '#4f757c', '#658f90', '#709896', '#5c8589'];
  const paleC = new THREE.Color('#a1bcc2');
  function scatter(geo, count, isRound) {
    const inst = new THREE.InstancedMesh(geo, farMat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let placed = 0, guard = 0;
    while (placed < count && guard++ < count * 24) {
      let x, z;
      if (rng() < 0.84) {
        z = lerp(-118, -54, Math.pow(rng(), 0.95)); x = lerp(-152, 148, rng());
        if (!isRound && x > -34 && x < -10 && z > -74 && rng() < 0.22) continue;
      } else {
        const side = rng() < 0.5 ? -1 : 1;
        x = side < 0 ? lerp(-106, -50, rng()) : lerp(54, 118, rng());
        z = lerp(-60, -22, rng());
      }
      let h, w;
      if (isRound) { h = lerp(4.2, 7.8, rng()); w = h * lerp(1.1, 1.5, rng()); }
      else { h = lerp(5.4, 11.0, rng()) * (z < -92 ? 1.06 : 1.0); w = h * lerp(0.56, 0.86, rng()); }
      const y = terrainHeight(x, z) - 0.3;
      p.set(x, y, z); q.setFromEuler(new THREE.Euler(0, rng() * TAU, 0)); s.set(w, h, w);
      m.compose(p, q, s); inst.setMatrixAt(placed, m);
      const far = smoothstep(-64, -110, z);
      const useFar = isRound ? rng() < 0.35 + far * 0.5 : rng() < far;
      const c = new THREE.Color((useFar ? farT : nearT)[Math.floor(rng() * (useFar ? farT.length : nearT.length))]);
      c.lerp(paleC, far * 0.32 + rng() * 0.08);
      c.multiplyScalar(lerp(0.9, 1.1, rng()));
      inst.setColorAt(placed, c);
      placed++;
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.layers.set(1); inst.castShadow = false; inst.receiveShadow = false; inst.frustumCulled = false;
    scene.add(inst);
    return inst;
  }
  for (let gi = 0; gi < 4; gi++) scatter(farGeos[gi], counts[gi], false).name = 'far_forest_' + gi;
  scatter(farLeafGeo, counts[4], true).name = 'far_forest_round';

  // ---- near / mid trees ----
  // 1) outlined-free detailed spruces (vertex-coloured jagged boughs)
  const pineParts = [];
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  function placeInto(parts, geo, x, y, z, h, w, rotY = 0) {
    _p.set(x, y, z); _q.setFromEuler(new THREE.Euler(0, rotY, 0)); _s.set(w, h, w);
    _m.compose(_p, _q, _s);
    const g = geo.clone(); g.applyMatrix4(_m);
    parts.push(g);
  }
  const pineNearGeos = [makeSpruceGeom(101, { tiers: 12, segs: 13, detailed: true }), makeSpruceGeom(102, { tiers: 11, segs: 12, detailed: true }), makeSpruceGeom(103, { tiers: 10, segs: 11, detailed: true })];
  const nearPines = [
    [24, -10, 7.8, 0.9], [31, -14, 9.2, 0.94], [39, -11, 8.4, 0.9], [46, -18, 9.8, 0.94], [22, -23, 9.0, 0.9],
    [35, -28, 10.0, 0.94], [55, -28, 9.6, 0.9], [16, -32, 8.8, 0.88], [64, -12, 9.2, 0.9], [44, 0, 6.4, 0.82],
    [-50, -21, 9.4, 0.92], [-43, -30, 10.0, 0.94], [-60, -32, 10.4, 0.95], [-72, -18, 9.6, 0.92], [-47, -11, 7.4, 0.86],
    [-40.5, -21.5, 7.2, 0.9], [-15.5, -18.5, 6.2, 0.86], [-30.5, -35.0, 8.0, 0.92], [-68.0, -36.0, 9.4, 0.94], [-88.0, -30.0, 9.8, 0.94], [-56.0, -45.0, 9.2, 0.92],
    [-66, -7, 8.6, 0.9], [-86, -26, 10.2, 0.94], [70, -34, 10.4, 0.94], [-20, -38, 8.4, 0.88], [46, -38, 9.8, 0.92],
    [28, 20, 5.2, 0.8], [53, 8, 6.0, 0.82], [-97, -6, 7.6, 0.86], [88, -22, 9.0, 0.9],
  ];
  for (const [x, z, h, wRatio] of nearPines) {
    const y = terrainHeight(x, z) - 0.12;
    placeInto(pineParts, pineNearGeos[Math.floor(rng() * 3)], x, y, z, h, h * wRatio, rng() * TAU);
  }
  const nearPineMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
  const nearMesh = new THREE.Mesh(mergeGeometries(pineParts), nearPineMat);
  nearMesh.layers.set(0); nearMesh.castShadow = true; nearMesh.receiveShadow = true; nearMesh.name = 'near_trees';
  scene.add(nearMesh);

  // 2) broadleaf trees & bushes: leaf-cluster cards + bark
  const cards = [], barks = [];
  const nearLeaf = [
    [-18.4, 12.6, 4.0, 0.98], [-40.2, 15.6, 4.2, 0.96], [-9.0, 6.3, 2.9, 0.86], [-5.2, 14.9, 3.0, 0.86],
    [7.8, 25.4, 3.1, 0.86], [11.5, -10.5, 5.0, 0.98], [18.0, -14.5, 5.6, 1.02], [26.5, -6.5, 4.5, 0.96],
    [42, -9, 5.6, 1.0], [55, -16, 5.0, 0.96], [38, -2.5, 3.6, 0.88], [8.5, -22.0, 5.0, 0.98],
    [-13.5, -21.5, 5.2, 0.98], [78, -10, 5.8, 1.0], [90, 11, 5.4, 0.96], [24.5, 14.5, 3.4, 0.86],
    [86, -9, 5.4, 0.96], [60, 2.5, 4.6, 0.94], [-42.0, -13.0, 4.8, 0.96], [72, 16, 5.2, 0.96],
    [33.5, 18.5, 4.4, 0.94], [47.5, 13.5, 4.8, 0.96], [-34.5, 20.5, 3.6, 0.9], [62, 24, 4.2, 0.92],
    [-53.5, 11.5, 4.2, 0.94], [-63.0, 17.5, 3.8, 0.9], [-48.5, 22.5, 3.4, 0.88], [-71.0, 10.0, 4.4, 0.94], [-58.0, 4.5, 3.8, 0.92],
    [-79.0, 9.5, 4.2, 0.94], [-87.0, 15.5, 3.8, 0.9], [-73.5, 21.0, 3.4, 0.88], [-91.0, 8.0, 4.0, 0.92], [-81.5, 24.5, 3.6, 0.9],
  ];
  for (let i = 0; i < nearLeaf.length; i++) {
    const [x, z, h, wRatio] = nearLeaf[i];
    const y = terrainHeight(x, z) - 0.08;
    addBroadleafTree(cards, barks, rng, x, y, z, h * 1.08, wRatio, i % 4);
  }
  const bushes = [
    [-17.4, 6.9, 1.25], [-19.6, 6.1, 1.0], [-6.0, 8.0, 1.3], [-5.0, 16.8, 1.2], [-15.8, 16.3, 1.2], [-20.4, 11.6, 1.0],
    [-39.4, 12.0, 1.15], [-18.9, 17.4, 1.2], [-3.1, 3.8, 1.2], [4.8, 12.4, 1.1], [14, 6.5, 1.4], [20, -5, 1.6],
    [24.5, 8.5, 1.3], [-3.4, 22.4, 1.1], [6.2, 22.0, 1.1], [10.6, 15.2, 1.0], [-31.0, 16.5, 1.0],
    [-44, 8.5, 1.4], [-12, -14, 1.6], [-34.5, 12.4, 1.2], [-51.0, 16.0, 1.3], [-67.0, 13.0, 1.2], [-76.0, 15.5, 1.4],
    [-85.0, 12.5, 1.3], [-93.0, 17.0, 1.2], [-41.0, 22.0, 1.1], [-21.8, -21.5, 1.2], [-32.8, -21.8, 1.3], [-16.2, -17.0, 1.0], [-38.5, -24.0, 1.2],
  ];
  for (const [x, z, h] of bushes) {
    const y = terrainHeight(x, z);
    addLeafCrown(cards, rng, x, y + h * 0.48, z, h * 0.64, h * 0.48, h * 0.64, h * 0.58, 20, 0.84, Math.floor(rng() * 4));
  }
  const leafAtlas = getLeafAtlas();
  const leafMat = new THREE.MeshLambertMaterial({ map: leafAtlas, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide });
  leafMat.color.setScalar(1.66); // natural sun-lit foliage brightness after sRGB→linear decode
  const leafMesh = new THREE.Mesh(mergeGeometries(cards), leafMat);
  leafMesh.layers.set(0); leafMesh.castShadow = true; leafMesh.receiveShadow = true; leafMesh.frustumCulled = false; leafMesh.name = 'leaf_trees';
  leafMesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafAtlas, alphaTest: 0.42, side: THREE.DoubleSide });
  scene.add(leafMesh);
  const barkMat = vertexColorToonMat();
  const barkMesh = new THREE.Mesh(mergeGeometries(barks), barkMat);
  barkMesh.layers.set(0); barkMesh.castShadow = true; barkMesh.receiveShadow = true; barkMesh.frustumCulled = false; barkMesh.name = 'tree_trunks';
  scene.add(barkMesh);
  return { nearMesh, leafMesh, barkMesh };
}

// ----------------------------------------------------------------------------
//  meadow grass, wildflowers, reeds & lily pads
// ----------------------------------------------------------------------------
function makeGrassTuftGeom(seed = 3) {
  const rng = mulberry32(seed);
  const pos = [], col = [], uv = [], idx = [];
  const blades = 7;
  const cBase = C('#4a643c'), cMid = C('#66834f'), cTip = C('#93a370'), cTipWarm = C('#a4ad82');
  for (let b = 0; b < blades; b++) {
    const a = rng() * TAU, len = 0.48 + rng() * 0.44, bw = 0.028 + rng() * 0.022, bend = (rng() - 0.5) * 0.5 + 0.22, rot = rng() * TAU;
    const dx = Math.cos(rot), dz = Math.sin(rot);
    const sx = -dz, sz = dx;
    const base = idx.length ? pos.length / 3 : 0;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = bw * (1 - t * 0.92);
      const lean = bend * t * t * len;
      const cx = lean * Math.cos(a) + dx * 0.0, cz = lean * Math.sin(a);
      const cy = len * t;
      pos.push(cx - sx * w, cy, cz - sz * w + lean * dz * 0.0); uv.push(0, t);
      pos.push(cx + sx * w, cy, cz + sz * w); uv.push(1, t);
      const c = cBase.clone().lerp(cMid, smoothstep(0.0, 0.55, t)).lerp(t > 0.65 ? cTipWarm : cTip, smoothstep(0.55, 1.0, t));
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (s < segs) {
        const o = base + s * 2;
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function swayToonMaterial(swayAmp = 0.12) {
  const mat = vertexColorToonMat({ ramp: TOON_RAMP_SOFT, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED_TOON.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
          float bendAmt = uv.y * uv.y * ${swayAmp.toFixed(3)};
          transformed.x += sin(uTime * 1.7 + ph) * bendAmt;
          transformed.z += cos(uTime * 1.3 + ph * 1.3) * bendAmt * 0.55;
        #endif
      `);
  };
  mat.customProgramCacheKey = () => 'ghibli_sway_' + swayAmp;
  return mat;
}

export function createMeadow(scene, quality = 'high') {
  const rng = mulberry32(8802);
  const low = quality === 'low';
  // ---- grass tufts (instanced) ----
  const tuftGeos = [makeGrassTuftGeom(3), makeGrassTuftGeom(4)];
  const grassMat = swayToonMaterial(0.13);
  const tuftCount = low ? 3000 : 12200;
  const perType = Math.floor(tuftCount / 2);
  const dummy = new THREE.Object3D();
  for (let gi = 0; gi < 2; gi++) {
    const inst = new THREE.InstancedMesh(tuftGeos[gi], grassMat, perType);
    let n = 0, guard = 0;
    while (n < perType && guard++ < perType * 20) {
      const x = lerp(-94, 62, rng());
      const z = rng() < 0.62 ? lerp(9, 62, Math.pow(rng(), 0.85)) : lerp(-22, 9, rng());
      // avoid pond, rocky crag, lane center where castle walks, and house footprint
      const pdx = (x - POND.x) / (POND.rx + 1.0), pdz = (z - POND.z) / (POND.rz + 0.9);
      if (pdx * pdx + pdz * pdz < 1.0) continue;
      if (Math.hypot(x - HOUSE.x, z - HOUSE.z) < 5.4) continue;
      if (x > -35 && x < 20 && Math.abs(z - 1.5) < 4.8) continue;
      const y = terrainHeight(x, z);
      // denser & taller near the camera-facing foreground
      const near = smoothstep(8, 36, z);
      const sc = lerp(0.5, 1.0, rng()) * lerp(0.85, 1.2, near) * (z > 40 ? 1.15 : 1.0);
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, rng() * TAU, 0);
      dummy.scale.set(sc * lerp(0.85, 1.3, rng()), sc, sc);
      dummy.updateMatrix();
      inst.setMatrixAt(n, dummy.matrix);
      const tint = new THREE.Color().setHSL(lerp(0.18, 0.25, rng()), lerp(0.15, 0.25, rng()), lerp(0.48, 0.60, rng()));
      inst.setColorAt(n, tint);
      n++;
    }
    inst.count = n; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.layers.set(1); inst.frustumCulled = false; inst.name = 'grass_tufts_' + gi;
    scene.add(inst);
  }

  // ---- wildflowers (instanced per species) ----
  const flowerDefs = buildFlowerDefs();
  const flowerTotal = low ? 0.45 : 1.0;
  const flowerSpots = [];
  // clusters: foreground poppies & lupines, midground daisies/yellow/blue
  function scatter(count, region, avoid = true) {
    let made = 0, guard = 0;
    while (made < count && guard++ < count * 25) {
      const x = lerp(region[0], region[1], rng()), z = lerp(region[2], region[3], rng());
      if (avoid) {
        const pdx = (x - POND.x) / (POND.rx + 1.2), pdz = (z - POND.z) / (POND.rz + 1.1);
        if (pdx * pdx + pdz * pdz < 1.0) continue;
        if (Math.hypot(x - HOUSE.x, z - HOUSE.z) < 6.4) continue;
        if (x > -13.5 && x < 20.5 && Math.abs(z - 1.5) < 4.9) continue;
      }
      // cluster tendency
      const cx = x + (rng() - 0.5) * 2.5, cz = z + (rng() - 0.5) * 2.5;
      const fx = rng() < 0.65 ? cx : x, fz = rng() < 0.65 ? cz : z;
      flowerSpots.push({ type: null, x: fx, z: fz, s: lerp(0.75, 1.25, rng()) });
      made++;
    }
  }
  function makeSpecies(type, count, region, prefer) {
    const def = flowerDefs[type];
    const inst = new THREE.InstancedMesh(def.geo, def.mat, count);
    let n = 0, guard = 0;
    while (n < count && guard++ < count * 30) {
      const x = lerp(region[0], region[1], rng()), z = lerp(region[2], region[3], Math.pow(rng(), prefer || 1));
      const pdx = (x - POND.x) / (POND.rx + 1.15), pdz = (z - POND.z) / (POND.rz + 1.05);
      if (pdx * pdx + pdz * pdz < 1.0) continue;
      if (Math.hypot(x - HOUSE.x, z - HOUSE.z) < 5.4) continue;
      if (x > -35 && x < 20 && Math.abs(z - 1.5) < 4.8) continue;
      const y = terrainHeight(x, z);
      const sc = lerp(0.7, 1.2, rng()) * (z > 25 ? 1.12 : 1.0);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rng() * TAU, 0);
      dummy.scale.set(sc, sc * lerp(0.85, 1.2, rng()), sc);
      dummy.updateMatrix();
      inst.setMatrixAt(n, dummy.matrix);
      const tint = def.tint(rng);
      inst.setColorAt(n, tint);
      n++;
    }
    inst.count = n; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.layers.set(1); inst.frustumCulled = false; inst.name = 'flowers_' + type;
    scene.add(inst);
  }
  const nq = (v) => Math.max(10, Math.round(v * flowerTotal));
  // orange & red poppies in foreground (video bottom-left has blurred orange/red flowers)
  makeSpecies('poppy', nq(240), [-88, 16, 11, 56], 0.62);
  // tall purple lupines in foreground center/right
  makeSpecies('lupine', nq(175), [-84, 20, 12, 56], 0.68);
  // daisies & buttercups across the meadow
  makeSpecies('daisy', nq(430), [-90, 26, 6, 56], 0.72);
  makeSpecies('buttercup', nq(330), [-92, 30, -2, 54], 0.8);
  makeSpecies('bluebell', nq(280), [-92, 30, -4, 52], 0.8);

  // ---- pond reeds & lily pads (merged, no outline) ----
  const reedParts = [];
  const rrng = mulberry32(551);
  for (let i = 0; i < 0; i++) { // pond reeds removed with the water
    const a = rrng() * TAU;
    const rr = 0.97 + rrng() * 0.14;
    const x = POND.x + Math.cos(a) * POND.rx * rr, z = POND.z + Math.sin(a) * POND.rz * rr;
    const y = Math.max(WATER_Y - 0.15, terrainHeight(x, z) - 0.1);
    const h = 1.0 + rrng() * 1.5;
    const colr = [C('#6d9e45'), C('#89b554'), C('#4f8549')][Math.floor(rrng() * 3)];
    for (let b = 0; b < 3; b++) {
      const g = new THREE.CylinderGeometry(0.018, 0.04, h * (0.7 + rrng() * 0.4), 4);
      g.translate(x + (rrng() - 0.5) * 0.5, y + h * 0.4, z + (rrng() - 0.5) * 0.4);
      g.rotateZ((rrng() - 0.5) * 0.3); g.rotateX((rrng() - 0.5) * 0.25);
      paintVertexColor(g, colr);
      reedParts.push(g);
    }
    if (rrng() < 0.6) {
      const cat = new THREE.CylinderGeometry(0.06, 0.065, 0.32, 6);
      cat.translate(x + (rrng() - 0.5) * 0.3, y + h * 0.82, z + (rrng() - 0.5) * 0.3);
      paintVertexColor(cat, C('#6e4b32')); reedParts.push(cat);
    }
  }
  // lily pads
  for (let i = 0; i < 0; i++) {
    const a = rrng() * TAU, rr = Math.sqrt(rrng()) * 0.72;
    const x = POND.x + Math.cos(a) * POND.rx * rr, z = POND.z + Math.sin(a) * POND.rz * rr;
    const g = new THREE.CircleGeometry(0.32 + rrng() * 0.28, 10, 0.3, Math.PI * 1.8);
    g.rotateX(-Math.PI / 2); g.rotateY(rrng() * TAU); g.translate(x, WATER_Y + 0.035, z);
    paintVertexColor(g, rrng() < 0.5 ? C('#4f9960') : C('#6cb26d')); reedParts.push(g);
    if (rrng() < 0.3) {
      const fl = new THREE.ConeGeometry(0.13, 0.1, 6); fl.translate(x + 0.15, WATER_Y + 0.11, z + 0.06);
      paintVertexColor(fl, C('#f8d7dd')); reedParts.push(fl);
    }
  }
  if (reedParts.length) {
    const reedMesh = new THREE.Mesh(mergeGeometries(reedParts), vertexColorToonMat({ ramp: TOON_RAMP_SOFT, side: THREE.DoubleSide }));
    reedMesh.layers.set(1); reedMesh.name = 'pond_reeds'; scene.add(reedMesh);
  }
  return {};
}

function buildFlowerDefs() {
  const mat = vertexColorToonMat({ ramp: TOON_RAMP_SOFT, side: THREE.DoubleSide });
  const stem = C('#4f8438'), stemD = C('#3c6a33');
  function addStem(parts, h, r = 0.018, bendX = 0, bendZ = 0) {
    const segs = 3; let prev = new THREE.Vector3(0, 0, 0);
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const p = new THREE.Vector3(bendX * t * t, h * t, bendZ * t * t);
      const len = p.distanceTo(prev);
      const g = new THREE.CylinderGeometry(r * 0.75, r, len, 5);
      g.translate(0, len / 2, 0);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().sub(prev).normalize());
      g.applyQuaternion(q); g.translate(prev.x, prev.y, prev.z);
      setGeomColorByFn(g, (pp, n) => stem.clone().lerp(stemD, clamp(0.5 - n.x * 0.4)));
      parts.push(g); prev = p;
    }
    return prev;
  }
  function leaf(parts, pos, len, w, yaw, tilt, col) {
    const g = new THREE.PlaneGeometry(w, len, 1, 2);
    g.translate(0, len / 2, 0);
    // slight fold & curl
    const pa = g.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i), x = pa.getX(i);
      pa.setZ(i, Math.abs(x) * 0.5 - y * y * 0.4);
    }
    g.computeVertexNormals();
    g.rotateX(tilt); g.rotateY(yaw); g.translate(pos.x, pos.y, pos.z);
    setGeomColorByFn(g, (pp, n) => col.clone().multiplyScalar(0.85 + 0.25 * clamp((pp.y - pos.y) / len)));
    parts.push(g);
  }
  function petalRing(parts, center, n, len, w, tiltOut, col, colBase, yawOff = 0, cup = 0.35) {
    for (let i = 0; i < n; i++) {
      const a = yawOff + i / n * TAU;
      const g = new THREE.PlaneGeometry(w, len, 1, 2);
      // shape petal: narrow at base, wide near tip
      const pa = g.getAttribute('position');
      for (let k = 0; k < pa.count; k++) {
        const x = pa.getX(k), y = pa.getY(k), t = (y + len / 2) / len;
        pa.setX(k, x * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.92)));
        pa.setY(k, t * len);
        pa.setZ(k, -t * t * cup * len * 0.55);
      }
      g.computeVertexNormals();
      g.rotateX(tiltOut); g.rotateY(a); g.translate(center.x, center.y, center.z);
      setGeomColorByFn(g, (pp, nn) => col.clone().lerp(colBase, clamp(0.2 + nn.z * 0.6)));
      parts.push(g);
    }
  }
  function finish(parts) { return mergeGeometries(parts); }

  // --- poppy: orange-red papery petals on tall bending stem ---
  let parts = [];
  let top = addStem(parts, 0.72, 0.026, 0.12, 0.06);
  leaf(parts, new THREE.Vector3(0.0, 0.22, 0.0), 0.34, 0.15, 0.4, 1.12, C('#6b9e45'));
  leaf(parts, new THREE.Vector3(0.02, 0.36, 0.01), 0.3, 0.14, 2.6, 1.0, C('#5b9142'));
  petalRing(parts, top.clone().add(new THREE.Vector3(0, -0.03, 0)), 5, 0.24, 0.22, 1.22, C('#f25c2e'), C('#ffb347'), 0.2, 0.28);
  petalRing(parts, top.clone().add(new THREE.Vector3(0, 0.015, 0)), 4, 0.16, 0.15, 0.95, C('#ff7a3a'), C('#ffd06a'), 0.8, 0.35);
  const poppy = { geo: finish(parts), mat: mat.clone(), tint: (r) => new THREE.Color().setHSL(lerp(0.015, 0.07, r()), lerp(0.76, 0.9, r()), lerp(0.48, 0.57, r())) };

  // --- lupine: tall purple-blue flower spike ---
  parts = [];
  top = addStem(parts, 0.85, 0.024, 0.05, 0.03);
  leaf(parts, new THREE.Vector3(0, 0.12, 0), 0.32, 0.16, 0.6, 1.15, C('#5f9343'));
  leaf(parts, new THREE.Vector3(0, 0.18, 0), 0.3, 0.16, 2.2, 1.1, C('#6aa049'));
  leaf(parts, new THREE.Vector3(0, 0.26, 0), 0.28, 0.15, 4.0, 1.08, C('#548a40'));
  const purple = C('#6a57c4'), purpleL = C('#9482e2'), purpleD = C('#463a9c');
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const y = 0.52 + t * 0.4;
    const r = lerp(0.095, 0.035, t);
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * TAU + i * 0.7;
      const g = new THREE.IcosahedronGeometry(r, 0);
      g.scale(0.75, 1.15, 0.75);
      g.translate(Math.cos(a) * r * 0.85, y + (rng2(i, k) - 0.5) * 0.03, Math.sin(a) * r * 0.85);
      paintVertexColor(g, purple.clone().lerp(purpleL, clamp(t * 0.7 + rng2(i, k) * 0.35)).lerp(purpleD, 0.2));
      parts.push(g);
    }
  }
  const lupine = { geo: finish(parts), mat: mat.clone(), tint: (r) => new THREE.Color().setHSL(lerp(0.68, 0.78, r()), lerp(0.48, 0.68, r()), lerp(0.62, 0.78, r())) };

  // --- daisy: white petals + yellow center ---
  parts = [];
  top = addStem(parts, 0.36, 0.016, 0.02, 0.02);
  leaf(parts, new THREE.Vector3(0, 0.1, 0), 0.22, 0.1, 0.8, 1.15, C('#5c9440'));
  petalRing(parts, top, 9, 0.14, 0.075, 1.28, C('#fffdf4'), C('#f6efd9'), 0.2, 0.15);
  let cg = new THREE.IcosahedronGeometry(0.062, 1); cg.scale(1.2, 0.55, 1.2); cg.translate(top.x, top.y + 0.025, top.z); paintVertexColor(cg, C('#ffcb3b')); parts.push(cg);
  const daisy = { geo: finish(parts), mat: mat.clone(), tint: (r) => new THREE.Color().setHSL(0.12, lerp(0.02, 0.16, r()), lerp(0.94, 1.0, r())) };

  // --- buttercup: small cheerful yellow cup ---
  parts = [];
  top = addStem(parts, 0.3, 0.014, 0.03, 0.02);
  leaf(parts, new THREE.Vector3(0, 0.08, 0), 0.2, 0.12, 0.3, 1.15, C('#619a43'));
  petalRing(parts, top, 5, 0.11, 0.11, 1.05, C('#ffe25a'), C('#ffc233'), 0.5, 0.4);
  cg = new THREE.IcosahedronGeometry(0.04, 0); cg.translate(top.x, top.y + 0.02, top.z); paintVertexColor(cg, C('#e8962f')); parts.push(cg);
  const buttercup = { geo: finish(parts), mat: mat.clone(), tint: (r) => new THREE.Color().setHSL(lerp(0.12, 0.15, r()), lerp(0.82, 0.95, r()), lerp(0.56, 0.67, r())) };

  // --- bluebell / cornflower: blue petals ---
  parts = [];
  top = addStem(parts, 0.32, 0.014, 0.02, 0.02);
  leaf(parts, new THREE.Vector3(0, 0.08, 0), 0.2, 0.08, 1.1, 1.2, C('#588e40'));
  petalRing(parts, top, 6, 0.1, 0.075, 1.15, C('#5d92ef'), C('#9bc3ff'), 0.1, 0.35);
  cg = new THREE.IcosahedronGeometry(0.035, 0); cg.translate(top.x, top.y + 0.03, top.z); paintVertexColor(cg, C('#f4e07a')); parts.push(cg);
  const bluebell = { geo: finish(parts), mat: mat.clone(), tint: (r) => new THREE.Color().setHSL(lerp(0.56, 0.65, r()), lerp(0.62, 0.82, r()), lerp(0.6, 0.74, r())) };

  return { poppy, lupine, daisy, buttercup, bluebell };
}
function rng2(i, k) { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }
