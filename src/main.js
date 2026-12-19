import * as THREE from 'three';
import { PostPipeline } from './post.js';
import { SkySystem } from './sky.js';
import { createTerrain, createPond, terrainHeight, WATER_Y, POND, HOUSE } from './terrain.js';
import { createForest, createMeadow } from './flora.js';
import { createMountains, updateMountains } from './mountains.js';
import { createVillage } from './village.js';
import { Castle } from './castle.js';
import { createJumpStage, JUMP } from './jump.js';
import { MusicEngine } from './audio.js';
import { SHARED_TOON } from './materials.js';
import { clamp, lerp, smoothstep, smoother, easeInOut, TAU } from './utils.js';

const params = new URLSearchParams(location.search);
const qualityParam = params.get('quality');
const lowPower = (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const quality = qualityParam || (lowPower ? 'low' : 'high');
const stillParam = params.get('still') === '1' || params.has('t');
const fixedT = params.has('t') ? parseFloat(params.get('t')) : null;
const autoMusic = params.get('autoplay') !== '0';

const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = true;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 2600);
scene.add(camera);

// ---------------- lights ----------------
const hemi = new THREE.HemisphereLight('#d6cdec', '#7d8a70', 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffd8c0', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(quality === 'low' ? 1024 : 2048, quality === 'low' ? 1024 : 2048);
sun.shadow.camera.left = -25; sun.shadow.camera.right = 25; sun.shadow.camera.top = 24; sun.shadow.camera.bottom = -22;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 190;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
const sunTarget = new THREE.Object3D(); scene.add(sunTarget); sun.target = sunTarget;
scene.add(sun);
// cool sky fill from the right so shadowed metal & foliage keep readable form
const fill = new THREE.DirectionalLight('#cfe0ff', 0.25);
fill.position.set(38, 26, 44); scene.add(fill);

let sky, terrain, pond, mountains, village, castle, post, music, envMaps = null, jumpStage = null;

// ---------------- procedural PBR environment maps (dawn pastel + clear alpine daylight) ----------------
function makeEnvTexture(renderer, zenith, mid, horizon, ground, sunCol) {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(60, 40, 20);
  const pos = geo.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const cZ = new THREE.Color(zenith), cM = new THREE.Color(mid), cH = new THREE.Color(horizon), cG = new THREE.Color(ground), tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 60;
    if (y >= 0) tmp.copy(cH).lerp(cM, smoothstep(0.0, 0.24, y)).lerp(cZ, smoothstep(0.12, 0.8, y));
    else tmp.copy(cH).lerp(cG, smoothstep(0.0, 0.22, -y));
    cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(geo, domeMat));
  // bright sun + soft cloud glows: these are what the metal domes & chimneys pick up as specular reflections
  const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(sunCol).multiplyScalar(30) });
  const sunGeo = new THREE.SphereGeometry(5.5, 16, 10);
  const sunBlob = new THREE.Mesh(sunGeo, sunMat); sunBlob.position.set(-26, 30, 26); envScene.add(sunBlob);
  const glowMat2 = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(3.4) });
  const glowGeo = new THREE.SphereGeometry(1, 12, 8);
  for (const [x, y, z, s] of [[-22, 36, 16, 11], [28, 26, 22, 8], [6, 42, 26, 12], [-42, 18, -12, 9], [18, 34, -20, 7]]) {
    const b = new THREE.Mesh(glowGeo, glowMat2); b.position.set(x, y, z); b.scale.setScalar(s); envScene.add(b);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  geo.dispose(); domeMat.dispose(); sunGeo.dispose(); sunMat.dispose(); glowGeo.dispose(); glowMat2.dispose();
  return rt.texture;
}
function createEnvMaps(renderer) {
  return {
    pastel: makeEnvTexture(renderer, '#8c8dd2', '#c9b6df', '#f3d4cb', '#6f7f66', '#ffe2c6'),
    clear: makeEnvTexture(renderer, '#2c6fd2', '#6aa6e8', '#d6ebf8', '#5f7a52', '#fff2d6'),
  };
}
let bokeh = null;
const state = {
  ready: false, paused: false, shotT: fixedT ?? 0, elapsed: 0, cycleT: fixedT ?? 0, fade: 1,
  orbit: { yaw: 0, pitch: 0, zoom: 1, targetYaw: 0, targetPitch: 0, targetZoom: 1 },
  stats: { fps: 60, calls: 0, tris: 0 },
  autoLoop: !stillParam,
  capture: false,
};
// 55 s loop = scene 1 (44 s: 10 s push-in storyboard + 34 s steady meadow walk, 30.8 m / ~52 footfalls)
//            → white flash → scene 2 (11 s: the castle leaps across a rocky gorge, like the reference 30–38 s)
//            → white flash → loop
const SHOT_LEN = JUMP.S1;               // 44.0 s first segment
const JUMP_LEN = JUMP.LEN;              // 11.0 s jump segment
const TOTAL_LEN = SHOT_LEN + JUMP_LEN;  // 55.0 s
const STORY_LEN = 10.0;
const WALK_V = 0.70, CASTLE_CX0 = 6.91; // root x0 (6.65) + castle geometry centre (0.26)
const BASE_TAN = Math.tan(THREE.MathUtils.degToRad(17));
const FLASH_RISE = 0.28, FLASH_FALL = 0.62;

