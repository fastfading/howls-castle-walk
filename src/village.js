import * as THREE from 'three';
import { clamp, lerp, smoothstep, mulberry32, TAU, mergeGeometries, paintVertexColor, setGeomColorByFn, makeCanvasTexture, geoBox, geoCyl, geoIco, geoSphere, smoothNormals } from './utils.js';
import { vertexColorToonMat, TOON_RAMP_SOFT, TOON_RAMP, spriteMat, glowMat } from './materials.js';
import { terrainHeight, POND, WATER_Y, HOUSE, HILL } from './terrain.js';

const C = (hex) => new THREE.Color(hex);

// ---------------------------------------------------------------------------
//  batch builder: merges vertex-coloured geometry into one mesh
// ---------------------------------------------------------------------------
class Batch {
  constructor() { this.geoms = []; }
  add(geom, color, matrix = null) {
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    if (matrix) g.applyMatrix4(matrix);
    paintVertexColor(g, color);
    // keep only position, normal, color
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(a)) g.deleteAttribute(a);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    this.geoms.push(g);
    return this;
  }
  box(w, h, d, color, x, y, z, rx = 0, ry = 0, rz = 0, parent = null) {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    if (parent) m.premultiply(parent);
    return this.add(g, color, m);
  }
  cyl(rt, rb, h, seg, color, x, y, z, rx = 0, ry = 0, rz = 0, parent = null) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    if (parent) m.premultiply(parent);
    return this.add(g, color, m);
  }
  ico(r, detail, color, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, parent = null) {
    const g = new THREE.IcosahedronGeometry(r, detail);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
    if (parent) m.premultiply(parent);
    return this.add(g, color, m);
  }
  finish(scene, mat, layer = 0, cast = true, receive = true, name = 'batch') {
    const mesh = new THREE.Mesh(mergeGeometries(this.geoms), mat);
    mesh.layers.set(layer); mesh.castShadow = cast; mesh.receiveShadow = receive; mesh.name = name; mesh.frustumCulled = false;
    scene.add(mesh); return mesh;
  }
}

// half-barrel roof tile: local Z along slope, arc bulges towards +Y, spans X
const _tileGeoCache = new Map();
function halfTubeGeo(r, len, segs = 4) {
  const key = r.toFixed(3) + '_' + len.toFixed(3) + '_' + segs;
  if (_tileGeoCache.has(key)) return _tileGeoCache.get(key);
  const pos = [], idx = [], nor = [];
  for (let s = 0; s <= 1; s++) {
    for (let k = 0; k <= segs; k++) {
      const a = Math.PI * k / segs;
      pos.push(Math.cos(a) * r * 1.12, Math.sin(a) * r, (s - 0.5) * len);
      nor.push(Math.cos(a), Math.sin(a), 0);
    }
  }
  for (let k = 0; k < segs; k++) {
    const a = k, b = k + 1, c = (segs + 1) + k, d = (segs + 1) + k + 1;
    idx.push(a, c, b, b, c, d);
  }
  // back faces doubled (thin clay look)
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  _tileGeoCache.set(key, g);
  return g;
}

const ROOF_COLS = ['#935442', '#864a3b', '#9c5d4a', '#7b4236', '#8f5141', '#716549', '#9b6554'];

function tileBasis(eave, ridge, U) {
  const V = ridge.clone().sub(eave); const L = V.length(); V.normalize();
  const N = new THREE.Vector3().crossVectors(U, V).normalize();
  return { V, N, L };
}
function addRoofSlope(bb, eave, ridge, U, width, rng, { tileR = 0.085, colW = 0.25, rowH = 0.5, overhangSide = 0.0 } = {}) {
  const { V, N, L } = tileBasis(eave, ridge, U);
  // slab
  const slab = new THREE.BoxGeometry(width, 0.16, L + 0.12);
  const M = new THREE.Matrix4().makeBasis(U.clone(), N.clone(), V.clone()).setPosition(eave.clone().lerp(ridge, 0.5).addScaledVector(N, -0.085));
  bb.add(slab, '#572b21', M);
  // caps
  const cols = Math.max(3, Math.round(width / colW));
  const rows = Math.max(2, Math.round(L / rowH));
  const cw = width / cols, dl = L / rows;
  for (let j = 0; j < cols; j++) {
    const u = -width / 2 + (j + 0.5) * cw;
    for (let i = 0; i < rows; i++) {
      const r = tileR * (0.9 + rng() * 0.22);
      const g = halfTubeGeo(r, dl * 1.33, 4);
      const center = eave.clone().addScaledVector(U, u + (rng() - 0.5) * cw * 0.08).addScaledVector(V, (i + 0.62) * dl).addScaledVector(N, r * 0.62 + 0.01);
      // slight tile sag/rotation skipped: aligned tiles read as hand-made rows
      const mt = new THREE.Matrix4().makeBasis(U.clone(), N.clone(), V.clone()).setPosition(center);
      const col = C(ROOF_COLS[Math.floor(rng() * ROOF_COLS.length)]);
      col.offsetHSL(0, 0, (rng() - 0.5) * 0.05);
      bb.add(g, col, mt);
    }
  }
  // eave edge dark fascia is added separately by caller
  return { V, N, L };
}

