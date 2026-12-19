import * as THREE from 'three';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const easeInOut = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t));
export const TAU = Math.PI * 2;
export const fract = (x) => x - Math.floor(x);

// deterministic RNG
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash2(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}
export function vnoise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
export function fbm2(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise2(x * f, y * f); norm += a; a *= 0.5; f *= 2.03; }
  return s / norm;
}
export function hash3(x, y, z) {
  let n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}
export function vnoise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const n = (dx, dy, dz) => hash3(ix + dx, iy + dy, iz + dz);
  const x00 = lerp(n(0, 0, 0), n(1, 0, 0), ux), x10 = lerp(n(0, 1, 0), n(1, 1, 0), ux);
  const x01 = lerp(n(0, 0, 1), n(1, 0, 1), ux), x11 = lerp(n(0, 1, 1), n(1, 1, 1), ux);
  return lerp(lerp(x00, x10, uy), lerp(x01, x11, uy), uz);
}

export function makeCanvasTexture(w, h, draw, { srgb = true, aniso = 8, repeat = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.needsUpdate = true;
  return t;
}

export function mergeGeometries(geoms) {
  // Normalise everything to non-indexed so mixed indexed / non-indexed inputs merge correctly.
  const list = geoms.filter(Boolean).map(g => (g.index ? g.toNonIndexed() : g));
  const attrs = ['position', 'normal', 'color', 'uv'].filter(a => list.every(g => g.getAttribute(a)));
  let total = 0;
  for (const g of list) total += g.getAttribute('position').count;
  const out = new THREE.BufferGeometry();
  for (const name of attrs) {
    const item = list[0].getAttribute(name).itemSize;
    const arr = new Float32Array(total * item);
    let off = 0;
    for (const g of list) {
      const a = g.getAttribute(name).array;
      arr.set(a, off); off += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, item));
  }
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

export function geoBox(w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}
export function geoCyl(rt, rb, h, seg = 8, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}
export function geoCone(r, h, seg = 8, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  return geoCyl(0.001, r, h, seg, x, y, z, rx, ry, rz);
}
export function geoSphere(r, ws = 10, hs = 8, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const g = new THREE.IcosahedronGeometry(r, 1); // low-poly stylised
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(m);
  return g;
}
export function geoIco(r, detail = 1, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ry = 0) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(m);
  return g;
}
export function paintVertexColor(geom, color) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = geom.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}
export function setGeomColorByFn(geom, fn) {
  // fn(pos:Vector3, normal:Vector3) -> THREE.Color
  const pos = geom.getAttribute('position'), nor = geom.getAttribute('normal');
  const arr = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i);
    const c = fn(p, n);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}
export function disposeGeom(g) { if (g && g.dispose) g.dispose(); }
export function formatTime(sec) { const s = Math.max(0, sec); return s.toFixed(1) + 's'; }

// weld coincident vertices and recompute smooth vertex normals (for organic blobs, rocks, clouds)
export function smoothNormals(geom) {
  const pos = geom.getAttribute('position');
  const map = new Map(); const verts = []; const remap = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = Math.round(pos.getX(i) * 1e4) + '_' + Math.round(pos.getY(i) * 1e4) + '_' + Math.round(pos.getZ(i) * 1e4);
    let id = map.get(k);
    if (id === undefined) { id = verts.length; map.set(k, id); verts.push([pos.getX(i), pos.getY(i), pos.getZ(i)]); }
    remap[i] = id;
  }
  const n = verts.length; const nrm = new Float32Array(n * 3);
  const ix = geom.index ? geom.index.array : null; const cnt = ix ? ix.length : pos.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  for (let t = 0; t < cnt; t += 3) {
    const i0 = remap[ix ? ix[t] : t], i1 = remap[ix ? ix[t + 1] : t + 1], i2 = remap[ix ? ix[t + 2] : t + 2];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;
    a.fromArray(verts[i0]); b.fromArray(verts[i1]); c.fromArray(verts[i2]);
    ab.subVectors(b, a); ac.subVectors(c, a); ab.cross(ac);
    nrm[i0 * 3] += ab.x; nrm[i0 * 3 + 1] += ab.y; nrm[i0 * 3 + 2] += ab.z;
    nrm[i1 * 3] += ab.x; nrm[i1 * 3 + 1] += ab.y; nrm[i1 * 3 + 2] += ab.z;
    nrm[i2 * 3] += ab.x; nrm[i2 * 3 + 1] += ab.y; nrm[i2 * 3 + 2] += ab.z;
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const id = remap[i] * 3; let x = nrm[id], y = nrm[id + 1], z = nrm[id + 2]; const l = Math.hypot(x, y, z) || 1;
    out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  geom.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return geom;
}