// master timeline: scene 1 (meadow walk) / scene 2 (gorge jump) with a white flash at both cuts
function timelineAt(t) {
  const tt = ((t % TOTAL_LEN) + TOTAL_LEN) % TOTAL_LEN;
  const scene = tt < SHOT_LEN ? 1 : 2;
  const lt = scene === 2 ? tt - SHOT_LEN : 0;
  let flash;
  if (scene === 1) flash = Math.max(smoothstep(SHOT_LEN - FLASH_RISE, SHOT_LEN, tt), tt < FLASH_FALL ? 1 - smoothstep(0, FLASH_FALL, tt) : 0);
  else flash = Math.max(1 - smoothstep(SHOT_LEN, SHOT_LEN + FLASH_FALL, tt), smoothstep(TOTAL_LEN - FLASH_RISE, TOTAL_LEN, tt));
  let cover = flash, fadeColor = '#ffffff';
  if (scene === 1) {
    const creamCover = 1 - smoothstep(0, 1.2, tt);   // gentle cream fade-in at the very start of the loop
    if (creamCover > flash) { cover = creamCover; fadeColor = '#f6efe3'; }
  }
  return { tt, scene, lt, shotT: scene === 1 ? tt : 0, skyT: scene === 1 ? tt : 12.0, flash, fade: 1 - cover, fadeColor };
}

// scene 2 camera: wide side view of both cliffs; gentle pan following the jump, 16:9 framing widened for narrow screens
const JUMP_CAM = { D: 68.0, cy: 16.2, tz: 15.6, x0: 89.1, x1: 105.0 };
function computeJumpCam(lt) {
  const J = JUMP;
  const pan = smoother(clamp((lt - 1.2) / 6.6));
  const s = clamp((lt - J.T_TAKEOFF) / (J.T_LAND - J.T_TAKEOFF));
  const arc = lt >= J.T_TAKEOFF && lt < J.T_LAND ? 4 * s * (1 - s) : 0;
  const cx = lerp(JUMP_CAM.x0, JUMP_CAM.x1, pan);
  const tz = JUMP_CAM.tz + 0.9 * arc;
  _basePos.set(cx, JUMP_CAM.cy + 0.25 * arc, J.STAGE_Z + JUMP_CAM.D);
  _baseTgt.set(cx, tz, J.STAGE_Z);
  let fov = 34;
  const aspect = camera.aspect;
  if (aspect < 16 / 9) {
    const covAspect = Math.min(aspect, 16 / 9);
    fov = Math.min(46, 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(17)) * (16 / 9) / covAspect) * 180 / Math.PI);
    if (aspect < 1.2) {
      const k = clamp((1.2 - aspect) / 0.6);
      fov = lerp(fov, 52, k);
      const off = _basePos.clone().sub(_baseTgt).multiplyScalar(lerp(1.0, 1.08, k));
      _basePos.copy(_baseTgt).add(off);
      _baseTgt.y -= 1.2 * k;
    }
  }
  if (Math.abs(camera.fov - fov) > 1e-4) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

// ---------------- timeline camera (Blender film framing: 42 mm-equivalent distances mapped to the 34° web camera) ----------------
const _basePos = new THREE.Vector3(), _baseTgt = new THREE.Vector3();