// gable roof with ridge along X
function addGableRoofX(bb, cx, cz, width, depth, eaveY, ridgeY, rng, opts = {}) {
  const oz = opts.overhangZ ?? 0.55, ox = opts.overhangX ?? 0.48;
  const w = width + ox * 2, ze = depth / 2 + oz;
  const eF = new THREE.Vector3(0, eaveY, ze), rF = new THREE.Vector3(0, ridgeY, 0);
  addRoofSlope(bb, eF.add(new THREE.Vector3(cx, 0, cz)), rF.clone().add(new THREE.Vector3(cx, 0, cz)), new THREE.Vector3(1, 0, 0), w, rng, opts);
  const eB = new THREE.Vector3(0, eaveY, -ze), rB = new THREE.Vector3(0, ridgeY, 0);
  addRoofSlope(bb, eB.add(new THREE.Vector3(cx, 0, cz)), rB.clone().add(new THREE.Vector3(cx, 0, cz)), new THREE.Vector3(-1, 0, 0), w, rng, opts);
  // ridge caps
  const nr = Math.round(w / 0.28);
  for (let i = 0; i < nr; i++) {
    const r = (opts.tileR ?? 0.085) * 1.35;
    const g = halfTubeGeo(r, w / nr * 1.2, 5);
    // local Z along X, local Y up: basis (Xaxis=(0,0,-1), Y=(0,1,0), Z=(1,0,0))
    const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0));
    M.setPosition(cx - w / 2 + (i + 0.5) * w / nr, ridgeY + r * 0.55, cz);
    bb.add(g, C(ROOF_COLS[Math.floor(rng() * ROOF_COLS.length)]).multiplyScalar(0.95), M);
  }
}
// gable roof with ridge along Z (for the cross-gable on the cottage front)
function addGableRoofZ(bb, cx, cz, width, depth, eaveY, ridgeY, rng, opts = {}) {
  const ox = opts.overhangX ?? 0.45, oz = opts.overhangZ ?? 0.35;
  const d = depth + oz * 2, xe = width / 2 + ox;
  // left slope: eave at -X, ridge at x=0
  const eL = new THREE.Vector3(-xe, eaveY, 0), rL = new THREE.Vector3(0, ridgeY, 0);
  addRoofSlope(bb, eL.add(new THREE.Vector3(cx, 0, cz)), rL.clone().add(new THREE.Vector3(cx, 0, cz)), new THREE.Vector3(0, 0, 1), d, rng, opts);
  const eR = new THREE.Vector3(xe, eaveY, 0), rR = new THREE.Vector3(0, ridgeY, 0);
  addRoofSlope(bb, eR.add(new THREE.Vector3(cx, 0, cz)), rR.clone().add(new THREE.Vector3(cx, 0, cz)), new THREE.Vector3(0, 0, -1), d, rng, opts);
  const nr = Math.round(d / 0.26);
  for (let i = 0; i < nr; i++) {
    const r = (opts.tileR ?? 0.085) * 1.32;
    const g = halfTubeGeo(r, d / nr * 1.2, 5);
    const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
    M.setPosition(cx, ridgeY + r * 0.55, cz - d / 2 + (i + 0.5) * d / nr);
    bb.add(g, C(ROOF_COLS[Math.floor(rng() * ROOF_COLS.length)]).multiplyScalar(0.95), M);
  }
}

function gableWallGeo(halfW, height, thick) {
  // triangle prism, base at y=0, apex at y=height, spanning z=±thick/2
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0); shape.lineTo(halfW, 0); shape.lineTo(0, height); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  return g;
}

