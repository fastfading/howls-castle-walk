import * as THREE from 'three';
import { clamp, lerp, smoothstep, mulberry32, fbm2, vnoise2, TAU } from './utils.js';

function peak(x, c, w) { return Math.exp(-Math.pow(Math.abs(x - c) / w, 1.7)); }

function mountainHeight(x, z) {
  const crestZ = -274 + 16 * Math.sin(x * 0.018 + 0.4);
  const dz = z - crestZ;
  const cross = Math.exp(-Math.pow(dz / (dz > 0 ? 92 : 122), 2));
  // peaks laid out for the 16:9 stage: jagged snowy cluster on the left, low saddle centre, big craggy massif right
  let prof = 0;
  prof += 42 * peak(x, -152, 20) + 58 * peak(x, -130, 16) + 76 * peak(x, -108, 15) + 66 * peak(x, -84, 13) + 58 * peak(x, -62, 13) + 44 * peak(x, -42, 13) + 34 * peak(x, -22, 12);
  prof += 22 * peak(x, 0, 14) + 27 * peak(x, 18, 12) + 30 * peak(x, 36, 12);
  prof += 40 * peak(x, 56, 10) + 54 * peak(x, 74, 10) + 84 * peak(x, 94, 11) + 52 * peak(x, 112, 10) + 66 * peak(x, 134, 12) + 46 * peak(x, 158, 15) + 38 * peak(x, 190, 20) + 30 * peak(x, 228, 24);
  prof += 7;
  prof *= 0.71 * lerp(0.98, 0.88, smoothstep(8, 52, x));
  // crags, spurs and erosion ribs
  const crag = fbm2(x * 0.05 + 2.0, z * 0.045 + 5.0, 4);
  const ridg = 1 - Math.abs(vnoise2(x * 0.085 + z * 0.016, z * 0.07 - x * 0.012) * 2 - 1);
  const ridg2 = 1 - Math.abs(vnoise2(x * 0.21 + z * 0.04, z * 0.15 - x * 0.03) * 2 - 1);
  const ribs = 1 - Math.abs(vnoise2(x * 0.42 + z * 0.11, z * 0.32 - x * 0.05) * 2 - 1);
  const shape = 0.74 + 0.26 * crag + 0.30 * (ridg - 0.5) + 0.22 * (ridg2 - 0.5) + 0.16 * (ribs - 0.5);
  const y = cross * prof * shape;
  // secondary front foothill ridge
  const foothill = Math.exp(-Math.pow((z + 204) / 34, 2)) * (8 + 8 * fbm2(x * 0.04 + 8.0, 3.0, 3) + 10 * peak(x, -112, 26) + 9 * peak(x, 108, 28) + 6 * peak(x, 18, 18));
  return Math.max(0, y * smoothstep(-135, -168, z) + foothill * 0.58);
}