function computeBaseCam(shotT) {
  const u = clamp(shotT / STORY_LEN, 0, 1);
  const e = lerp(u, smoother(u), 0.55);
  const D = lerp(63.6, 50.9, e);                 // camera distance to the castle plane
  const sx = lerp(0.632, 0.755, e);              // castle centre screen x
  const cz = lerp(10.4, 11.0, e);                // camera height
  const tz = lerp(7.90, 8.35, e);                // look-at height
  const W = D * BASE_TAN * (16 / 9);             // visible half-width at the castle plane
  const tx = (CASTLE_CX0 - WALK_V * shotT) - (sx - 0.5) * 2 * W;
  _basePos.set(tx, cz, D);
  _baseTgt.set(tx, tz, 0);
  const time = state.elapsed;
  _basePos.x += Math.sin(time * 0.31) * 0.08;
  _basePos.y += Math.sin(time * 0.52 + 0.6) * 0.05;
  _baseTgt.y += Math.sin(time * 0.37 + 1.2) * 0.04;
  // responsive framing: widen FOV on 4:3-ish screens; on portrait phones build a tall poster composition
  const aspect = camera.aspect;
  let fov = 34;
  if (aspect < 16 / 9) {
    const covAspect = Math.min(aspect, 16 / 9);
    fov = Math.min(46, 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(17)) * (16 / 9) / covAspect) * 180 / Math.PI);
    if (aspect < 1.2) {
      const k = clamp((1.2 - aspect) / 0.6); // 0 at 1.2 → 1 at 0.6 and below
      fov = lerp(fov, 52, k);
      const off = _basePos.clone().sub(_baseTgt).multiplyScalar(lerp(1.0, 1.30, k));
      const eyeY = _basePos.y;
      // pan a little less so the walking castle stays inside the narrow frame
      const xk = lerp(1.0, 0.72, k);
      _baseTgt.x *= xk;
      // pitch down to trade empty sky for lush foreground meadow
      _baseTgt.y -= 5.2 * k;
      _basePos.copy(_baseTgt).add(off);
      _basePos.y = eyeY + 1.2 * k;
    }
  }
  if (Math.abs(camera.fov - fov) > 1e-4) { camera.fov = fov; camera.updateProjectionMatrix(); }
}
function updateCamera(tl) {
  const o = state.orbit;
  // smooth orbit easing
  o.yaw += (o.targetYaw - o.yaw) * 0.12; o.pitch += (o.targetPitch - o.pitch) * 0.12; o.zoom += (o.targetZoom - o.zoom) * 0.12;
  if (tl.scene === 2) computeJumpCam(tl.lt); else computeBaseCam(tl.shotT);
  const off = _basePos.clone().sub(_baseTgt);
  const zoom = o.zoom;
  // scale around target
  off.multiplyScalar(1 / zoom);
  // yaw around world Y
  const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw);
  off.applyQuaternion(qy);
  // pitch around camera right
  const right = new THREE.Vector3().crossVectors(off, new THREE.Vector3(0, 1, 0)).normalize();
  const qp = new THREE.Quaternion().setFromAxisAngle(right, o.pitch);
  off.applyQuaternion(qp);
  camera.position.copy(_baseTgt).add(off);
  camera.lookAt(_baseTgt);
  // the blurred foreground flowers belong to the meadow shot only
  if (bokeh) { bokeh.group.visible = tl.scene === 1; if (tl.scene === 1) bokeh.update(state.elapsed, camera.aspect); }
}

// ---------------- world init ----------------
async function init() {
  const dprCap = quality === 'low' ? 1.25 : 2.0;
  let dpr = Math.min(window.devicePixelRatio || 1, dprCap);
  if (window.innerWidth * dpr > 2200) dpr = 2200 / window.innerWidth;
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();

  envMaps = createEnvMaps(renderer);
  scene.environment = envMaps.pastel;
  scene.environmentIntensity = 0.72;
  sky = new SkySystem(scene, quality);
  terrain = createTerrain(scene, quality);
  pond = createPond(scene);
  mountains = createMountains(scene);
  createForest(scene, quality);
  createMeadow(scene, quality);
  village = createVillage(scene, camera, quality);
  bokeh = village.bokeh;

  // castle (supports inlined base64 buffer in the standalone build)
  let castleInput = './assets/castle.glb';
  if (window.__CASTLE_GLB_BASE64__) {
    const bin = atob(window.__CASTLE_GLB_BASE64__); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    castleInput = bytes.buffer;
    window.__CASTLE_GLB_BASE64__ = null;
  }
  castle = await Castle.load(scene, castleInput, quality);
  jumpStage = createJumpStage(scene, quality);

  post = new PostPipeline(renderer, scene, camera, { quality });
  post.setSize(window.innerWidth, window.innerHeight, dpr);
  scene.fog = new THREE.Fog(0xe7d5dc, 70, 430);

  // music
  if (autoMusic) {
    music = new MusicEngine(document.getElementById('music'));
  } else {
    const btn = document.getElementById('music'); if (btn) btn.style.display = 'none';
  }

  window.addEventListener('resize', onResize);
  setupInput();
  state.ready = true;
  document.body.classList.add('ready');
  const hint = document.getElementById('hint');
  if (hint && !lowPower) { setTimeout(() => hint.classList.add('show'), 900); setTimeout(() => { hint.classList.remove('show'); hint.classList.add('fade'); }, 6400); }
  // warm up one frame & start
  requestAnimationFrame(frame);
  window.__howl.ready = true;
}

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, quality === 'low' ? 1.25 : 2.0);
  if (w * dpr > 2200) dpr = 2200 / w;
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (post) post.setSize(w, h, dpr);
}