// ---------------------------------------------------------------------------
//  detailed alpine cottage
// ---------------------------------------------------------------------------
function buildHouseModel(seed, scale = 1, detailed = true, chaletStyle = false) {
  const rng = mulberry32(seed);
  const bb = new Batch();
  const glow = new Batch();
  const W = 7.0, D = 5.0, wallH = 3.0, baseH = 0.68, eaveY = baseH + wallH, ridgeY = eaveY + 2.45;
  const plaster = chaletStyle ? C('#8f6f58') : C('#ddceb2'), plasterWarm = chaletStyle ? C('#9b7b60') : C('#e4d5ba');
  const timber = C('#5a3c2a'), timberD = C('#42291b'), stone = C('#8a877e'), stoneD = C('#6a6963');
  const winGlow = C('#ffbe70').multiplyScalar(1.5);
  // --- stone plinth & walls ---
  bb.box(W + 0.42, baseH, D + 0.42, stone, 0, baseH / 2, 0);
  // individual foundation stones along the front & visible sides
  for (let i = 0; i < 13; i++) {
    const w = 0.55 + rng() * 0.35;
    const x = -W / 2 - 0.15 + (i + 0.5) * (W + 0.3) / 13;
    bb.box(w, 0.38 + rng() * 0.1, 0.18, rng() < 0.5 ? stone : stoneD, x, 0.26 + rng() * 0.08, D / 2 + 0.19 + (rng() - 0.5) * 0.04, 0, 0, (rng() - 0.5) * 0.05);
  }
  bb.box(W, wallH, D, plaster, 0, baseH + wallH / 2, 0);
  // gable triangles left/right
  for (const sx of [-1, 1]) {
    const g = gableWallGeo(D / 2, ridgeY - eaveY, 0.22);
    g.rotateY(Math.PI / 2);
    const M = new THREE.Matrix4().makeTranslation(sx * (W / 2 - 0.11), eaveY, 0);
    bb.add(g, plaster, M);
  }
  // --- timber frame ---
  const T = 0.16, TD = 0.18;
  // front facade (z = D/2 + 0.02)
  const zf = D / 2 + 0.03;
  bb.box(W + 0.22, 0.18, 0.22, timber, 0, baseH + 0.10, zf);
  bb.box(W + 0.22, 0.20, 0.24, timber, 0, eaveY - 0.10, zf);
  for (const sx of [-1, 1]) bb.box(0.22, wallH, 0.22, timber, sx * (W / 2 - 0.05), baseH + wallH / 2, zf);
  // vertical studs & braces on front (keep windows areas clear)
  for (const xx of [-1.05, 1.05, 0.42]) bb.box(0.13, wallH - 0.2, 0.18, timber, xx, baseH + wallH / 2, zf + 0.01);
  bb.box(0.12, 1.7, 0.15, timber, -2.65, baseH + 1.18, zf, 0, 0, -0.45);
  bb.box(0.12, 1.7, 0.15, timber, -1.45, baseH + 1.18, zf, 0, 0, 0.45);
  bb.box(0.12, 1.9, 0.15, timber, 2.86, baseH + 1.25, zf, 0, 0, 0.22);
  // side walls timber
  for (const sx of [-1, 1]) {
    const xf = sx * (W / 2 + 0.02);
    bb.box(0.20, 0.18, D + 0.1, timber, xf, baseH + 0.10, 0);
    bb.box(0.22, 0.2, D + 0.1, timber, xf, eaveY - 0.10, 0);
    for (const zz of [-D / 2 + 0.1, 0, D / 2 - 0.1]) bb.box(0.18, wallH, 0.18, timber, xf, baseH + wallH / 2, zz);
    // gable timbers
    bb.box(0.2, 0.18, 0.2, timber, xf, ridgeY - 0.12, 0);
    bb.box(0.18, 2.7, 0.16, timber, xf, eaveY + 1.05, 0, 0.72 * 0, 0, 0); // king post (visual)
    for (const sz of [-1, 1]) bb.box(0.15, 2.55, 0.16, timber, xf, eaveY + 0.85, sz * D * 0.19, sz * 0.72, 0, 0);
  }
  // --- main roof ---
  addGableRoofX(bb, 0, 0, W, D, eaveY, ridgeY, rng, { overhangZ: 0.6, overhangX: 0.52, tileR: 0.086, colW: 0.25, rowH: 0.52 });
  // eave fascia beams
  bb.box(W + 1.15, 0.15, 0.16, timberD, 0, eaveY - 0.12, D / 2 + 0.60);
  bb.box(W + 1.15, 0.15, 0.16, timberD, 0, eaveY - 0.12, -D / 2 - 0.60);
  // bargeboards on gable ends
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const eave = new THREE.Vector3(sx * (W / 2 + 0.52), eaveY - 0.05, sz * (D / 2 + 0.6));
      const ridge = new THREE.Vector3(sx * (W / 2 + 0.52), ridgeY - 0.02, 0);
      const dir = ridge.clone().sub(eave); const L = dir.length(); dir.normalize();
      const mid = eave.clone().lerp(ridge, 0.5);
      const g = new THREE.BoxGeometry(0.16, 0.20, L + 0.1);
      const Z = dir, X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3().crossVectors(Z, X).normalize();
      const M = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(mid);
      bb.add(g, timberD, M);
    }
  }
  // --- cross gable on right-front ---
  const gx = 2.02, gz = D / 2 + 1.12, gw = 2.15, gd = 2.3, gEave = eaveY + 0.20, gRidge = ridgeY + 0.08;
  // cross-gable front wall (facing +Z) + sides
  const gwf = gableWallGeo(gw / 2, gRidge - gEave, 0.18);
  bb.add(gwf, plasterWarm, new THREE.Matrix4().makeTranslation(gx, gEave, gz - gd / 2 + 0.1));
  bb.box(gw, gEave - 0.55 - baseH, 0.24, plaster, gx, (gEave + 0.55) / 2 + baseH / 2 - 0.1, gz - gd / 2 + 0.08);
  // cross gable timber
  bb.box(0.16, gEave - baseH, 0.2, timber, gx - gw / 2 + 0.06, (gEave + baseH) / 2, gz - gd / 2 + 0.16);
  bb.box(0.16, gEave - baseH, 0.2, timber, gx + gw / 2 - 0.06, (gEave + baseH) / 2, gz - gd / 2 + 0.16);
  bb.box(gw + 0.12, 0.16, 0.22, timber, gx, gEave - 0.04, gz - gd / 2 + 0.16);
  bb.box(0.13, 1.9, 0.15, timber, gx, gEave + 0.85, gz - gd / 2 + 0.14);
  const gzFront = gz - gd / 2 + 0.13;
  // little gable window
  if (detailed) {
    glow.box(0.56, 0.72, 0.06, winGlow, gx, gEave + 0.84, gzFront + 0.06);
    bb.box(0.7, 0.09, 0.14, timber, gx, gEave + 1.22, gzFront + 0.03);
    bb.box(0.7, 0.09, 0.14, timber, gx, gEave + 0.46, gzFront + 0.03);
    for (const s of [-1, 1]) bb.box(0.085, 0.86, 0.14, timber, gx + s * 0.32, gEave + 0.84, gzFront + 0.03);
    bb.box(0.05, 0.72, 0.10, timber, gx, gEave + 0.84, gzFront + 0.08);
    bb.box(0.56, 0.05, 0.10, timber, gx, gEave + 0.84, gzFront + 0.08);
  }
  // door under the cross gable
  const doorCol = C('#7c4a2d'), doorD = C('#5b3622');
  bb.box(1.18, 2.02, 0.13, doorCol, gx, baseH + 0.95, gzFront + 0.02);
  bb.box(1.36, 0.15, 0.20, timber, gx, baseH + 2.02, gzFront + 0.05);
  for (const s of [-1, 1]) bb.box(0.14, 2.08, 0.2, timber, gx + s * 0.62, baseH + 0.96, gzFront + 0.05);
  bb.box(0.05, 1.86, 0.05, doorD, gx, baseH + 0.95, gzFront + 0.10);
  bb.box(0.95, 0.06, 0.05, doorD, gx, baseH + 1.25, gzFront + 0.10);
  bb.box(0.95, 0.06, 0.05, doorD, gx, baseH + 0.65, gzFront + 0.10);
  bb.box(0.10, 0.16, 0.08, C('#e0b35a'), gx + 0.38, baseH + 1.02, gzFront + 0.13);
  // stone step
  bb.box(1.65, 0.20, 0.85, stone, gx, baseH - 0.28, gzFront + 0.56);
  bb.box(1.45, 0.18, 0.60, stoneD, gx, baseH - 0.12, gzFront + 0.34);
  // cross-gable roof (ridge along Z, slopes facing ±X)
  addGableRoofZ(bb, gx, gz - gd / 2 + 0.05, gw, gd + 0.15, gEave, gRidge, rng, { overhangX: 0.42, overhangZ: 0.28, tileR: 0.082, colW: 0.24, rowH: 0.5 });

  // --- main front windows (left & centre) ---
  function windowAt(x, y, w, h, z, opts = {}) {
    // glow pane slightly recessed; frame & mullions in timber
    glow.box(w, h, 0.05, winGlow, x, y, z + 0.025);
    const fw = 0.12, fd = 0.16;
    bb.box(w + fw * 2, fw, fd, timber, x, y + h / 2 + fw / 2, z + 0.04);
    bb.box(w + fw * 2.5, fw * 1.15, fd + 0.08, timber, x, y - h / 2 - fw / 2, z + 0.06);
    for (const s of [-1, 1]) bb.box(fw, h + fw * 2, fd, timber, x + s * (w / 2 + fw / 2), y, z + 0.04);
    bb.box(0.055, h, 0.07, timberD, x, y, z + 0.075);
    bb.box(w, 0.055, 0.07, timberD, x, y, z + 0.075);
    if (opts.cross !== false) { bb.box(w, 0.045, 0.06, timberD, x, y + h * 0.24, z + 0.075); bb.box(w, 0.045, 0.06, timberD, x, y - h * 0.24, z + 0.075); }
  }
  const zMain = D / 2 + 0.055;
  windowAt(-2.0, baseH + 1.62, 1.12, 1.32, zMain);
  windowAt(-0.34, baseH + 1.62, 1.22, 1.32, zMain);
  // side windows (left & right walls) + glow
  glow.box(0.05, 1.15, 0.95, C('#ffb95e').multiplyScalar(1.45), -W / 2 - 0.035, baseH + 1.65, 0.2);
  bb.box(0.14, 1.3, 0.10, timber, -W / 2 - 0.05, baseH + 1.65, 0.2 - 0.52);
  bb.box(0.14, 1.3, 0.10, timber, -W / 2 - 0.05, baseH + 1.65, 0.2 + 0.52);
  bb.box(0.14, 0.10, 1.14, timber, -W / 2 - 0.05, baseH + 1.65 + 0.61, 0.2);
  bb.box(0.14, 0.10, 1.14, timber, -W / 2 - 0.05, baseH + 1.65 - 0.61, 0.2);
  bb.box(0.16, 0.9, 0.06, timberD, -W / 2 - 0.09, baseH + 1.65, 0.2);
  // right side window
  glow.box(0.05, 0.9, 0.8, C('#ffbd64').multiplyScalar(1.4), W / 2 + 0.035, baseH + 1.7, -0.75);
  bb.box(0.14, 1.05, 0.10, timber, W / 2 + 0.05, baseH + 1.7, -0.75 - 0.44);
  bb.box(0.14, 1.05, 0.10, timber, W / 2 + 0.05, baseH + 1.7, -0.75 + 0.44);
  bb.box(0.14, 0.10, 0.98, timber, W / 2 + 0.05, baseH + 1.7 + 0.51, -0.75);
  bb.box(0.14, 0.10, 0.98, timber, W / 2 + 0.05, baseH + 1.7 - 0.51, -0.75);
  // left gable little window (glow)
  glow.box(0.06, 0.62, 0.52, C('#ffb95a').multiplyScalar(1.9), -W / 2 - 0.13, eaveY + 1.05, 0);
  bb.box(0.1, 0.06, 0.62, timber, -W / 2 - 0.15, eaveY + 1.38, 0);
  bb.box(0.1, 0.06, 0.62, timber, -W / 2 - 0.15, eaveY + 0.72, 0);
  bb.box(0.1, 0.72, 0.06, timber, -W / 2 - 0.15, eaveY + 1.05, 0);
  // --- flower boxes with blossoms under front windows ---
  function flowerBox(cx, y, cz, w) {
    bb.box(w, 0.24, 0.34, C('#3d6b5e'), cx, y, cz);
    bb.box(w + 0.08, 0.07, 0.40, C('#6d4b32'), cx, y + 0.13, cz);
    bb.box(w - 0.08, 0.05, 0.28, C('#423326'), cx, y + 0.15, cz);
    const n = Math.round(w / 0.16) + 4;
    for (let i = 0; i < n; i++) {
      const fx = cx - w / 2 + rng() * w, fy = y + 0.22 + rng() * 0.18, fz = cz + (rng() - 0.5) * 0.30;
      const gr = rng() < 0.5 ? '#4f8b3c' : rng() < 0.5 ? '#6da34a' : '#3f7246';
      bb.ico(0.13 + rng() * 0.07, 0, C(gr), fx, fy, fz, 1.15, 0.85, 0.95, rng() * 3);
      // trailing leaf
      if (i % 2 === 0) bb.ico(0.085, 0, C(gr), fx + (rng() - 0.5) * 0.2, y - 0.12 - rng() * 0.28, cz + 0.17 + rng() * 0.07, 0.9, 1.25, 0.7, rng() * 3);
      const fc = ['#ef5e52', '#f78fa0', '#fff0c4', '#f7c64a', '#ef5e52'][Math.floor(rng() * 5)];
      for (let f = 0; f < 2; f++) bb.ico(0.045 + rng() * 0.025, 0, C(fc), fx + (rng() - 0.5) * 0.2, fy + 0.07 + rng() * 0.12, fz + 0.12 + rng() * 0.12, 1, 0.9, 1, rng() * 3);
    }
  }
  if (detailed) {
    flowerBox(-2.0, baseH + 0.62, D / 2 + 0.36, 1.46);
    flowerBox(-0.34, baseH + 0.62, D / 2 + 0.36, 1.52);
  }
  // --- chimney ---
  const chx = -2.25, chz = -0.65, chTop = ridgeY + 0.92;
  bb.box(0.78, 2.4, 0.78, C('#c9b89e'), chx, ridgeY - 0.35, chz);
  bb.box(0.92, 0.18, 0.92, stoneD, chx, chTop - 0.05, chz);
  bb.box(0.66, 0.20, 0.66, C('#5a4a40'), chx, chTop + 0.11, chz);
  if (detailed) {
    // roof snow-guard / little eave brackets under main roof
    for (let i = 0; i < 6; i++) {
      const xx = -W / 2 + 0.3 + i * (W - 0.6) / 5;
      bb.box(0.14, 0.28, 0.6, timberD, xx, eaveY - 0.30, D / 2 + 0.22, 0.62, 0, 0);
    }
    // wood pile at left wall
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5 - r; c++) {
      bb.cyl(0.11, 0.11, 0.72, 6, rng() < 0.5 ? C('#8b5f3b') : C('#a06f44'), -W / 2 - 0.36, 0.2 + r * 0.20, -1.5 + c * 0.24 + r * 0.12, Math.PI / 2, 0, 0);
    }
  }
  // transform whole house by scale
  if (scale !== 1) {
    const m = new THREE.Matrix4().makeScale(scale, scale, scale);
    for (const g of bb.geoms) g.applyMatrix4(m);
    for (const g of glow.geoms) g.applyMatrix4(m);
  }
  return { bb, glow, chTop: chTop * scale, chx: chx * scale, chz: chz * scale, ridgeY: ridgeY * scale, baseH: baseH * scale };
}