export function createMountains(scene) {
  const xs = [], zs = [];
  const NX = 224, NZ = 64;
  for (let i = 0; i < NX; i++) xs.push(lerp(-310, 320, i / (NX - 1)));
  for (let j = 0; j < NZ; j++) zs.push(lerp(-402, -128, j / (NZ - 1)));
  const dx = xs[1] - xs[0], dz = zs[1] - zs[0];
  const H = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = mountainHeight(xs[i], zs[j]);
  const pos = new Float32Array(NX * NZ * 3), col = new Float32Array(NX * NZ * 3);
  const C = (h) => new THREE.Color(h);
  // albedo palette (lit by the real sun + hemisphere light)
  const snowLit = C('#f1f4fa'), snowBlue = C('#bfcfe9');
  const rockA = C('#878b98'), rockB = C('#5f6981'), rockD = C('#363f58'), rockDark = C('#252d44');
  const forestA = C('#46705f'), forestB = C('#365c54');
  const haze = C('#c3d4ea');
  const tmp = new THREE.Color(), tmp2 = new THREE.Color();
  let k = 0;
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const x = xs[i], z = zs[j], h = H[j * NX + i];
      pos[k * 3] = x; pos[k * 3 + 1] = h + 1.0; pos[k * 3 + 2] = z;
      const i0 = Math.max(0, i - 1), i1 = Math.min(NX - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(NZ - 1, j + 1);
      const gx = (H[j * NX + i1] - H[j * NX + i0]) / ((i1 - i0) * dx);
      const gz = (H[j1 * NX + i] - H[j0 * NX + i]) / ((j1 - j0) * dz);
      const slope = Math.sqrt(gx * gx + gz * gz);
      const n1 = fbm2(x * 0.055 + 3.0, z * 0.06 + 7.0, 4);
      const n2 = fbm2(x * 0.2 + 1.0, z * 0.2 + 2.0, 3);
      const n3 = fbm2(x * 0.46 + 5.0, z * 0.42 + 1.0, 3);
      const n4 = fbm2(x * 1.15 + 2.0, z * 0.95 + 6.0, 2);
      // exposed rock: grey strata with crevices & darker gullies
      tmp.copy(rockA).lerp(rockB, smoothstep(0.34, 0.7, n2 + (n3 - 0.5) * 0.5)).lerp(rockD, smoothstep(0.55, 0.82, 1 - n3 + (n4 - 0.5) * 0.6) * 0.62).lerp(rockDark, smoothstep(0.62, 0.95, slope) * 0.35);
      // snow: heavy on upper, gentler slopes; steep rock faces stay bare with snow streaks in the gullies
      const snowLine = 18 + 9 * (n1 - 0.5) * 2 + 7 * smoothstep(-12, -72, x) + (h > 46 ? -3 : 0);
      const drift = h + (n2 - 0.5) * 14 + (n3 - 0.5) * 8;
      let snowAmt = smoothstep(snowLine - 4, snowLine + 5, drift - slope * 36);
      snowAmt = clamp(snowAmt + smoothstep(0.60, 0.86, n3) * smoothstep(0.55, 1.1, slope) * 0.5 * smoothstep(snowLine - 16, snowLine, drift), 0, 1);
      tmp2.copy(snowLit).lerp(snowBlue, smoothstep(0.42, 0.86, slope) * 0.55 + (n4 - 0.5) * 0.3);
      tmp.lerp(tmp2, snowAmt);
      // forested foothills at the base
      const forestAmt = smoothstep(16, 5, h) * smoothstep(-140, -172, z);
      tmp2.copy(forestA).lerp(forestB, smoothstep(0.3, 0.7, n3));
      tmp.lerp(tmp2, forestAmt * 0.85);
      // aerial perspective baked into the albedo (low altitude mist + distance)
      const hazeAmt = clamp(0.05 + 0.24 * smoothstep(22, 3, h) + 0.05 * smoothstep(-280, -395, z) + (n1 - 0.5) * 0.04, 0, 0.42);
      tmp.lerp(haze, hazeAmt);
      tmp.multiplyScalar(0.92 + 0.14 * n4);
      col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
      k++;
    }
  }
  const idx = [];
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
    const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
    if ((i + j) % 2 === 0) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.94, metalness: 0.0, fog: false, envMapIntensity: 0.35 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.set(1); mesh.name = 'snow_mountains'; mesh.frustumCulled = false;
  scene.add(mesh);

  // ---- procedural soft mist texture (billowy top, flat fading base) ----
  const mistTex = makeMistTexture(917, 1024, 160);
  mistTex.wrapS = THREE.RepeatWrapping; mistTex.wrapT = THREE.ClampToEdgeWrapping;

  const mistLayers = [];
  const defs = [
    { y: 11.5, z: -186, w: 540, h: 17, op: 0.88, speed: 2.0, k: 1.0 },
    { y: 17.5, z: -214, w: 580, h: 15, op: 0.52, speed: 1.4, k: 0.8 },
    { y: 8.0, z: -152, w: 480, h: 10, op: 0.5, speed: 2.7, k: 0.72 },
  ];
  for (const d of defs) {
    const m = new THREE.MeshBasicMaterial({ map: mistTex, color: new THREE.Color('#ffffff'), transparent: true, opacity: d.op, depthWrite: false, fog: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh2 = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), m);
    mesh2.position.set(0, d.y, d.z); mesh2.layers.set(2); mesh2.renderOrder = 2;
    mesh2.userData = d;
    scene.add(mesh2); mistLayers.push(mesh2);
  }
  // low veils drifting in front of the far treeline
  const mistB = [];
  const defsB = [
    { y: 10.5, z: -142, w: 520, h: 12, k: 0.62 },
    { y: 14.0, z: -154, w: 560, h: 11, k: 0.52 },
    { y: 8.5, z: -126, w: 430, h: 8, k: 0.42 },
    { y: 16.5, z: -168, w: 500, h: 9, k: 0.36 },
  ];
  for (let i = 0; i < defsB.length; i++) {
    const d = defsB[i];
    const m = new THREE.MeshBasicMaterial({ map: mistTex, color: new THREE.Color('#ffffff'), transparent: true, opacity: 0.4, depthWrite: false, fog: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh2 = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), m);
    mesh2.position.set(-30 + (i - 2) * 24, d.y, d.z); mesh2.layers.set(2); mesh2.renderOrder = 2;
    scene.add(mesh2); mistB.push({ mesh: mesh2, speed: 1.5 + i * 0.42, phase: i * 1.7, k: d.k, x0: mesh2.position.x });
  }
  return { mesh, mat, mistLayers, mistB, mistTex };
}