// ---------------- input ----------------
function setupInput() {
  let dragging = false, lastX = 0, lastY = 0, pid = null, pinchD = 0;
  const pointers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.classList.add('dragging'); }
    if (pointers.size === 2) { const p = [...pointers.values()]; pinchD = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const p = [...pointers.values()]; const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      if (pinchD > 0) { state.orbit.targetZoom = clamp(state.orbit.targetZoom * (d / pinchD), 0.62, 1.6); }
      pinchD = d; return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
    state.orbit.targetYaw = clamp(state.orbit.targetYaw - dx * 0.0042, -0.72, 0.72);
    state.orbit.targetPitch = clamp(state.orbit.targetPitch - dy * 0.0030, -0.20, 0.26);
  });
  const up = (e) => { pointers.delete(e.pointerId); if (pointers.size === 0) { dragging = false; canvas.classList.remove('dragging'); } if (pointers.size < 2) pinchD = 0; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); state.orbit.targetZoom = clamp(state.orbit.targetZoom * Math.exp(-e.deltaY * 0.0009), 0.62, 1.6); }, { passive: false });
  canvas.addEventListener('dblclick', () => resetOrbit());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.key === 'r' || e.key === 'R') { state.shotT = 0; state.cycleT = 0; resetOrbit(); }
    else if (e.key === 'm' || e.key === 'M') { if (music) music.toggle(); }
    else if (e.key === 'ArrowRight') { state.paused = true; state.shotT = Math.min(TOTAL_LEN, state.shotT + 0.5); state.cycleT = state.shotT; }
    else if (e.key === 'ArrowLeft') { state.paused = true; state.shotT = Math.max(0, state.shotT - 0.5); state.cycleT = state.shotT; }
  });
}
function resetOrbit() { state.orbit.targetYaw = 0; state.orbit.targetPitch = 0; state.orbit.targetZoom = 1; }
function togglePause() { state.paused = !state.paused; if (!state.paused && state.cycleT >= TOTAL_LEN) state.cycleT = 0; }

