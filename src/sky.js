import * as THREE from 'three';
import { clamp, lerp, smoothstep, smoother, mulberry32, fbm2 } from './utils.js';

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;
const SKY_FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uZenith, uMid, uHorizon, uSunGlow, uSunDir;
uniform float uClear, uTime;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ return 0.55*vn(p) + 0.28*vn(p*2.03+7.3) + 0.17*vn(p*4.1+3.1); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uMid, smoothstep(-0.015, 0.20, h));
  col = mix(col, uZenith, smoothstep(0.06, 0.72, h));
  // sun glow: broad warm haze + tight core (mostly hidden behind clouds)
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunGlow * (pow(sd, 4.0) * 0.14 + pow(sd, 36.0) * 0.26 + pow(sd, 700.0) * 0.9);
  // very thin high-altitude cirrus veil for depth
  if (h > 0.02) {
    vec2 p = d.xz / (h + 0.30);
    float wisp = smoothstep(0.58, 0.86, fbm(vec2(p.x * 1.5 + uTime * 0.006, p.y * 3.1) + 2.0));
    float fadeH = smoothstep(0.02, 0.22, h) * (1.0 - smoothstep(0.55, 0.95, h));
    col = mix(col, mix(uHorizon, vec3(1.0, 0.985, 0.97), 0.65), wisp * fadeH * (0.10 + 0.14 * uClear));
  }
  // below the horizon: soft ground haze
  col = mix(col, uHorizon * 0.94, smoothstep(0.0, -0.10, h));
  col += (h21(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
//  Painterly-realistic cumulus billboards generated on a canvas (distance field + noise erosion + baked top lighting)
// ---------------------------------------------------------------------------
export function makeCloudTexture(seed, { w = 512, h = 256, puffs = 11, crown = 6, spread = 1.0 } = {}) {
  const rng = mulberry32(seed);
  const circles = [];
  const baseY = h * 0.76;
  for (let i = 0; i < puffs; i++) {
    const t = puffs === 1 ? 0.5 : i / (puffs - 1);
    const env = Math.sin(Math.PI * clamp(t * 0.86 + 0.07));
    const r = h * (0.17 + 0.20 * env) * (0.8 + rng() * 0.45) * spread;
    const cx = w * (0.15 + 0.70 * t) + (rng() - 0.5) * w * 0.05;
    const cy = baseY - r * (0.28 + rng() * 0.42) - h * 0.03 * env;
    circles.push({ cx, cy, r });
  }
  for (let i = 0; i < crown; i++) {
    const t = crown === 1 ? 0.5 : (i + 0.5) / crown;
    const env = Math.sin(Math.PI * t);
    const r = h * (0.14 + 0.16 * env) * (0.82 + rng() * 0.36) * spread;
    const cx = w * (0.25 + 0.50 * t) + (rng() - 0.5) * w * 0.07;
    const cy = baseY - h * (0.30 + 0.27 * env) + (rng() - 0.5) * h * 0.05;
    circles.push({ cx, cy, r });
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const D = img.data;
  const sh = [142, 162, 198], md = [212, 224, 242], lt = [252, 253, 255];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = -1;
      for (let k = 0; k < circles.length; k++) {
        const cc = circles[k];
        const dx = (x - cc.cx) / (cc.r * 1.14), dy = (y - cc.cy) / (cc.r * 0.94);
        const v = 1 - Math.sqrt(dx * dx + dy * dy);
        if (v > s) s = v;
      }
      const n1 = fbm2(x * 0.013 + seed * 3.17, y * 0.013 - seed, 4);
      const n2 = fbm2(x * 0.052 + seed, y * 0.052 + 2.0, 4);
      const n3 = fbm2(x * 0.16 + seed * 2.1, y * 0.16 + 5.0, 3);
      // billowing cauliflower edge: low-frequency swell + medium puffs + fine cotton detail
      let f = s + (n1 - 0.5) * 0.52 + (n2 - 0.5) * 0.34 + (n3 - 0.5) * 0.16;
      const yb = (y - baseY) / (h * 0.13);
      if (yb > 0) f -= yb * (1.2 + yb * 0.7);
      const a = smoothstep(0.0, 0.42, f);
      if (a <= 0.003) continue;
      const hgt = clamp(s * 1.05 + 0.30 * (1 - y / baseY) + (n2 - 0.5) * 0.3, 0, 1.3);
      const lightv = 0.20 + hgt * 0.58 + (0.55 - x / w) * 0.20 + (n2 - 0.5) * 0.34 + (n3 - 0.5) * 0.2 - 0.22 * (y / baseY) + 0.04;
      const l = smoothstep(0.20, 0.95, lightv);
      let r, g, b;
      if (l < 0.5) { const t = l / 0.5; r = lerp(sh[0], md[0], t); g = lerp(sh[1], md[1], t); b = lerp(sh[2], md[2], t); }
      else { const t = (l - 0.5) / 0.5; r = lerp(md[0], lt[0], t); g = lerp(md[1], lt[1], t); b = lerp(md[2], lt[2], t); }
      const i4 = (y * w + x) * 4;
      D[i4] = r; D[i4 + 1] = g; D[i4 + 2] = b; D[i4 + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}

export class SkySystem {
  constructor(scene, quality = 'high') {
    this.scene = scene;
    this.group = new THREE.Group(); scene.add(this.group);

    const skyGeo = new THREE.SphereGeometry(1200, 48, 24);
    this.domeMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#8f8fd2') }, uMid: { value: new THREE.Color('#c7b5de') }, uHorizon: { value: new THREE.Color('#f3d5cc') },
        uSunGlow: { value: new THREE.Color('#ffe2c6') }, uSunDir: { value: new THREE.Vector3(-0.48, 0.42, 0.42).normalize() },
        uClear: { value: 0 }, uTime: { value: 0 },
      },
    });
    this.dome = new THREE.Mesh(skyGeo, this.domeMat);
    this.dome.layers.set(1); this.dome.frustumCulled = false; this.dome.renderOrder = -10;
    this.group.add(this.dome);

    // high cumulus billboards (camera-facing sprites far behind the mountains)
    const lowQ = quality === 'low';
    this.clouds = [];
    const defs = lowQ ? [
      [-355, 214, -720, 250, 150, 11, 12, 7],
      [-262, 138, -690, 165,  82, 12, 10, 5],
      [ -58, 232, -760, 190,  98, 13, 11, 6],
      [ 362, 188, -700, 255, 165, 15, 12, 7],
      [ 248, 112, -680, 170,  70, 16, 9, 4],
    ] : [
      [-355, 214, -720, 250, 150, 11, 12, 7],
      [-262, 138, -690, 165,  82, 12, 10, 5],
      [ -58, 232, -760, 190,  98, 13, 11, 6],
      [ 122, 196, -740, 150,  78, 14, 10, 5],
      [ 362, 188, -700, 255, 165, 15, 12, 7],
      [ 248, 112, -680, 170,  70, 16, 9, 4],
      [-180, 180, -800, 190,  86, 17, 11, 6],
      [-405, 104, -690, 140,  56, 18, 9, 4],
      [  38, 150, -780, 130,  60, 19, 9, 4],
    ];
    for (const [x, y, z, w, h, seed, puffs, crown] of defs) {
      const tex = makeCloudTexture(seed * 131 + 7, { w: 512, h: 256, puffs, crown });
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 1, depthWrite: false, fog: false, toneMapped: false });
      const sp = new THREE.Sprite(mat);
      sp.position.set(x, y, z); sp.scale.set(w, h, 1); sp.layers.set(1);
      sp.userData = { x0: x, y0: y, phase: seed * 1.7, drift: 0.22 + (seed % 5) * 0.05 };
      this.group.add(sp); this.clouds.push(sp);
    }

    // low cloud bank hugging the mountain foot / forest line (in front of the peaks, behind the far forest)
    this.lowClouds = [];
    const lowDefs = [
      [-225, 19, -206, 220, 56, 51, 11, 5],
      [ -52, 21, -220, 190, 48, 52, 10, 5],
      [ 118, 18, -204, 150, 38, 53, 9, 4],
      [-352, 19, -196, 170, 44, 54, 9, 4],
    ];
    for (const [x, y, z, w, h, seed, puffs, crown] of lowDefs) {
      const tex = makeCloudTexture(seed * 97 + 3, { w: 512, h: 192, puffs, crown, spread: 0.92 });
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, fog: false, toneMapped: false });
      const sp = new THREE.Sprite(mat);
      sp.position.set(x, y, z); sp.scale.set(w, h, 1); sp.layers.set(2); sp.renderOrder = 2;
      sp.userData = { x0: x, y0: y, phase: seed * 0.7, drift: 0.5 };
      this.group.add(sp); this.lowClouds.push(sp);
    }

    // state colours: pastel lavender-pink dawn mist → crisp cerulean alpine daylight
    this.states = {
      pastel: {
        zenith: new THREE.Color('#8c8dd2'), mid: new THREE.Color('#c9b6df'), horizon: new THREE.Color('#f3d4cb'), sunGlow: new THREE.Color('#ffe2c6'),
        cloudTint: new THREE.Color('#f7e2e9'), cloudGain: 1.04, lowTint: new THREE.Color('#f6e4ea'), lowOpacity: 0.72,
        fog: new THREE.Color('#e3d0d9'), fogNear: 62, fogFar: 390,
        sunColor: new THREE.Color('#ffd8c0'), sunIntensity: 2.35,
        hemiSky: new THREE.Color('#d6cdec'), hemiGround: new THREE.Color('#74806a'), hemiIntensity: 0.82,
        fillIntensity: 0.2, envIntensity: 0.66,
      },
      clear: {
        zenith: new THREE.Color('#1f5cc4'), mid: new THREE.Color('#5594e2'), horizon: new THREE.Color('#cbe4f5'), sunGlow: new THREE.Color('#fff2d6'),
        cloudTint: new THREE.Color('#ffffff'), cloudGain: 1.02, lowTint: new THREE.Color('#ffffff'), lowOpacity: 0.86,
        fog: new THREE.Color('#c6def0'), fogNear: 62, fogFar: 420,
        sunColor: new THREE.Color('#fff0d6'), sunIntensity: 2.85,
        hemiSky: new THREE.Color('#b4d2fb'), hemiGround: new THREE.Color('#65805a'), hemiIntensity: 0.84,
        fillIntensity: 0.3, envIntensity: 0.8,
      },
    };
    this.clear = 0; this.time = 0;
    this.sunDirPastel = new THREE.Vector3(-0.50, 0.38, 0.46).normalize();
    this.sunDirClear = new THREE.Vector3(-0.44, 0.62, 0.42).normalize();
  }

  update(shotTime, elapsed, dt) {
    this.time += dt;
    const c = smoother(clamp((shotTime - 0.16) / 6.4));
    this.clear = c;
    const A = this.states.pastel, B = this.states.clear;
    const mixC = (a, b) => a.clone().lerp(b, c);
    const du = this.domeMat.uniforms;
    du.uZenith.value.copy(mixC(A.zenith, B.zenith));
    du.uMid.value.copy(mixC(A.mid, B.mid));
    du.uHorizon.value.copy(mixC(A.horizon, B.horizon));
    du.uSunGlow.value.copy(mixC(A.sunGlow, B.sunGlow));
    du.uClear.value = c; du.uTime.value = this.time;
    const sunDir = this.sunDirPastel.clone().lerp(this.sunDirClear, c).normalize();
    du.uSunDir.value.copy(sunDir);

    const tintC = mixC(A.cloudTint, B.cloudTint);
    const gain = lerp(A.cloudGain, B.cloudGain, c);
    for (const sp of this.clouds) {
      const u = sp.userData;
      sp.position.x = u.x0 + Math.sin(this.time * 0.023 + u.phase) * 9 + Math.sin(this.time * 0.006 + u.phase * 0.4) * 6;
      sp.position.y = u.y0 + Math.sin(this.time * 0.05 + u.phase) * 1.6;
      sp.material.color.copy(tintC).multiplyScalar(gain);
      sp.material.opacity = 1.0;
    }
    const lowTint = mixC(A.lowTint, B.lowTint);
    for (const sp of this.lowClouds) {
      const u = sp.userData;
      sp.position.x = u.x0 + Math.sin(this.time * 0.03 + u.phase) * 14 + this.time * 0.0;
      sp.material.color.copy(lowTint).multiplyScalar(gain * 0.98);
      sp.material.opacity = lerp(A.lowOpacity, B.lowOpacity, c);
    }
    return {
      clear: c,
      fogColor: mixC(A.fog, B.fog), fogNear: lerp(A.fogNear, B.fogNear, c), fogFar: lerp(A.fogFar, B.fogFar, c),
      sunColor: mixC(A.sunColor, B.sunColor), sunIntensity: lerp(A.sunIntensity, B.sunIntensity, c),
      hemiSky: mixC(A.hemiSky, B.hemiSky), hemiGround: mixC(A.hemiGround, B.hemiGround), hemiIntensity: lerp(A.hemiIntensity, B.hemiIntensity, c),
      fillIntensity: lerp(A.fillIntensity, B.fillIntensity, c), envIntensity: lerp(A.envIntensity, B.envIntensity, c),
      sunDir,
    };
  }
}