// ---------------------------------------------------------------------------
//  rocks, stone wall, wooden fence
// ---------------------------------------------------------------------------
function addBoulder(bb, rng, x, y, z, s, mossy = true, elong = false) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const pos = g.getAttribute('position');
  const seed = rng() * 100;
  const sx = elong ? s * (1.10 + rng() * 0.45) : s * (0.85 + rng() * 0.45), sy = elong ? s * (0.60 + rng() * 0.26) : s * (0.55 + rng() * 0.4), sz = elong ? s * (0.70 + rng() * 0.25) : s * (0.8 + rng() * 0.4);
  const colBase = rng() < 0.4 ? C('#5b5e62') : rng() < 0.6 ? C('#686a6c') : C('#726d65');
  const colDark = C('#34383e'), moss = C('#627746');
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    let px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const nt = Math.sin(px * 4.1 + seed) * Math.cos(py * 3.7 + seed * 1.3) * 0.18 + Math.sin(pz * 5.3 + px * 2.1 + seed * 0.7) * 0.12;
    const n = elong ? nt * 1.35 + Math.sin(py * 6.3 + pz * 4.7 + seed) * 0.06 : nt;
    px *= 1 + n; py *= 1 + n * 0.8; pz *= 1 + n;
    pos.setXYZ(i, px * sx, py * sy, pz * sz);
    const c = colBase.clone().lerp(colDark, clamp(-py * 0.5 + 0.3));
    c.multiplyScalar(0.84 + 0.30 * (0.5 + 0.5 * Math.sin(px * 7.3 + py * 5.1 + seed) * Math.cos(pz * 6.7 - px * 3.3)));
    if (mossy && py > 0.38 && rng() < 0.4) c.lerp(moss, 0.18 + rng() * 0.18);
    colors.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  smoothNormals(g);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y + sy * 0.55, z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.5, rng() * TAU, (rng() - 0.5) * 0.4)), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(a)) g.deleteAttribute(a);
  bb.geoms.push(g);
}

