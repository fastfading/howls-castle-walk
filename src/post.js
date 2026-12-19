import * as THREE from 'three';

// ---------------------------------------------------------------------------
//  Cinematic post pipeline: HDR scene → quarter-res bloom → ACES filmic grade → FXAA / vignette / grain → fade
// ---------------------------------------------------------------------------
const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const BRIGHT_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tMain; uniform float uThreshold;
void main() {
  vec3 c = texture2D(tMain, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float w = smoothstep(uThreshold, uThreshold + 0.7, l);
  gl_FragColor = vec4(c * w, 1.0);
}
`;

const BLUR_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tMap; uniform vec2 uDir;
void main() {
  vec3 s = texture2D(tMap, vUv).rgb * 0.227027;
  s += texture2D(tMap, vUv + uDir * 1.384615).rgb * 0.316216;
  s += texture2D(tMap, vUv - uDir * 1.384615).rgb * 0.316216;
  s += texture2D(tMap, vUv + uDir * 3.230769).rgb * 0.070270;
  s += texture2D(tMap, vUv - uDir * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(s, 1.0);
}
`;

const COMP_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tMain, tBloomA, tBloomB;
uniform float uExposure, uBloomStrength, uClear, uTime;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec3 hdr = texture2D(tMain, vUv).rgb;
  vec3 bloom = texture2D(tBloomA, vUv).rgb * 0.55 + texture2D(tBloomB, vUv).rgb * 0.65;
  hdr += bloom * uBloomStrength;
  hdr *= uExposure;
  vec3 col = toSRGB(aces(hdr));
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  // natural filmic grade: slightly muted pastel dawn → rich, crisp alpine daylight
  float sat = mix(0.86, 0.94, uClear);
  col = mix(vec3(lum), col, sat);
  float contrast = mix(0.975, 1.02, uClear);
  col = (col - 0.5) * contrast + 0.5;
  vec3 shadowTint = mix(vec3(1.035, 0.975, 1.03), vec3(0.955, 0.992, 1.055), uClear);
  vec3 highTint = mix(vec3(1.03, 0.985, 0.96), vec3(1.028, 1.008, 0.978), uClear);
  float sh = 1.0 - smoothstep(0.0, 0.55, lum);
  float hi = smoothstep(0.45, 1.0, lum);
  col *= mix(vec3(1.0), shadowTint, sh);
  col *= mix(vec3(1.0), highTint, hi);
  // pastel dawn: milky rose-lavender lift in the shadows and lower contrast
  col = mix(col, col * 0.94 + vec3(0.052, 0.040, 0.050), (1.0 - uClear) * 0.46);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const FINAL_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tComp;
uniform vec2 uRes;
uniform float uTime, uFade, uVignette, uGrain;
uniform vec3 uFadeColor;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec2 uv = vUv;
  vec2 inv = 1.0 / uRes;
  // compact luma-based FXAA
  vec3 rgbM = texture2D(tComp, uv).rgb;
  vec3 rgbNW = texture2D(tComp, uv + vec2(-1.0, -1.0) * inv).rgb;
  vec3 rgbNE = texture2D(tComp, uv + vec2( 1.0, -1.0) * inv).rgb;
  vec3 rgbSW = texture2D(tComp, uv + vec2(-1.0,  1.0) * inv).rgb;
  vec3 rgbSE = texture2D(tComp, uv + vec2( 1.0,  1.0) * inv).rgb;
  float lM = luma(rgbM), lNW = luma(rgbNW), lNE = luma(rgbNE), lSW = luma(rgbSW), lSE = luma(rgbSE);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
  float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * inv;
  vec3 rgbA = 0.5 * (texture2D(tComp, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tComp, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture2D(tComp, uv + dir * -0.5).rgb + texture2D(tComp, uv + dir * 0.5).rgb);
  float lB = luma(rgbB);
  vec3 col = (lB < lMin || lB > lMax) ? rgbA : rgbB;
  // soft photographic vignette + very fine film grain
  vec2 q = uv - 0.5;
  float vg = 1.0 - uVignette * smoothstep(0.32, 0.92, length(q * vec2(1.22, 1.0)));
  col *= vg;
  float gr = fract(sin(dot(uv * uRes, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += gr * uGrain;
  col = mix(uFadeColor, col, uFade);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export class PostPipeline {
  constructor(renderer, scene, camera, opts = {}) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.quality = opts.quality || 'high';
    this.stats = { calls: 0, tris: 0 };
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false; this.quadScene.add(this.quad);

    this.matBright = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BRIGHT_FRAG, uniforms: { tMain: { value: null }, uThreshold: { value: 0.95 } }, depthTest: false, depthWrite: false });
    this.matBlur = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLUR_FRAG, uniforms: { tMap: { value: null }, uDir: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false });
    this.matComp = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false, uniforms: {
      tMain: { value: null }, tBloomA: { value: null }, tBloomB: { value: null },
      uExposure: { value: 0.92 }, uBloomStrength: { value: 0.24 }, uClear: { value: 0 }, uTime: { value: 0 },
    }});
    this.matFinal = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false, uniforms: {
      tComp: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uFade: { value: 1 }, uVignette: { value: 0.16 }, uGrain: { value: 0.012 }, uFadeColor: { value: new THREE.Color('#f6efe3') },
    }});
    this.w = 1; this.h = 1; this.dpr = 1;
  }

  _rt(w, h, opts = {}) {
    const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)), {
      type: opts.type ?? THREE.HalfFloatType, format: opts.format ?? THREE.RGBAFormat,
      minFilter: opts.filter ?? THREE.LinearFilter, magFilter: opts.filter ?? THREE.LinearFilter,
      depthBuffer: opts.depth ?? false, stencilBuffer: false, generateMipmaps: false,
      samples: opts.samples ?? 0,
    });
    rt.texture.colorSpace = THREE.NoColorSpace;
    return rt;
  }

  setSize(w, h, dpr) {
    if (this.w === w && this.h === h && this.dpr === dpr && this.mainRT) return;
    this.w = w; this.h = h; this.dpr = dpr;
    this.dispose();
    const W = Math.floor(w * dpr), H = Math.floor(h * dpr);
    this.W = W; this.H = H;
    const high = this.quality !== 'low';
    this.mainRT = this._rt(W, H, { samples: high ? 4 : 0, depth: true });
    const bw = Math.max(2, Math.floor(W / 4)), bh = Math.max(2, Math.floor(H / 4));
    this.bloomA = this._rt(bw, bh); this.bloomB = this._rt(bw, bh);
    const cw = Math.max(2, bw >> 1), ch = Math.max(2, bh >> 1);
    this.bloomC = this._rt(cw, ch); this.bloomD = this._rt(cw, ch);
    this.compRT = this._rt(W, H, { type: THREE.UnsignedByteType });
    this.bw = bw; this.bh = bh;
    this.matFinal.uniforms.uRes.value.set(W, H);
  }

  dispose() {
    for (const k of ['mainRT', 'bloomA', 'bloomB', 'bloomC', 'bloomD', 'compRT']) {
      if (this[k]) { this[k].dispose(); this[k] = null; }
    }
  }

  _pass(rt, mat) {
    const r = this.renderer;
    r.setRenderTarget(rt);
    this.quad.material = mat;
    r.render(this.quadScene, this.quadCam);
  }

  render(time, state = {}) {
    const r = this.renderer, sc = this.scene, cam = this.camera;
    r.setRenderTarget(null);
    r.autoClear = true;

    // 1) HDR scene
    cam.layers.mask = 0b111;
    r.shadowMap.needsUpdate = true;
    r.setRenderTarget(this.mainRT);
    r.setClearColor(0x000000, 1);
    r.clear(true, true, true);
    r.render(sc, cam);
    this.stats.calls = r.info.render.calls; this.stats.tris = r.info.render.triangles;

    // 2) bloom chain
    const mb = this.matBright; mb.uniforms.tMain.value = this.mainRT.texture; mb.uniforms.uThreshold.value = state.bloomThreshold ?? 0.95;
    this._pass(this.bloomA, mb);
    const bl = this.matBlur;
    const blur = (src, dst, dx, dy) => { bl.uniforms.tMap.value = src.texture; bl.uniforms.uDir.value.set(dx / src.width, dy / src.height); this._pass(dst, bl); };
    blur(this.bloomA, this.bloomB, 1, 0);
    blur(this.bloomB, this.bloomA, 0, 1);
    // wider second level
    bl.uniforms.tMap.value = this.bloomA.texture; bl.uniforms.uDir.value.set(1.5 / this.bloomA.width, 0); this._pass(this.bloomC, bl);
    blur(this.bloomC, this.bloomD, 0, 1.4);
    blur(this.bloomD, this.bloomC, 1.4, 0);
    blur(this.bloomC, this.bloomD, 0, 1.4);

    // 3) composite: bloom + ACES + natural grade
    const mc = this.matComp.uniforms;
    mc.tMain.value = this.mainRT.texture; mc.tBloomA.value = this.bloomA.texture; mc.tBloomB.value = this.bloomD.texture;
    mc.uExposure.value = state.exposure ?? 0.92; mc.uBloomStrength.value = state.bloomStrength ?? 0.24;
    mc.uClear.value = state.clear ?? 0; mc.uTime.value = time;
    this._pass(this.compRT, this.matComp);

    // 4) FXAA + vignette + grain + fade to canvas
    const mf = this.matFinal.uniforms;
    mf.tComp.value = this.compRT.texture; mf.uTime.value = time;
    mf.uFade.value = state.fade ?? 1; mf.uVignette.value = state.vignette ?? 0.16; mf.uGrain.value = state.grain ?? 0.012;
    mf.uFadeColor.value.set(state.fadeColor || '#f6efe3');
    this._pass(null, this.matFinal);
  }
}
