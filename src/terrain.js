import * as THREE from 'three';
import { clamp, lerp, smoothstep, mulberry32, fbm2, vnoise2, TAU, mergeGeometries } from './utils.js';
import { TOON_RAMP_SOFT, TOON_RAMP, SHARED_TOON, GLSL_NOISE } from './materials.js';

export const WATER_Y = -0.68;
export const POND = { x: 420.0, z: 420.0, rx: 4.0, rz: 4.0 }; // pond & rocks removed from the scene
export const HOUSE = { x: -11.6, z: 12.0, y: 0.12, rot: 0.12 };
export const HILL = { x: -27.0, z: -24.0, rx: 15.0, rz: 8.8 }; // hill (with the chalets) pushed back so the walking lane runs clear in front of it

function ellipseMask(x, z, cx, cz, rx, rz, outer = 1.2) {
  const d = Math.sqrt(((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2);
  return 1 - smoothstep(1.0, outer, d);
}

export function terrainHeight(x, z) {
  let h = 0.30 * Math.sin(x * 0.11 + 0.6) * Math.cos(z * 0.09 - 0.3) + 0.16 * Math.sin(x * 0.27 + z * 0.17);
  // gentle rise towards the right-back meadow
  h += 2.6 * smoothstep(12, 58, x) * smoothstep(14, -22, z);
  // rounded sunny hill behind-right of the castle
  h += 5.0 * Math.exp(-(((x - 36) / 21) ** 2 + ((z + 17) / 15) ** 2));
  // forest hills rising behind
  h += 3.2 * smoothstep(-12, -58, z) + 2.2 * smoothstep(-48, -105, z);
  h += 1.5 * Math.sin(x * 0.05 + 1.0) * smoothstep(-18, -70, z);
  // rocky hill behind the pond (left)
  const hill = ellipseMask(x, z, HILL.x, HILL.z, HILL.rx, HILL.rz, 1.65);
  h += 4.6 * Math.pow(hill, 1.25);
  // pond basin
  const pond = ellipseMask(x, z, POND.x, POND.z, POND.rx + 0.55, POND.rz + 0.5, 1.9);
  // (pond basin removed together with the water)
  // foreground gentle slope / swells
  h += 0.45 * smoothstep(18, 45, z) * (0.5 + 0.5 * Math.sin(x * 0.09 + 0.4));
  // flatten cottage pad
  const hd = Math.hypot((x - HOUSE.x) / 1.12, z - HOUSE.z);
  h = lerp(h, HOUSE.y - 0.05, (1 - smoothstep(5.2, 9.0, hd)) * 0.96);
  // flatten castle walking lane (x -16..22, z -4..9)
  const laneMask = (1 - smoothstep(29.0, 34.0, Math.abs(x + 4.0))) * (1 - smoothstep(4.8, 8.2, Math.abs(z - 1.6 + 0.02 * x)));
  h = lerp(h, 0.0, laneMask);
  // level strip near shore in front of the house
  h = lerp(h, -0.55, (1 - smoothstep(3.0, 5.0, Math.abs(z - 12.0))) * smoothstep(-19.5, -16.0, x) * 0.0);
  return h;
}

export function terrainNormal(x, z) {
  const e = 0.6;
  const hL = terrainHeight(x - e, z), hR = terrainHeight(x + e, z), hD = terrainHeight(x, z - e), hU = terrainHeight(x, z + e);
  return new THREE.Vector3(hL - hR, 2 * e, hD - hU).normalize();
}

function paintedTerrainMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.4 });
  // Blender env_grass noise colour ramp (from the model project's env_scene / castle_mats)
  // Blender env_grass ramp, desaturated ~30 % and lifted into a pale sage-green meadow
  const stops = [
    [0.20, [0.066, 0.100, 0.058]],
    [0.38, [0.132, 0.205, 0.100]],
    [0.55, [0.205, 0.300, 0.135]],
    [0.72, [0.295, 0.392, 0.185]],
    [0.86, [0.240, 0.330, 0.155]],
  ];
  const uniforms = {
    uGPos: { value: stops.map(s => s[0]) },
    uGCol: { value: stops.map(s => new THREE.Color().setRGB(s[1][0], s[1][1], s[1][2], THREE.SRGBColorSpace)) },
    uGain: { value: 1.24 }, uBump: { value: 0.22 },
  };
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => 'blender_meadow_pbr_v1';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
uniform float uGPos[5]; uniform vec3 uGCol[5]; uniform float uGain, uBump;
${GLSL_NOISE}
// Blender-style distorted multi-octave noise (Noise Texture, detail 8, distortion 0.5)
float meadowNoise(vec3 p) {
  vec3 q = p;
  q += 0.85 * (vec3(gNoise(q * 0.58 + 3.1), gNoise(q * 0.58 + 7.7), gNoise(q * 0.58 + 11.3)) - 0.5) * 2.4;
  float n = 0.0, amp = 0.58, norm = 0.0;
  for (int i = 0; i < 5; i++) { n += amp * gNoise(q + float(i) * 17.31); norm += amp; amp *= 0.55; q = q * 2.07 + vec3(5.1, 1.7, 3.3); }
  return clamp(n / norm, 0.0, 1.0);
}
vec3 meadowRamp(float t) {
  vec3 c = uGCol[0];
  c = mix(c, uGCol[1], smoothstep(uGPos[0], uGPos[1], t));
  c = mix(c, uGCol[2], smoothstep(uGPos[1], uGPos[2], t));
  c = mix(c, uGCol[3], smoothstep(uGPos[2], uGPos[3], t));
  c = mix(c, uGCol[4], smoothstep(uGPos[3], uGPos[4], t));
  return c;
}
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 bio = diffuseColor.rgb;                        // biome mask baked in vertex colours
        float bl = dot(bio, vec3(0.25, 0.6, 0.15));
        vec2 xz = vWPos.xz;
        float nBig = meadowNoise(vec3(xz.x, 0.0, xz.y) * 0.34);
        float nMid = meadowNoise(vec3(xz.x, 2.7, xz.y) * 1.05);
        float nFine = gNoise(vec3(xz.x * 5.2, 1.3, xz.y * 5.2)) * 0.6 + gNoise(vec3(xz.x * 11.0, 4.1, xz.y * 11.0)) * 0.4;
        vec3 gcol = meadowRamp(nBig) * uGain;
        gcol *= 0.78 + 0.46 * nMid;
        gcol *= 0.84 + 0.32 * nFine;
        gcol *= 0.62 + 1.9 * bl;
        gcol = mix(gcol, gcol * (bio / max(vec3(dot(bio, vec3(0.3333))), vec3(0.015))), 0.22);
        // pale, low-saturation sage meadow (no vivid green)
        float gmix = dot(gcol, vec3(0.22, 0.66, 0.16));
        gcol = mix(vec3(gmix) * vec3(1.05, 1.05, 0.93), gcol, 0.58);
        diffuseColor.rgb = gcol;
        // tiny wildflower speckles across the meadow
        float fl = smoothstep(0.90, 0.95, gNoise(vec3(xz.x * 4.4, 3.0, xz.y * 4.4)));
        vec3 flc = mix(vec3(0.84, 0.72, 0.30), vec3(0.84, 0.83, 0.88), step(0.45, fract(nFine * 9.7)));
        diffuseColor.rgb = mix(diffuseColor.rgb, flc, fl * 0.3 * smoothstep(85.0, 14.0, length(vWPos.xz - vec2(-8.0, 30.0))));
      }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      {
        float e = 0.16;
        vec2 xz = vWPos.xz;
        float h0 = gNoise(vec3(xz.x * 2.6, 0.0, xz.y * 2.6));
        float hx = gNoise(vec3((xz.x + e) * 2.6, 0.0, xz.y * 2.6));
        float hz = gNoise(vec3(xz.x * 2.6, 0.0, (xz.y + e) * 2.6));
        vec3 grad = vec3((hx - h0) / e, 0.0, (hz - h0) / e);
        vec3 gv = mat3(viewMatrix) * grad;
        gv -= normal * dot(gv, normal);
        normal = normalize(normal - gv * uBump * 0.018);
      }`);
  };
  return mat;
}

export function createTerrain(scene, quality = 'high') {
  const rng = mulberry32(7101);
  // non-uniform grid: denser near the stage
  const xs = [], zs = [];
  for (let i = 0; i <= 164; i++) {
    const u = i / 164 * 2 - 1; // -1..1
    const s = Math.sign(u) * Math.pow(Math.abs(u), 1.22);
    xs.push(lerp(2, 2 + s * 112, 1)); // -110 .. 114 (main meadow)
  }
  // extra columns further right so the jump stage (x≈66..128) sits on continuous ground reaching the horizon
  for (let i = 1; i <= 34; i++) xs.push(lerp(114, 250, Math.pow(i / 34, 1.6)));
  for (let j = 0; j <= 164; j++) {
    const v = j / 164;
    // z from -150 .. 86, denser around -15..30
    let z;
    if (v < 0.72) z = lerp(-150, 30, (v / 0.72) ** 0.82);
    else z = lerp(30, 86, (v - 0.72) / 0.28);
    zs.push(z);
  }
  // extra rows in front (z 86..150) so wide/portrait framings of the jump stage never see past the ground edge
  for (let j = 1; j <= 18; j++) zs.push(lerp(86, 150, Math.pow(j / 18, 1.3)));
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const idx = [];
  const cGrassA = new THREE.Color('#5e834b'), cGrassB = new THREE.Color('#507242'), cGrassC = new THREE.Color('#456442');
  const cMeadowY = new THREE.Color('#8f9c5e'), cMeadowL = new THREE.Color('#7b9352');
  const cForestFloor = new THREE.Color('#3d5a45');
  const cHill = new THREE.Color('#6c8a57');
  const cBank = new THREE.Color('#7c6f52');
  const cPondBed = new THREE.Color('#244b52');
  const tmp = new THREE.Color();
  let k = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j];
      const h = terrainHeight(x, z);
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
      // ---------- vertex colour zones ----------
      const n1 = fbm2(x * 0.085 + 3.1, z * 0.085 - 1.7, 4);
      const n2 = fbm2(x * 0.3 + 1.0, z * 0.3 + 4.0, 3);
      tmp.copy(cGrassB).lerp(cGrassA, smoothstep(0.34, 0.68, n1));
      tmp.lerp(cGrassC, smoothstep(0.45, 0.78, n2) * 0.45);
      // sunlit yellow-green meadow lanes
      tmp.lerp(cMeadowY, smoothstep(0.54, 0.78, fbm2(x * 0.06 - 2.0, z * 0.06 + 5.0, 3)) * 0.45);
      // foreground lush
      tmp.lerp(cMeadowL, smoothstep(14, 26, z) * 0.40);
      // forest floor & distant blue-green
      tmp.lerp(cForestFloor, smoothstep(-22, -55, z) * 0.72);
      // right sunny hill
      const rhill = Math.exp(-(((x - 36) / 24) ** 2 + ((z + 18) / 18) ** 2));
      tmp.lerp(cMeadowY, rhill * 0.55);
      // left rocky hill top: fresh green
      const hillMask = ellipseMask(x, z, HILL.x, HILL.z, HILL.rx, HILL.rz, 1.55);
      tmp.lerp(cHill, smoothstep(0.25, 0.75, hillMask) * 0.7);
      // pond bank & bed colours
      const pd = Math.sqrt(((x - POND.x) / (POND.rx + 1.6)) ** 2 + ((z - POND.z) / (POND.rz + 1.4)) ** 2);
      void pd;
      // shade under forest edge / lane edges subtle warm variation
      const shade = 0.86 + 0.17 * n2;
      col[k * 3] = tmp.r * shade; col[k * 3 + 1] = tmp.g * shade; col[k * 3 + 2] = tmp.b * shade;
      k++;
    }
  }
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      // alternate diagonals for nicer triangles
      if ((i + j) % 2 === 0) { idx.push(a, c, b, b, c, d); } else { idx.push(a, c, d, a, d, b); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = paintedTerrainMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; mesh.castShadow = false; mesh.layers.set(1);
  mesh.name = 'terrain';
  scene.add(mesh);
  return mesh;
}

// ---------------- pond ----------------
export function createPond(scene) {
  const segs = 72, rings = 6;
  const rng = mulberry32(99);
  const wav = [];
  for (let i = 0; i < segs; i++) {
    const a = i / segs * TAU;
    wav.push(1.0 + 0.045 * Math.sin(a * 3 + 0.8) + 0.035 * Math.sin(a * 5 + 2.2) + 0.02 * Math.sin(a * 9 + 0.3));
  }
  const pos = [], uv = [], idx = [];
  // center
  pos.push(0, 0, 0); uv.push(0.5, 0.5);
  for (let r = 1; r <= rings; r++) {
    const rr = r / rings;
    for (let i = 0; i < segs; i++) {
      const a = i / segs * TAU, w = wav[i] * rr;
      pos.push(Math.cos(a) * POND.rx * w, 0, Math.sin(a) * POND.rz * w);
      uv.push(0.5 + Math.cos(a) * 0.5 * rr, 0.5 + Math.sin(a) * 0.5 * rr);
    }
  }
  for (let i = 0; i < segs; i++) idx.push(0, 1 + (i + 1) % segs, 1 + i);
  for (let r = 1; r < rings; r++) {
    const a0 = 1 + (r - 1) * segs, b0 = 1 + r * segs;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      idx.push(a0 + i, a0 + j, b0 + j, a0 + i, b0 + j, b0 + i);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    transparent: false, depthWrite: true,
    uniforms: {
      uTime: SHARED_TOON.uTime, uClear: { value: 0 },
      uDeep: { value: new THREE.Color('#0c6c8c') }, uShallow: { value: new THREE.Color('#29b0c4') },
      uSky: { value: new THREE.Color('#d4ecf7') }, uClearTint: { value: new THREE.Color('#1a8fc2') },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vWPos;
      void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vWPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vWPos;
      uniform float uTime, uClear; uniform vec3 uDeep, uShallow, uSky, uClearTint;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vWPos.xz;
        float r = length((vUv - 0.5) * 2.0);
        float n1 = gFbm(vec3(p * 0.22, uTime * 0.10));
        float n2 = gNoise(vec3(p.x * 0.7 + uTime * 0.22, p.y * 0.45, uTime * 0.28));
        float n3 = gNoise(vec3(p.x * 1.6 - uTime * 0.25, p.y * 1.25 + uTime * 0.12, 3.0));
        // vertical-ish sky reflection streaks on the far half of the pond
        float depthGrad = smoothstep(-0.2, 0.95, p.y - (-0.6) + 2.6);
        vec3 col = mix(uDeep, uShallow, smoothstep(0.38, 0.72, n1 * 0.55 + n2 * 0.45 + (1.0 - r) * 0.18));
        col = mix(col, mix(uSky, uClearTint, 0.35), smoothstep(0.52, 0.82, n1 * 0.5 + n2 * 0.5) * (0.34 - 0.14 * depthGrad));
        // bright cloud / sky reflection brush strokes
        float refl = smoothstep(0.56, 0.78, gFbm(vec3(p.x * 0.34 + 2.0, p.y * 0.9 + uTime * 0.03, 4.0))) * smoothstep(0.15, 0.85, (p.y + 4.6));
        col = mix(col, mix(uSky, uShallow, 0.45), refl * 0.36 + 0.02);
        // small bright wavelets & sun sparkles
        vec2 q = p * 1.15 + vec2(uTime * 0.12, 0.0);
        float rip = sin(q.x * 2.4 + sin(q.y * 2.1) * 1.3 + uTime * 0.7) * sin(q.y * 2.7 - uTime * 0.5);
        float glint = pow(max(0.0, rip), 12.0) * 0.42 + smoothstep(0.84, 0.92, n3) * 0.36 * (0.5 + 0.5 * uClear);
        col += vec3(1.0, 0.97, 0.86) * glint;
        // shoreline: teal edge foam & darker rim
        float shore = smoothstep(0.86, 0.985, r);
        col = mix(col, vec3(0.80, 0.95, 0.94), shore * 0.22 * smoothstep(0.2, 0.7, n2 + 0.2));
        col = mix(col, uDeep * 0.55, smoothstep(0.975, 1.0, r) * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(POND.x, WATER_Y, POND.z);
  mesh.layers.set(1); mesh.receiveShadow = false; mesh.renderOrder = 1;
  mesh.name = 'pond';
  mesh.visible = false; // water removed
  scene.add(mesh);
  // pond side lily pads / reeds can be added by flora
  return { mesh, mat };
}