function buildStaticProps(scene, quality = 'high') {
  const rng = mulberry32(4242);
  const bb = new Batch();
  const glow = new Batch();

  // ---------------- main cottage ----------------
  const houseScale = 0.8;
  const houseM = new THREE.Matrix4().compose(new THREE.Vector3(HOUSE.x, terrainHeight(HOUSE.x, HOUSE.z) - 0.04, HOUSE.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.12, 0)), new THREE.Vector3(1, 1, 1));
  const house = buildHouseModel(101, houseScale, quality !== 'low');
  // transform house local geoms by houseM and push into global batches
  for (const g of house.bb.geoms) { const c = g.clone(); c.applyMatrix4(houseM); bb.geoms.push(c); }
  for (const g of house.glow.geoms) { const c = g.clone(); c.applyMatrix4(houseM); glow.geoms.push(c); }
  const chimneyWorld = new THREE.Vector3(house.chx, house.chTop, house.chz).applyMatrix4(houseM);

  // ---------------- hilltop chalets ----------------
  // chalets sit on the hill, which has been pushed back with them (z shifted -16.6)
  const chaletDefs = [
    [-31.8, -26.4, 0.46, 0.20, 311], [-26.8, -23.6, 0.44, 0.34, 322], [-22.2, -24.4, 0.41, 0.10, 333],
    [-17.8, -21.8, 0.35, 0.22, 355], [-35.4, -28.2, 0.33, -0.15, 344],
  ];
  for (const [x, z, sc, ry, seed] of chaletDefs) {
    const y = terrainHeight(x, z) - 0.32;
    const M = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
    const ch = buildHouseModel(seed, sc, false, true);
    for (const g of ch.bb.geoms) { const c = g.clone(); c.applyMatrix4(M); bb.geoms.push(c); }
    for (const g of ch.glow.geoms) { const c = g.clone(); c.applyMatrix4(M); glow.geoms.push(c); }
  }

  // ---------------- boulders around pond, hill cliff & meadow ----------------
  // pond rim rocks (front bank, sides and far bank at the foot of the rocky hill)
  const pondRocks = [];
  for (let i = 0; i < 0; i++) { // pond rim rocks removed
    const a = (i / 26) * TAU + 0.12;
    if (Math.sin(a) < -0.12) continue; // far bank is covered by the crag ledge
    if (i % 6 === 2) continue;
    const rr = 0.98 + rng() * 0.2;
    const x = POND.x + Math.cos(a) * (POND.rx + 0.35) * rr, z = POND.z + Math.sin(a) * (POND.rz + 0.25) * rr;
    const s = 0.32 + rng() * 0.42;
    const y = Math.max(WATER_Y - 0.2, terrainHeight(x, z) - 0.3 * s);
    addBoulder(bb, rng, x, y, z, s, true);
  }
  // big basalt outcrop on the front face of the rocky hill (behind pond)
  const cliffDefs = [
    // upper rim right below the hilltop chalets
    [-36.6, 0.6, 1.9, 1], [-33.6, 0.2, 2.1, 0], [-30.6, 0.0, 2.2, 1], [-27.4, -0.1, 2.1, 0], [-24.2, 0.0, 2.15, 1], [-21.0, 0.4, 2.0, 0], [-18.2, 1.0, 1.6, 1], [-16.0, 1.7, 1.2, 0],
    // middle tier
    [-36.0, 1.9, 2.0, 0], [-32.8, 1.6, 2.3, 1], [-29.4, 1.5, 2.4, 0], [-26.0, 1.5, 2.3, 1], [-22.6, 1.7, 2.2, 0], [-19.4, 2.1, 1.9, 1], [-17.0, 2.6, 1.5, 0],
    // bottom ledge rising out of the far pond bank
    [-35.0, 3.4, 2.1, 1], [-31.8, 3.1, 2.45, 0], [-28.4, 2.9, 2.65, 1], [-25.0, 3.0, 2.5, 0], [-21.8, 3.3, 2.2, 1], [-19.0, 3.8, 1.8, 0], [-16.8, 4.3, 1.4, 1],
  ];
  void cliffDefs; // crag boulders removed (grass hill stays)
  // meadow stones & foreground rocks
  const meadowRocks = [
    [-9.5, 15.5, 0.65], [-15.8, 16.2, 0.45], [-4.2, 17.2, 0.5], [3.5, 15.6, 0.55], [8.6, 12.2, 0.48],
    [-21.8, 12.6, 0.7], [-25.5, 12.9, 0.55], [11.0, 18.5, 0.6], [16.5, 8.5, 0.7], [-12.4, 19.8, 0.4],
    [-38.5, 24.0, 1.1], [-25.0, 26.5, 0.6], [7.0, 26.5, 0.55], [-2.0, 24.8, 0.42], [14.2, 22.8, 0.5],
  ];
  for (const [x, z, s] of meadowRocks) addBoulder(bb, rng, x, terrainHeight(x, z) - 0.22 * s, z, s * 0.72, true);

  // ---------------- dry-stone wall ----------------
  function stoneWall(x0, z0, x1, z1, h = 0.62) {
    const len = Math.hypot(x1 - x0, z1 - z0); const n = Math.round(len / 0.55);
    const ang = Math.atan2(x1 - x0, z1 - z0);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n; const x = lerp(x0, x1, t), z = lerp(z0, z1, t);
      const y = terrainHeight(x, z);
      const rows = 2;
      for (let r = 0; r < rows; r++) {
        const c = rng() < 0.5 ? C('#8d8e88') : rng() < 0.5 ? C('#777a76') : C('#9fa09a');
        const w = 0.48 + rng() * 0.22, hh = 0.28 + rng() * 0.08, d = 0.46 + rng() * 0.12;
        bb.ico(0.5, 0, c, x + (rng() - 0.5) * 0.08, y + 0.16 + r * 0.3, z + (rng() - 0.5) * 0.05, w, hh * 1.8, d, ang + (rng() - 0.5) * 0.1);
      }
    }
  }
  stoneWall(-4.4, 10.2, 8.6, 9.5, 0.6);
  stoneWall(-42.8, 18.6, -38.8, 16.4, 0.55);
  stoneWall(10.5, 9.8, 18.5, 7.6, 0.5);

  // ---------------- wooden fence around pond / meadow ----------------
  function fence(x0, z0, x1, z1, posts = 8, h = 1.05) {
    const wood = C('#8c6644'), woodD = C('#6e4e35');
    const ang = Math.atan2(x1 - x0, z1 - z0);
    let prev = null;
    for (let i = 0; i < posts; i++) {
      const t = i / (posts - 1);
      const x = lerp(x0, x1, t), z = lerp(z0, z1, t), y = terrainHeight(x, z);
      bb.box(0.14, h, 0.14, rng() < 0.5 ? wood : woodD, x, y + h / 2 - 0.05, z, 0, ang, (rng() - 0.5) * 0.08);
      bb.ico(0.09, 0, woodD, x, y + h - 0.02, z, 1, 0.8, 1);
      const cur = new THREE.Vector3(x, y, z);
      if (prev) {
        for (const hy of [h * 0.72, h * 0.38]) {
          const p0 = prev.clone().add(new THREE.Vector3(0, hy, 0)), p1 = cur.clone().add(new THREE.Vector3(0, hy, 0));
          const mid = p0.clone().lerp(p1, 0.5); const dir = p1.clone().sub(p0); const L = dir.length(); dir.normalize();
          const g = new THREE.BoxGeometry(0.075, 0.10, L + 0.08);
          const Z = dir, X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3().crossVectors(Z, X).normalize();
          const M = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(mid);
          bb.add(g, wood.clone().lerp(woodD, rng() * 0.5), M);
        }
      }
      prev = cur;
    }
  }
  fence(-39.0, 17.4, -19.4, 17.8, 10, 1.0);
  fence(-44.0, 19.8, -39.0, 17.4, 4, 0.95);
  fence(11.0, 10.8, 20.0, 8.8, 6, 0.92);
  fence(-3.8, 19.8, 6.2, 18.9, 8, 0.92);
  fence(-62.0, 12.6, -46.5, 14.6, 7, 0.92);
  fence(-82.0, 15.2, -65.0, 12.8, 7, 0.92);

  const mat = vertexColorToonMat({ ramp: TOON_RAMP_SOFT });
  const staticMesh = bb.finish(scene, mat, 0, true, true, 'village_static');
  const glowMatV = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
  const glowMesh = new THREE.Mesh(mergeGeometries(glow.geoms), glowMatV);
  glowMesh.layers.set(1); glowMesh.name = 'village_windows'; scene.add(glowMesh);
  return { staticMesh, glowMesh, chimneyWorld };
}

