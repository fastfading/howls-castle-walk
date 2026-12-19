import * as THREE from 'three';

// ---------- shared uniforms ----------
export const SHARED_TOON = {
  uSunDir: { value: new THREE.Vector3(-0.48, 0.66, 0.46).normalize() },
  uTime: { value: 0 },
  uPatinaGlobal: { value: 1.0 },
};
const _ramp = new Uint8Array([128, 128, 255, 255]);
const _rampTex = new THREE.DataTexture(_ramp, 4, 1, THREE.RedFormat);
_rampTex.needsUpdate = true;
export const TOON_RAMP = _rampTex;
export const TOON_RAMP_SOFT = _rampTex;

export function toonMat(color, opts = {}) {
  return new THREE.MeshLambertMaterial({ color: new THREE.Color(color), vertexColors: !!opts.vertexColors, side: opts.side ?? THREE.FrontSide, fog: opts.fog ?? true });
}
/** vertex-coloured matte lit material (foliage, rocks, houses, sheep ...) */
export function vertexColorToonMat(opts = {}) {
  return new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: opts.side || THREE.FrontSide, fog: opts.fog ?? true });
}
export function vertexColorLitMat(opts = {}) {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: opts.roughness ?? 0.95, metalness: opts.metalness ?? 0.0, side: opts.side || THREE.FrontSide, fog: opts.fog ?? true, envMapIntensity: opts.envMapIntensity ?? 0.5 });
}
export function basicMat(color, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: !!opts.transparent, opacity: opts.opacity ?? 1, side: opts.side ?? THREE.FrontSide, fog: opts.fog ?? true, depthWrite: opts.depthWrite ?? true, toneMapped: false });
}
export function glowMat(color, intensity = 1.8) {
  const c = new THREE.Color(color).multiplyScalar(intensity);
  return new THREE.MeshBasicMaterial({ color: c, toneMapped: false, fog: false });
}
export function spriteMat(map, color = '#ffffff', opacity = 1, extra = {}) {
  return new THREE.SpriteMaterial({ map, color: new THREE.Color(color), transparent: true, opacity, depthWrite: false, fog: false, toneMapped: false, ...extra });
}

const NOISE_GLSL = /* glsl */`
float gHash(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float gNoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n000 = gHash(i), n100 = gHash(i + vec3(1,0,0)), n010 = gHash(i + vec3(0,1,0)), n110 = gHash(i + vec3(1,1,0));
  float n001 = gHash(i + vec3(0,0,1)), n101 = gHash(i + vec3(1,0,1)), n011 = gHash(i + vec3(0,1,1)), n111 = gHash(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float gFbm(vec3 p){ return 0.64 * gNoise(p) + 0.36 * gNoise(p * 2.03 + vec3(7.1, 3.7, 5.3)); }
`;
export const GLSL_NOISE = NOISE_GLSL;

// Blender-style procedural noise colour ramp: replicates the model's Blender material node trees
// (Noise Texture → ColorRamp EASE → Base Color, roughness ramp, Noise→Bump) inside a MeshStandardMaterial.
const RAMP_GLSL = /* glsl */`
uniform float uNoiseScale, uNoiseDetail, uNoiseDistort, uStopCount, uBumpAmt, uBumpScale, uGain;
uniform float uStopPos[6];
uniform vec3 uStopCol[6];
uniform vec2 uRoughStops;
float bNoise(vec3 p) {
  vec3 q = p * uNoiseScale;
  q += uNoiseDistort * (vec3(gNoise(q * 0.55 + 3.1), gNoise(q * 0.55 + 7.7), gNoise(q * 0.55 + 11.3)) - 0.5) * 2.6;
  float n = 0.0, amp = 0.58, norm = 0.0;
  int oct = int(clamp(floor(uNoiseDetail * 0.55 + 0.5), 2.0, 6.0));
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    n += amp * gNoise(q + float(i) * 17.31);
    norm += amp; amp *= 0.55; q = q * 2.07 + vec3(5.1, 1.7, 3.3);
  }
  return clamp(n / norm, 0.0, 1.0);
}
vec3 rampColor(float t) {
  vec3 c = uStopCol[0];
  for (int i = 0; i < 5; i++) {
    if (float(i + 1) >= uStopCount) break;
    float k = smoothstep(uStopPos[i], uStopPos[i + 1], t);
    c = mix(c, uStopCol[i + 1], k);
  }
  return c;
}
`;