function makeMistTexture(seed, w, h) {
  const rng = mulberry32(seed);
  const puffs = [];
  for (let i = 0; i < 26; i++) {
    const t = i / 25;
    puffs.push({
      cx: w * (0.02 + 0.96 * t) + (rng() - 0.5) * 30,
      cy: h * (0.52 + (rng() - 0.5) * 0.24) - (i % 3 === 0 ? h * 0.1 : 0),
      rx: h * (0.55 + rng() * 0.65), ry: h * (0.26 + rng() * 0.2),
    });
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const D = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = -1;
      for (let k = 0; k < puffs.length; k++) {
        const p = puffs[k];
        const dx = (x - p.cx) / p.rx, dy = (y - p.cy) / p.ry;
        const v = 1 - Math.sqrt(dx * dx + dy * dy);
        if (v > s) s = v;
      }
      const n1 = fbm2(x * 0.012 + seed, y * 0.03 - seed, 4);
      const n2 = fbm2(x * 0.05 + 2.0, y * 0.09 + 1.0, 3);
      let f = s + (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.25;
      // fade toward top & bottom
      const vy = (y / h - 0.5) * 2;
      f -= vy * vy * 0.55;
      const a = smoothstep(0.04, 0.42, f);
      if (a <= 0.003) continue;
      const shade = 222 + Math.round(33 * clamp(0.4 + s * 0.6 + (0.5 - y / h) * 0.3));
      const i4 = (y * w + x) * 4;
      D[i4] = shade; D[i4 + 1] = shade; D[i4 + 2] = Math.min(255, shade + 4); D[i4 + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  // horizontal soft fade at both ends so tiled strips blend
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(0,0,0,1)'); grad.addColorStop(0.08, 'rgba(0,0,0,0)'); grad.addColorStop(0.92, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.wrapS = THREE.RepeatWrapping; tex.needsUpdate = true;
  return tex;
}

export function updateMountains(sys, clear, time, camera) {
  const pastelCol = new THREE.Color('#f5e4eb'), clearCol = new THREE.Color('#ffffff');
  sys.mat.color.copy(new THREE.Color('#ffecee')).lerp(new THREE.Color('#ffffff'), clear);
  const kOp = lerp(1.0, 0.9, clear);
  for (const m of sys.mistLayers) {
    const d = m.userData;
    m.material.opacity = d.op * kOp;
    m.material.color.copy(pastelCol).lerp(clearCol, clear);
    m.material.map.offset.x = (time * 0.0035 * d.speed) % 1;
    if (camera) m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z) * 0.25;
  }
  const kVeil = lerp(0.66, 0.56, clear);
  for (const b of sys.mistB) {
    b.mesh.material.opacity = b.k * kVeil;
    b.mesh.material.color.copy(pastelCol).lerp(clearCol, clear);
    b.mesh.material.map.offset.x = (time * 0.002 * b.speed + b.phase) % 1;
    b.mesh.position.x = b.x0 + Math.sin(time * 0.04 + b.phase) * 14;
  }
}