// ---------------------------------------------------------------------------
//  sheep (fluffy white blobs with dark faces & legs), some grazing
// ---------------------------------------------------------------------------
function makeSheepGeometry(seed, rng) {
  const bb = new Batch();
  const wool = C('#f4f0e6'), woolSh = C('#dcd6c7'), face = C('#4e433d'), leg = C('#3f3834');
  // fluffy body: cluster of soft spheres
  const bodyBlobs = [[0, 0.66, 0, 0.46, 0.38, 0.34], [-0.28, 0.6, 0.02, 0.30, 0.28, 0.28], [0.30, 0.62, -0.02, 0.32, 0.29, 0.29],
    [0.02, 0.82, 0.02, 0.30, 0.26, 0.26], [-0.12, 0.58, 0.22, 0.25, 0.24, 0.23], [0.14, 0.58, -0.22, 0.27, 0.24, 0.24],
    [-0.34, 0.55, -0.14, 0.22, 0.2, 0.2], [0.36, 0.56, 0.13, 0.22, 0.2, 0.2]];
  for (const [x, y, z, r] of bodyBlobs) {
    bb.ico(r, 1, rng() < 0.35 ? woolSh : wool, x, y, z, 1.08, 0.95, 1.05, rng() * 2);
  }
  // legs
  for (const [x, z] of [[-0.24, 0.16], [0.24, 0.16], [-0.22, -0.15], [0.25, -0.15]]) bb.cyl(0.065, 0.075, 0.42, 6, leg, x, 0.21, z);
  // head group geometry returned separately for bobbing? build head as own batch
  return { bodyBb: bb, wool, woolSh, face, leg };
}
function makeSheepHeadGeo(rng) {
  const bb = new Batch();
  const face = C('#4e433d'), faceL = C('#6a5a4f'), wool = C('#f4f0e6');
  bb.ico(0.25, 1, face, 0.38, 0.02, 0, 1.15, 0.95, 0.85, 0.2);
  bb.ico(0.23, 1, wool, 0.14, 0.12, 0, 1.05, 1.0, 1.0, 0.4);
  bb.ico(0.11, 1, faceL, 0.55, -0.08, 0.13, 1.0, 0.75, 0.65, 0.3);
  bb.ico(0.11, 1, faceL, 0.55, -0.08, -0.13, 1.0, 0.75, 0.65, -0.3);
  bb.ico(0.085, 0, face, 0.31, 0.20, 0.25, 0.6, 1.35, 0.8, 0.3);
  bb.ico(0.085, 0, face, 0.31, 0.20, -0.25, 0.6, 1.35, 0.8, -0.3);
  return bb;
}