function packRamp(stops) {
  const n = Math.min(6, stops.length);
  const pos = [], cols = [];
  for (let i = 0; i < 6; i++) {
    const s = stops[Math.min(i, n - 1)];
    pos.push(s[0]);
    cols.push(new THREE.Color().setRGB(s[1][0], s[1][1], s[1][2], THREE.SRGBColorSpace));
  }
  return { pos, cols, count: n };
}

/**
 * PBR material driven by a 3D noise colour ramp (ported from the Blender noise_mat node tree).
 * spec: { stops:[[pos,[r,g,b]],...], metallic, roughness, roughStops:[a,b], scale, detail, distortion, bump, bumpScale, env }
 */
export function noisePbrMat(spec) {
  const { metallic = 0.5, roughness = 0.5, roughStops = null, scale = 1.0, detail = 6.0, distortion = 0.5, bump = 0.15, bumpScale = 20.0, env = 1.25 } = spec;
  const ramp = packRamp(spec.stops);
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: metallic, roughness: roughStops ? (roughStops[0] + roughStops[1]) * 0.5 : roughness, envMapIntensity: env });
  const uniforms = {
    uNoiseScale: { value: scale }, uNoiseDetail: { value: detail }, uNoiseDistort: { value: distortion },
    uStopPos: { value: ramp.pos }, uStopCol: { value: ramp.cols }, uStopCount: { value: ramp.count },
    uRoughStops: { value: roughStops ? [roughStops[0], roughStops[1]] : [roughness, roughness] },
    uBumpAmt: { value: bump }, uBumpScale: { value: bumpScale }, uGain: { value: 1.0 },
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => 'blender_noise_pbr_v2';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;\nvarying vec3 vObjNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;\nvObjNrm = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;\nvarying vec3 vObjNrm;\n' + NOISE_GLSL + RAMP_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float n = bNoise(vObjPos);
        diffuseColor.rgb = rampColor(n);
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        float n = bNoise(vObjPos);
        roughnessFactor = clamp(mix(uRoughStops.x, uRoughStops.y, smoothstep(0.25, 0.75, n)) + (gNoise(vObjPos * 9.0) - 0.5) * 0.14, 0.06, 1.0);
      }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      {
        if (uBumpAmt > 0.001) {
          float e = 0.35 / max(uBumpScale, 0.01);
          vec3 p = vObjPos;
          float h0 = gNoise(p * uBumpScale);
          vec3 grad = vec3(gNoise((p + vec3(e, 0.0, 0.0)) * uBumpScale) - h0, gNoise((p + vec3(0.0, e, 0.0)) * uBumpScale) - h0, gNoise((p + vec3(0.0, 0.0, e)) * uBumpScale) - h0) / e;
          vec3 gv = mat3(viewMatrix) * grad;
          gv -= normal * dot(gv, normal);
          normal = normalize(normal - gv * uBumpAmt * 0.085);
        }
      }`);
  };
  return m;
}

/** HDR emissive material with the same noise colour ramp (glowing windows / lanterns) */
export function noiseGlowMat(stops, gain = 2.5, spec = {}) {
  const ramp = packRamp(stops);
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, toneMapped: false });
  const uniforms = {
    uNoiseScale: { value: spec.scale ?? 3.2 }, uNoiseDetail: { value: spec.detail ?? 3.0 }, uNoiseDistort: { value: spec.distortion ?? 0.3 },
    uStopPos: { value: ramp.pos }, uStopCol: { value: ramp.cols }, uStopCount: { value: ramp.count },
    uRoughStops: { value: [0.5, 0.5] }, uBumpAmt: { value: 0.0 }, uBumpScale: { value: 1.0 }, uGain: { value: gain },
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => 'blender_noise_glow_v1';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;\n' + NOISE_GLSL + RAMP_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float n = bNoise(vObjPos);
        diffuseColor.rgb = rampColor(n) * uGain;
      }`);
  };
  return m;
}