// ---------------- per-frame ----------------
let lastNow = performance.now(), fpsAcc = 0, fpsFrames = 0, fpsLast = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000)); lastNow = now;
  if (!state.ready || state.capture) return;
  step(rawDt, now);
}
function step(dt, now = performance.now()) {
  if (state.elapsed === 0 && state.shotT === 0) lastNow = now;
  const animDt = state.paused ? 0 : dt;
  state.elapsed += animDt;
  let stageReset = false;
  if (state.autoLoop && !state.paused) {
    state.cycleT += dt;
    if (state.cycleT >= TOTAL_LEN) { state.cycleT -= TOTAL_LEN; stageReset = true; }
    state.shotT = state.cycleT;
  } else if (fixedT !== null && !state.paused) {
    state.shotT = fixedT; state.cycleT = fixedT;
  } else {
    state.cycleT = state.shotT;
  }
  const tl = timelineAt(state.shotT);
  if (state._scene !== tl.scene) { stageReset = true; state._scene = tl.scene; }
  state.fade = tl.fade;
  // sky + light state (scene 2 is full clear alpine daylight)
  const ls = sky.update(tl.skyT, state.elapsed, dt);
  hemi.color.copy(ls.hemiSky); hemi.groundColor.copy(ls.hemiGround); hemi.intensity = ls.hemiIntensity;
  sun.color.copy(ls.sunColor); sun.intensity = ls.sunIntensity;
  fill.intensity = ls.fillIntensity;
  scene.environment = ls.clear > 0.5 ? envMaps.clear : envMaps.pastel;
  scene.environmentIntensity = ls.envIntensity;
  SHARED_TOON.uSunDir.value.copy(ls.sunDir);
  scene.fog.color.copy(ls.fogColor); scene.fog.near = ls.fogNear; scene.fog.far = ls.fogFar;
  // shadow frustum follows the active stage (meadow/house in scene 1, the gorge cliffs in scene 2)
  if (tl.scene === 1) {
    const stageX = lerp(castle.root.position.x, HOUSE.x, 0.42);
    sunTarget.position.set(stageX, 1.5, 2.0);
    sun.position.set(stageX + ls.sunDir.x * 95, 1.5 + ls.sunDir.y * 95, 2.0 + ls.sunDir.z * 95);
  } else {
    const stageX = castle.root.position.x;
    sunTarget.position.set(stageX, 16.0, JUMP.STAGE_Z + 2.0);
    sun.position.set(stageX + ls.sunDir.x * 95, 16.0 + ls.sunDir.y * 95, JUMP.STAGE_Z + 2.0 + ls.sunDir.z * 95);
  }
  sunTarget.updateMatrixWorld();
  // castle + smoke + jump stage
  if (tl.scene === 2) castle.update(SHOT_LEN + tl.lt, state.elapsed, dt, tl.lt, { scene: 'jump', lt: tl.lt, resetSmoke: stageReset });
  else castle.update(tl.shotT, state.elapsed, dt, tl.shotT, { scene: 'walk', resetSmoke: stageReset });
  if (jumpStage) jumpStage.update(tl.lt, tl.scene === 2);
  village.update(dt, state.elapsed, ls.clear);
  updateMountains(mountains, ls.clear, state.elapsed, camera);
  pond.mat.uniforms.uClear.value = ls.clear;
  SHARED_TOON.uPatinaGlobal.value = 1.0;
  updateCamera(tl);

  // post state
  post.render(state.elapsed, {
    clear: ls.clear, fade: state.fade, fadeColor: tl.fadeColor,
    exposure: lerp(0.9, 0.83, ls.clear), bloomThreshold: lerp(0.92, 0.98, ls.clear), bloomStrength: lerp(0.18, 0.22, ls.clear),
    vignette: 0.16, grain: 0.012,
  });
  // fps tracking
  fpsAcc += dt; fpsFrames++;
  if (now - fpsLast > 500) {
    state.stats.fps = Math.round(fpsFrames / Math.max(0.001, (now - fpsLast) / 1000)); fpsFrames = 0; fpsLast = now;
    state.stats.calls = post && post.stats ? post.stats.calls : renderer.info.render.calls;
    state.stats.tris = post && post.stats ? post.stats.tris : renderer.info.render.triangles;
  }
}

// ---------------- debug API ----------------
window.__howl = {
  ready: false,
  get state() { const tl = timelineAt(state.shotT); return { ready: state.ready, paused: state.paused, shotT: state.shotT, elapsed: state.elapsed, clear: sky?.clear ?? 0, fade: state.fade, scene: tl.scene, lt: +tl.lt.toFixed(2), flash: +tl.flash.toFixed(2), fanAngle: castle?.fan ? castle.fan.rotation.z : 0, lampAngle: castle?.lamp ? castle.lamp.rotation.z : 0, orbit: { ...state.orbit }, stats: { ...state.stats }, quality }; },
  setShot(t) { state.autoLoop = false; state.paused = true; state.shotT = t; state.cycleT = t; },
  play() { state.autoLoop = true; state.paused = false; },
  pause() { state.paused = true; },
  replay() { state.autoLoop = true; state.paused = false; state.cycleT = 0; state.shotT = 0; },
  setOrbit(yaw = 0, pitch = 0, zoom = 1) { state.orbit.targetYaw = yaw; state.orbit.targetPitch = pitch; state.orbit.targetZoom = zoom; state.orbit.yaw = yaw; state.orbit.pitch = pitch; state.orbit.zoom = zoom; },
  resetOrbit,
  stepOnce(dt = 1 / 60) { step(dt, performance.now()); },
  // deterministic offline frame rendering for video capture (advances everything by a fixed 1/30 s step)
  captureFrame(t) { state.capture = true; state.autoLoop = false; state.paused = true; state.shotT = t; state.cycleT = t; state.elapsed = t; step(1 / 30, performance.now()); },
  endCapture() { state.capture = false; },
  get renderer() { return renderer; }, get scene() { return scene; }, get camera() { return camera; }, get castle() { return castle; }, get music() { return music; }, get village() { return village; }, get sky() { return sky; }, get post() { return post; }, get jumpStage() { return jumpStage; },
};

init().catch((err) => {
  console.error('init failed', err);
  document.body.classList.add('failed');
  const sub = document.querySelector('.curtain-sub'); if (sub) sub.textContent = '加载失败：' + (err && err.message ? err.message : err);
});