function buildSheep(scene) {
  const rng = mulberry32(787);
  const mat = vertexColorToonMat({ ramp: TOON_RAMP_SOFT });
  const defs = [
    [-5.8, 10.2, 4.6, 1.0, 0], [-2.6, 10.8, 5.6, 1.0, 1], [0.8, 10.6, 5.2, 0.95, 0], [4.8, 10.2, 4.9, 1.0, 1],
    [8.6, 12.0, 5.4, 1.0, 0], [-17.6, 13.2, 5.0, 0.95, 1], [-1.2, 14.6, 5.2, 1.0, 0], [3.4, 15.4, 4.4, 0.92, 1],
    [7.4, 16.8, 4.9, 1.0, 0], [-3.8, 19.6, 4.4, 0.95, 1], [1.4, 21.2, 4.7, 0.9, 0], [10.8, 19.4, 4.2, 0.9, 1],
    [-19.2, 19.6, 5.8, 0.9, 0], [14.2, 14.6, 4.8, 0.95, 1], [-24.5, 13.5, 5.4, 0.95, 1], [-31.5, 17.5, 5.0, 0.9, 0], [-38.5, 11.0, 5.6, 0.95, 1], [-43.0, 16.5, 4.8, 0.9, 0], [-27.0, 22.5, 5.2, 0.9, 1],
    [-50.5, 9.6, 5.2, 0.95, 0], [-56.5, 15.8, 4.8, 0.9, 1], [-63.5, 8.8, 5.6, 0.9, 0], [-68.0, 17.5, 4.6, 0.95, 1], [-75.0, 11.5, 5.4, 0.9, 0], [-58.0, 22.0, 5.0, 0.9, 1], [-47.0, 21.0, 5.2, 0.92, 0], [-79.5, 20.5, 4.8, 0.9, 1],
  ];
  const sheep = [];
  for (let i = 0; i < defs.length; i++) {
    const [x, z, yaw, sc, lamb] = defs[i];
    const y = terrainHeight(x, z);
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = yaw;
    const body = makeSheepGeometry(i + 1, rng);
    const bodyMesh = body.bodyBb.finish(g, mat, 0, true, true, 'sheep_body_' + i);
    bodyMesh.geometry = smoothNormals(bodyMesh.geometry);
    // head as child group pivoting near neck
    const headPivot = new THREE.Group(); headPivot.position.set(0.36, 0.72, 0);
    const hb = makeSheepHeadGeo(rng);
    const hm = hb.finish(headPivot, mat, 0, true, true, 'sheep_head_' + i);
    hm.geometry = smoothNormals(hm.geometry);
    g.add(headPivot);
    g.scale.setScalar(sc * (lamb ? 0.68 : 1.0));
    scene.add(g);
    sheep.push({ group: g, head: headPivot, baseHead: 0, phase: rng() * TAU, speed: 0.7 + rng() * 0.8, grazing: rng() < 0.6, x, z });
  }
  return sheep;
}