/**
 * PBR material for the vertex-colour baked castle: the Blender procedural noise-ramp colours are baked per vertex
 * (COLOR_0), material.color carries a brightness lift, and we add subtle grime + roughness jitter in world space.
 */
export function bakedMat(spec = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setScalar(spec.gain ?? 1.15),
    vertexColors: true,
    metalness: spec.metal ?? 0.5,
    roughness: spec.rough ?? 0.5,
    envMapIntensity: spec.env ?? 1.2,
  });
  const uniforms = { uGrime: { value: spec.grime ?? 0.16 }, uRoughJitter: { value: spec.jit ?? 0.2 } };
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => 'baked_vcol_pbr_v1';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
uniform float uGrime, uRoughJitter;
${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float gr = gNoise(vWPos * 2.4 + 13.0);
        diffuseColor.rgb *= 1.0 + uGrime * (gr - 0.5) * 1.2;
        float bl = dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13));
        diffuseColor.rgb = mix(vec3(bl) * vec3(1.0, 1.03, 0.95), diffuseColor.rgb, 0.86);
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        float rn = gFbm(vWPos * 1.9 + 4.0);
        roughnessFactor = clamp(roughnessFactor + (rn - 0.5) * uRoughJitter, 0.06, 1.0);
      }`);
  };
  return mat;
}

/**
 * Realistic weathered-metal PBR material: MeshStandardMaterial with noise-driven patina patches,
 * roughness + metalness break-up so the environment map gives lively reflections (the clean look from v2).
 */
export function patinaStdMat(baseColor, spec = {}) {
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(baseColor),
    metalness: spec.metalness ?? 0.75,
    roughness: spec.roughness ?? 0.45,
    envMapIntensity: spec.envMapIntensity ?? 1.3,
  });
  const uniforms = {
    uPatinaColor: { value: new THREE.Color(spec.patina || '#7a4a30') },
    uPatinaScale: { value: spec.scale ?? 0.9 },
    uPatinaAmount: { value: spec.amount ?? 0.32 },
    uGrime: { value: spec.grime ?? 0.22 },
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => 'pbr_patina_v3';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
uniform vec3 uPatinaColor; uniform float uPatinaScale, uPatinaAmount, uGrime;
${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float pn = gFbm(vWPos * uPatinaScale + 1.7);
        float streak = gFbm(vec3(vWPos.x * 2.1, vWPos.y * 0.5, vWPos.z * 2.1) * uPatinaScale + 7.3);
        float pmask = smoothstep(0.47, 0.74, pn * 0.58 + streak * 0.42);
        diffuseColor.rgb = mix(diffuseColor.rgb, uPatinaColor, clamp(pmask * uPatinaAmount, 0.0, 1.0));
        float gr = gNoise(vWPos * uPatinaScale * 2.6 + 13.0);
        diffuseColor.rgb *= 1.0 + uGrime * (gr - 0.5) * 0.75;
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        float rn = gFbm(vWPos * uPatinaScale * 1.7 + 4.0);
        roughnessFactor = clamp(roughnessFactor + (rn - 0.5) * 0.42, 0.07, 1.0);
      }`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      {
        float mn = gFbm(vWPos * uPatinaScale * 1.7 + 4.0);
        metalnessFactor = clamp(metalnessFactor * (1.0 - 0.5 * smoothstep(0.52, 0.8, mn)), 0.0, 1.0);
      }`);
  };
  return m;
}