// ---------------------------------------------------------------------------
//  foreground soft bokeh flowers (camera-attached, like shallow DOF in the film cut)
// ---------------------------------------------------------------------------
export function createForegroundBokeh(camera) {
  const group = new THREE.Group();
  camera.add(group);
  function softFlowerTex(kind) {
    return makeCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cols = {
        poppy: ['#e8622f', '#d6502a', '#ef9a3e', '#c03c28'], lupine: ['#7e68c6', '#6154b4', '#a897dc', '#473b8e'],
        daisy: ['#f7f2e2', '#f2e3bf', '#f2cd55'], blue: ['#6f93d6', '#5572c2', '#a3bce6'], grass: ['#6f9e45', '#8fb553', '#4a813b'],
      }[kind];
      ctx.filter = 'blur(9px)';
      if (kind === 'grass') {
        for (let i = 0; i < 8; i++) {
          ctx.strokeStyle = cols[i % cols.length]; ctx.lineWidth = 7 + Math.random() * 6; ctx.lineCap = 'round';
          const x = w * (0.2 + Math.random() * 0.6), top = h * (0.05 + Math.random() * 0.35);
          ctx.beginPath(); ctx.moveTo(x, h); ctx.quadraticCurveTo(x + (Math.random() - 0.5) * 110, h * 0.55, x + (Math.random() - 0.5) * 140, top); ctx.stroke();
        }
      } else {
        // big soft blossom at centre (plus a smaller companion)
        const draw = (cx, cy, R) => {
          for (let p = 0; p < 5; p++) {
            const a = p / 5 * TAU + 0.3; const px = cx + Math.cos(a) * R * 0.55, py = cy + Math.sin(a) * R * 0.55;
            for (let j = 0; j < 2; j++) {
              const rad = ctx.createRadialGradient(px, py, 0, px, py, R * 0.70);
              rad.addColorStop(0, cols[(p + j) % cols.length]); rad.addColorStop(0.5, cols[(p + j) % cols.length]); rad.addColorStop(1, 'rgba(255,255,255,0)');
              ctx.fillStyle = rad; ctx.beginPath(); ctx.ellipse(px, py, R * 0.70, R * 0.52, a + j * 0.5, 0, TAU); ctx.fill();
            }
          }
          const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.5);
          core.addColorStop(0, kind === 'daisy' ? '#ffcf45' : '#ffe7a3'); core.addColorStop(1, 'rgba(255,220,140,0)');
          ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, 0, TAU); ctx.fill();
        };
        draw(w * 0.5, h * 0.5, w * 0.42);
        draw(w * 0.22, h * 0.72, w * 0.22);
      }
    }, { srgb: true, aniso: 1 });
  }
  const puffs = [];
  const rng = mulberry32(31);
  function add(kind, x, y, scale, z, opacity = 1) {
    const mat = new THREE.SpriteMaterial({ map: softFlowerTex(kind), color: 0xffffff, transparent: true, opacity: opacity * 0.64, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
    const sp = new THREE.Sprite(mat); sp.position.set(x, y, z); sp.scale.set(scale * 0.9, scale * 0.9, 1); sp.renderOrder = 30; sp.layers.set(2);
    group.add(sp); puffs.push({ sp, baseX: x, baseY: y, phase: rng() * TAU, amp: 0.008 + rng() * 0.01, z, opacity });
  }
  // positions in camera space for vertical FOV 34°: at z=-1, half-height = tan(17°)=0.306, half-width 0.543
  // soft, out-of-focus flowers & grass hugging the bottom edge (shallow DOF like the film cut)
  add('grass', -0.43, -0.296, 0.12, -1.02, 0.80);
  add('grass', 0.46, -0.296, 0.11, -1.02, 0.76);
  add('poppy', -0.40, -0.274, 0.060, -0.97, 0.90);
  add('poppy', -0.49, -0.256, 0.044, -0.96, 0.80);
  add('lupine', 0.40, -0.262, 0.050, -0.97, 0.86);
  add('lupine', 0.47, -0.276, 0.040, -0.96, 0.78);
  add('daisy', -0.23, -0.29, 0.034, -0.97, 0.80);
  add('blue', 0.25, -0.29, 0.034, -0.97, 0.80);
  add('poppy', 0.12, -0.288, 0.032, -0.97, 0.72);
  add('daisy', -0.09, -0.292, 0.030, -0.96, 0.72);
  add('lupine', -0.53, -0.284, 0.038, -0.98, 0.72);
  group.visible = true;
  return { group, puffs, update(elapsed, aspect) {
    // narrower aspect: compress x toward the corners and drop y lower so they hug the bottom edge
    const sx = clamp(aspect / 1.25, 0.3, 1.0);
    const sy = lerp(1.0, 1.32, clamp((1.25 - aspect) / 0.6, 0, 1));
    for (const p of puffs) {
      p.sp.position.x = p.baseX * sx + Math.sin(elapsed * 0.7 + p.phase) * p.amp;
      p.sp.position.y = p.baseY * sy + Math.cos(elapsed * 0.55 + p.phase * 1.3) * p.amp * 0.7;
      p.sp.material.opacity = p.opacity * 0.64 * (0.88 + 0.12 * Math.sin(elapsed * 0.4 + p.phase));
    }
  } };
}

// ---------------------------------------------------------------------------
//  village entry point + chimney smoke + per-frame updates
// ---------------------------------------------------------------------------
function makeChimneySmoke(scene, origin, quality) {
  const tex = makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h); ctx.filter = 'blur(9px)';
    for (let i = 0; i < 8; i++) {
      const x = 64 + (Math.random() - 0.5) * 30, y = 68 + (Math.random() - 0.5) * 40, r = 20 + Math.random() * 20;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.42)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
  }, { srgb: false, aniso: 1 });
  const puffs = [];
  const n = quality === 'low' ? 7 : 12;
  for (let i = 0; i < n; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xf2ede6, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
    sp.layers.set(2); sp.renderOrder = 4; scene.add(sp);
    puffs.push({ sp, age: Math.random() * 5.0, life: 4.5 + Math.random() * 1.6, seed: Math.random() });
  }
  return { update(dt, clear) {
    for (const p of puffs) {
      p.age += dt; if (p.age > p.life) p.age -= p.life;
      const t = p.age / p.life;
      const rise = t * 6.0;
      p.sp.position.set(origin.x + Math.sin(t * 4.2 + p.seed * 6) * 0.32 + t * 2.4 + p.seed * 0.4, origin.y + rise * 1.0, origin.z + Math.cos(t * 3.1 + p.seed * 5) * 0.3);
      const sc = 0.36 + t * 2.0;
      p.sp.scale.set(sc * 0.95, sc * 1.12, 1);
      p.sp.material.opacity = 0.24 * smoothstep(0, 0.14, t) * (1 - smoothstep(0.42, 1, t));
      p.sp.material.color.setRGB(0.90 + 0.06 * clear, 0.88 + 0.06 * clear, 0.87 + 0.07 * clear);
      p.sp.material.rotation = p.seed * 4 + t * 0.4;
    }
  } };
}

export function createVillage(scene, camera, quality = 'high') {
  const props = buildStaticProps(scene, quality);
  const sheep = buildSheep(scene);
  const smoke = makeChimneySmoke(scene, props.chimneyWorld, quality);
  const bokeh = createForegroundBokeh(camera);
  // update sheep grazing
  function update(dt, elapsed, clear) {
    smoke.update(dt, clear);
    for (const s of sheep) {
      const a = elapsed * s.speed + s.phase;
      if (s.grazing) s.head.rotation.z = -0.55 + 0.32 * Math.sin(a * 0.65) + 0.06 * Math.sin(a * 2.1);
      else s.head.rotation.z = 0.10 * Math.sin(a * 0.5);
      s.head.rotation.y = 0.12 * Math.sin(a * 0.3);
      // gentle nibbling bounce
      s.head.position.y = 0.72 + 0.025 * Math.sin(a * 1.7);
    }
  }
  return { ...props, sheep, smoke, bokeh, update };
}
