import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { patinaStdMat, bakedMat, SHARED_TOON, spriteMat } from './materials.js';
import { clamp, lerp, smoothstep, mulberry32, TAU, makeCanvasTexture } from './utils.js';
import { JUMP, jumpPose } from './jump.js';

// ---------------------------------------------------------------------------
//  Rig: every leg is an IDENTICAL instance (mirrored) of one canonical piston leg template.
//  The template geometry is the model's rear-right leg (the classic splayed walking leg).
// ---------------------------------------------------------------------------
const TPL_NAME = 'leg_rear_right';
const TPL_REST = { H: [2.12, 2.90, -0.08], K: [2.12, 1.74, 0.68], A: [3.52, 0.22, 1.34], F: [3.56, 0.05, 1.80] };
// Four IDENTICAL mirrored copies of one leg template; each leg hangs like a stilt from its hip anchor and steps along world X.
// sx: +1 = right side (+X), -1 = left side (-X, mirrored); sz only mirrors the knee/pole direction front (-Z? sz=+1 → knee toward camera) vs rear.
const LEG_LAYOUT = [
  { name: 'leg_front_left',  sx: -1, sz:  1, hip: [-2.25, 2.90,  1.65], phase: 0.0 },
  { name: 'leg_front_right', sx:  1, sz:  1, hip: [ 2.25, 2.90,  1.65], phase: 0.5 },
  { name: 'leg_rear_left',   sx: -1, sz: -1, hip: [-2.50, 2.90, -1.05], phase: 0.5 },
  { name: 'leg_rear_right',  sx:  1, sz: -1, hip: [ 2.50, 2.90, -1.05], phase: 0.0 },
];
const FOOT_REST_Y = 0.05;
const LEG_STRETCH_Y = 1.26; // vertical stretch makes the piston legs read as long, slender stilts

export const STACK_TOPS = [
  // x, y, z, weight, kind  (chimney / funnel tops, Blender → Three)
  [4.60, 16.46, -0.44, 1.0, 'main'],
  [6.16, 14.96, -0.76, 0.8, 'mid'],
  [5.40, 13.74, -1.15, 0.55, 'small'],
  [3.04, 15.64, -0.02, 0.36, 'thin'],
];

const EMISSIVE = {
  win_glow:      { color: '#ffad4a', intensity: 2.25 },
  win_glow_soft: { color: '#ffb257', intensity: 1.55 },
  glass_lantern: { color: '#ffd27c', intensity: 2.6 },
  lamp_bulb:     { color: '#fff0cf', intensity: 4.2 },
  lamp_glow:     { color: '#ffc470', intensity: 3.4 },
};

// hand-tuned glossy PBR specs (the clean look): metal/rough are absolute values, env = envMapIntensity
const SPEC = {
  steel_blue:      { metal: 0.86, rough: 0.29, env: 1.85, bright: 1.32, patina: '#7d4f36', amount: 0.32, scale: 0.85 },
  steel_blue_lt:   { metal: 0.88, rough: 0.26, env: 1.95, bright: 1.32, patina: '#8a5a3e', amount: 0.28, scale: 0.9 },
  steel_blue_dark: { metal: 0.84, rough: 0.32, env: 1.7, bright: 1.28, patina: '#6b4835', amount: 0.32, scale: 0.9 },
  steel_grey:      { metal: 0.9, rough: 0.24, env: 1.9, bright: 1.42, patina: '#7a563f', amount: 0.22, scale: 0.9 },
  steel_light:     { metal: 0.96, rough: 0.18, env: 2.05, bright: 1.35, patina: '#8a6a50', amount: 0.14, scale: 1.0 },
  chrome:          { metal: 1.0, rough: 0.12, env: 2.25, bright: 1.25, patina: '#8a6a50', amount: 0.06, scale: 1.2 },
  gunmetal:        { metal: 0.88, rough: 0.30, env: 1.7, bright: 1.45, patina: '#6d4a36', amount: 0.24, scale: 1.0 },
  copper:          { metal: 0.92, rough: 0.24, env: 1.95, bright: 1.46, patina: '#4f8e7a', amount: 0.3, scale: 0.9 },
  copper_aged:     { metal: 0.86, rough: 0.34, env: 1.85, bright: 1.52, patina: '#4f9480', amount: 0.42, scale: 0.85 },
  copper_dark:     { metal: 0.86, rough: 0.32, env: 1.85, bright: 1.45, patina: '#3f8577', amount: 0.4, scale: 0.9 },
  rose_copper:     { metal: 0.92, rough: 0.27, env: 1.9, bright: 1.55, patina: '#a05e44', amount: 0.22, scale: 0.9 },
  rose_dome:       { metal: 0.86, rough: 0.29, env: 1.9, bright: 1.42, patina: '#7a4836', amount: 0.36, scale: 0.8, grime: 0.34 },
  rose_rust:       { metal: 0.62, rough: 0.48, env: 1.4, bright: 1.62, patina: '#6d4030', amount: 0.3, scale: 0.85 },
  rust:            { metal: 0.32, rough: 0.68, env: 1.1, bright: 1.72, patina: '#3a2a20', amount: 0.32, scale: 0.9 },
  brass:           { metal: 0.96, rough: 0.22, env: 2.0, bright: 1.45, patina: '#6f6a3c', amount: 0.18, scale: 1.1 },
  brass_dark:      { metal: 0.92, rough: 0.29, env: 1.85, bright: 1.45, patina: '#5c5030', amount: 0.2, scale: 1.1 },
  brass_pale:      { metal: 0.96, rough: 0.2, env: 2.05, bright: 1.32, patina: '#7a7042', amount: 0.16, scale: 1.1 },
  stack_bronze:    { metal: 0.88, rough: 0.29, env: 1.95, bright: 1.68, patina: '#8a5a3a', amount: 0.34, scale: 0.8 },
  hub_steel:       { metal: 0.88, rough: 0.30, env: 1.85, bright: 1.55, patina: '#7a5038', amount: 0.24, scale: 1.0 },
  bronze_leg:      { metal: 0.9, rough: 0.28, env: 1.95, bright: 1.6, patina: '#7c5038', amount: 0.24, scale: 1.0 },
  knee_metal:      { metal: 0.9, rough: 0.28, env: 1.95, bright: 1.55, patina: '#7c5038', amount: 0.22, scale: 1.0 },
  foot_rust:       { metal: 0.45, rough: 0.6, env: 1.2, bright: 1.72, patina: '#5a3d2c', amount: 0.3, scale: 1.0 },
  iron_dark:       { metal: 0.86, rough: 0.34, env: 1.65, bright: 1.58, patina: '#8a4f2f', amount: 0.34, scale: 0.95 },
  iron_black:      { metal: 0.82, rough: 0.37, env: 1.55, bright: 1.5, patina: '#7a4a30', amount: 0.3, scale: 0.95 },
  iron_pitted:     { metal: 0.8, rough: 0.42, env: 1.55, bright: 1.62, patina: '#8c5a3a', amount: 0.4, scale: 0.95 },
  black_hole:      { metal: 0.05, rough: 0.8, env: 0.35, bright: 1.0, patina: '#000000', amount: 0.0 },
  hose_blue:       { metal: 0.38, rough: 0.6, env: 1.15, bright: 1.68, patina: '#2f4a56', amount: 0.2, scale: 1.1 },
  deck_slat:       { metal: 0.8, rough: 0.4, env: 1.55, bright: 1.62, patina: '#7a5038', amount: 0.28, scale: 0.9 },
  hull_patina:     { metal: 0.5, rough: 0.55, env: 1.4, bright: 1.62, patina: '#9a5a3a', amount: 0.4, scale: 0.7 },
  hull_rim:        { metal: 0.58, rough: 0.46, env: 1.6, bright: 1.62, patina: '#a5623e', amount: 0.36, scale: 0.75 },
  verdigris:       { metal: 0.52, rough: 0.54, env: 1.4, bright: 1.52, patina: '#a8653f', amount: 0.36, scale: 0.85 },
  teal_paint:      { metal: 0.2, rough: 0.7, env: 1.0, bright: 1.68, patina: '#8a5a3e', amount: 0.3, scale: 0.9 },
  belly_dark:      { metal: 0.4, rough: 0.72, env: 1.0, bright: 1.58, patina: '#6a4a36', amount: 0.26, scale: 0.85 },
  red_iron:        { metal: 0.52, rough: 0.48, env: 1.45, bright: 1.78, patina: '#8c3a2c', amount: 0.2, scale: 0.9 },
  fan_metal:       { metal: 0.72, rough: 0.46, env: 1.75, bright: 1.9, patina: '#5a4a52', amount: 0.22, scale: 0.8 },
  fan_edge:        { metal: 0.74, rough: 0.44, env: 1.75, bright: 1.85, patina: '#5a4a52', amount: 0.2, scale: 0.8 },
  fan_rib:         { metal: 0.84, rough: 0.37, env: 1.85, bright: 1.7, patina: '#7a6250', amount: 0.22, scale: 0.9 },
  roof_a:          { metal: 0.02, rough: 0.84, env: 0.5, bright: 1.72, patina: '#5c4636', amount: 0.3, scale: 0.9, grime: 0.32 },
  roof_b:          { metal: 0.02, rough: 0.85, env: 0.5, bright: 1.62, patina: '#54402f', amount: 0.3, scale: 0.9, grime: 0.32 },
  roof_c:          { metal: 0.02, rough: 0.83, env: 0.5, bright: 1.68, patina: '#644b39', amount: 0.28, scale: 0.9, grime: 0.32 },
  roof_moss:       { metal: 0.02, rough: 0.86, env: 0.45, bright: 1.78, patina: '#6f6a3c', amount: 0.34, scale: 0.9, grime: 0.3 },
  roof_under:      { metal: 0.02, rough: 0.86, env: 0.4, bright: 1.55, patina: '#3a241a', amount: 0.2 },
  plaster:         { metal: 0.0, rough: 0.88, env: 0.45, bright: 1.48, patina: '#b29b78', amount: 0.26, grime: 0.26 },
  plaster_cream:   { metal: 0.0, rough: 0.88, env: 0.45, bright: 1.46, patina: '#b8a382', amount: 0.26, grime: 0.26 },
  plaster_yellow:  { metal: 0.0, rough: 0.86, env: 0.45, bright: 1.6, patina: '#c7a05a', amount: 0.24, grime: 0.24 },
  timber:          { metal: 0.0, rough: 0.82, env: 0.45, bright: 1.7, patina: '#3a2a1e', amount: 0.2, grime: 0.2 },
  timber_red:      { metal: 0.0, rough: 0.82, env: 0.45, bright: 1.6, patina: '#5a3020', amount: 0.2 },
  door_wood:       { metal: 0.0, rough: 0.8, env: 0.45, bright: 1.6, patina: '#4a3020', amount: 0.2 },
  soil:            { metal: 0.0, rough: 0.92, env: 0.35, bright: 1.5, patina: '#2a2018', amount: 0.2 },
  rope:            { metal: 0.0, rough: 0.9, env: 0.35, bright: 1.5, patina: '#3a2e22', amount: 0.2 },
  leaf_a:          { metal: 0.0, rough: 0.8, env: 0.45, bright: 1.85, patina: '#2f5a2e', amount: 0.24, grime: 0.3 },
  leaf_b:          { metal: 0.0, rough: 0.8, env: 0.45, bright: 1.85, patina: '#3f6a34', amount: 0.24, grime: 0.3 },
  leaf_c:          { metal: 0.0, rough: 0.8, env: 0.45, bright: 1.8, patina: '#284a2c', amount: 0.24, grime: 0.3 },
  flower_red:      { metal: 0.0, rough: 0.75, env: 0.4, bright: 1.55, patina: '#b04038', amount: 0.1 },
  flower_pink:     { metal: 0.0, rough: 0.75, env: 0.4, bright: 1.5, patina: '#d07a86', amount: 0.1 },
  flower_cream:    { metal: 0.0, rough: 0.75, env: 0.4, bright: 1.35, patina: '#e0d2b0', amount: 0.1 },
  flower_yellow:   { metal: 0.0, rough: 0.75, env: 0.4, bright: 1.45, patina: '#d8a040', amount: 0.1 },
  flag_sage:       { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.4, patina: '#8aa27e', amount: 0.1 },
  flag_blue:       { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.35, patina: '#3a5f9a', amount: 0.1 },
  flag_red:        { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.4, patina: '#b03a30', amount: 0.1 },
  flag_teal:       { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.4, patina: '#2e88a0', amount: 0.1 },
  flag_white:      { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.35, patina: '#d6cdb9', amount: 0.1 },
  flag_yellow:     { metal: 0.0, rough: 0.86, env: 0.3, bright: 1.4, patina: '#cfa93c', amount: 0.1 },
  win_dark:        { metal: 0.0, rough: 0.22, env: 1.7, bright: 1.7, patina: '#13181d', amount: 0.0 },
};

// absolute PBR tuning per material on top of the baked Blender colours (metal, rough, env, gain, grime, jit)
const BAKED_SPEC = {
  steel_blue:      { metal: 0.78, rough: 0.36, env: 1.75, gain: 1.28, grime: 0.2, jit: 0.22 },
  steel_blue_lt:   { metal: 0.78, rough: 0.34, env: 1.8, gain: 1.28, grime: 0.18, jit: 0.22 },
  steel_blue_dark: { metal: 0.8, rough: 0.4, env: 1.6, gain: 1.25, grime: 0.2 },
  steel_grey:      { metal: 0.84, rough: 0.3, env: 1.75, gain: 1.2 },
  steel_light:     { metal: 0.94, rough: 0.18, env: 1.95, gain: 1.15 },
  iron_dark:       { metal: 0.82, rough: 0.36, env: 1.55, gain: 1.25 },
  iron_black:      { metal: 0.72, rough: 0.44, env: 1.45, gain: 1.25 },
  iron_pitted:     { metal: 0.76, rough: 0.44, env: 1.45, gain: 1.25, jit: 0.3 },
  black_hole:      { metal: 0.1, rough: 0.75, env: 0.3, gain: 1.0, jit: 0.05 },
  copper:          { metal: 0.88, rough: 0.28, env: 1.8, gain: 1.2 },
  copper_aged:     { metal: 0.8, rough: 0.38, env: 1.65, gain: 1.22 },
  copper_dark:     { metal: 0.86, rough: 0.34, env: 1.65, gain: 1.22 },
  rose_copper:     { metal: 0.84, rough: 0.32, env: 1.75, gain: 1.2 },
  rose_dome:       { metal: 0.74, rough: 0.38, env: 1.68, gain: 1.24 },
  rose_rust:       { metal: 0.55, rough: 0.48, env: 1.3, gain: 1.25 },
  rust:            { metal: 0.4, rough: 0.66, env: 1.0, gain: 1.2 },
  brass:           { metal: 0.9, rough: 0.24, env: 1.9, gain: 1.18 },
  brass_pale:      { metal: 0.92, rough: 0.2, env: 1.95, gain: 1.15 },
  brass_dark:      { metal: 0.86, rough: 0.3, env: 1.75, gain: 1.18 },
  stack_bronze:    { metal: 0.74, rough: 0.36, env: 1.75, gain: 1.3, grime: 0.22 },
  hub_steel:       { metal: 0.86, rough: 0.28, env: 1.75, gain: 1.25 },
  deck_slat:       { metal: 0.84, rough: 0.32, env: 1.6, gain: 1.25 },
  hose_blue:       { metal: 0.58, rough: 0.4, env: 1.2, gain: 1.25 },
  hull_patina:     { metal: 0.44, rough: 0.5, env: 1.3, gain: 1.35 },
  hull_rim:        { metal: 0.5, rough: 0.42, env: 1.4, gain: 1.32 },
  verdigris:       { metal: 0.48, rough: 0.48, env: 1.3, gain: 1.3 },
  teal_paint:      { metal: 0.18, rough: 0.6, env: 0.8, gain: 1.3 },
  belly_dark:      { metal: 0.42, rough: 0.62, env: 0.95, gain: 1.3 },
  red_iron:        { metal: 0.6, rough: 0.34, env: 1.5, gain: 1.28 },
  fan_metal:       { metal: 0.66, rough: 0.48, env: 1.45, gain: 1.5, grime: 0.2 },
  fan_edge:        { metal: 0.7, rough: 0.42, env: 1.5, gain: 1.5 },
  fan_rib:         { metal: 0.76, rough: 0.36, env: 1.6, gain: 1.42 },
  knee_metal:      { metal: 0.82, rough: 0.3, env: 1.7, gain: 1.32 },
  bronze_leg:      { metal: 0.88, rough: 0.26, env: 1.85, gain: 1.3 },
  foot_rust:       { metal: 0.62, rough: 0.46, env: 1.2, gain: 1.35 },
  roof_a:          { metal: 0.02, rough: 0.78, env: 0.5, gain: 1.32, grime: 0.14 },
  roof_b:          { metal: 0.02, rough: 0.8, env: 0.5, gain: 1.3, grime: 0.14 },
  roof_c:          { metal: 0.02, rough: 0.76, env: 0.5, gain: 1.3, grime: 0.14 },
  roof_moss:       { metal: 0.0, rough: 0.82, env: 0.45, gain: 1.28 },
  roof_under:      { metal: 0.0, rough: 0.85, env: 0.4, gain: 1.2 },
  plaster:         { metal: 0.0, rough: 0.86, env: 0.45, gain: 1.28 },
  plaster_cream:   { metal: 0.0, rough: 0.86, env: 0.45, gain: 1.26 },
  plaster_yellow:  { metal: 0.0, rough: 0.82, env: 0.45, gain: 1.26 },
  timber:          { metal: 0.0, rough: 0.8, env: 0.45, gain: 1.35 },
  timber_red:      { metal: 0.0, rough: 0.8, env: 0.45, gain: 1.32 },
  door_wood:       { metal: 0.0, rough: 0.78, env: 0.45, gain: 1.32 },
  soil:            { metal: 0.0, rough: 0.9, env: 0.35, gain: 1.2 },
  rope:            { metal: 0.0, rough: 0.88, env: 0.35, gain: 1.25 },
  leaf_a:          { metal: 0.0, rough: 0.78, env: 0.45, gain: 1.4 },
  leaf_b:          { metal: 0.0, rough: 0.78, env: 0.45, gain: 1.4 },
  leaf_c:          { metal: 0.0, rough: 0.78, env: 0.45, gain: 1.4 },
  flower_red:      { metal: 0.0, rough: 0.72, env: 0.4, gain: 1.4 },
  flower_pink:     { metal: 0.0, rough: 0.72, env: 0.4, gain: 1.4 },
  flower_cream:    { metal: 0.0, rough: 0.72, env: 0.4, gain: 1.3 },
  flower_yellow:   { metal: 0.0, rough: 0.72, env: 0.4, gain: 1.35 },
  flag_sage:       { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.25 },
  flag_teal:       { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.25 },
  flag_yellow:     { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.25 },
  flag_red:        { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.25 },
  flag_white:      { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.2 },
  flag_blue:       { metal: 0.0, rough: 0.85, env: 0.3, gain: 1.25 },
  win_dark:        { metal: 0.0, rough: 0.22, env: 1.6, gain: 1.4, jit: 0.05 },
};

const BAKED_GAIN = {
  belly_dark: 3.6,
  black_hole: 1.6,
  brass: 11.83,
  brass_dark: 10.27,
  brass_pale: 14.58,
  bronze_leg: 12.96,
  copper: 13.19,
  copper_aged: 8.9,
  copper_dark: 12.29,
  deck_slat: 9.45,
  fan_edge: 7.67,
  fan_metal: 6.53,
  fan_rib: 8.1,
  flag_blue: 1.56,
  flag_red: 1.6,
  flag_sage: 1.7,
  flag_teal: 1.61,
  flag_white: 1.55,
  flag_yellow: 1.6,
  flower_cream: 1.56,
  flower_pink: 1.74,
  flower_red: 1.79,
  flower_yellow: 1.68,
  foot_rust: 6.63,
  glass_lantern: 1.72,
  hose_blue: 5.74,
  hub_steel: 9.4,
  hull_patina: 2.7,
  hull_rim: 3.13,
  iron_black: 5.93,
  iron_dark: 8.89,
  iron_pitted: 6.82,
  knee_metal: 9.92,
  lamp_bulb: 1.76,
  leaf_a: 2.49,
  leaf_b: 2.51,
  leaf_c: 2.51,
  plaster: 1.81,
  plaster_cream: 1.65,
  plaster_yellow: 2.05,
  red_iron: 4.59,
  roof_a: 2.3,
  roof_b: 1.95,
  roof_c: 2.08,
  roof_moss: 1.84,
  roof_under: 1.8,
  rope: 1.73,
  rose_copper: 10.34,
  rose_dome: 4.83,
  rose_rust: 4.53,
  rust: 4.41,
  soil: 1.65,
  stack_bronze: 6.89,
  steel_blue: 6.21,
  steel_blue_dark: 6.29,
  steel_blue_lt: 5.7,
  steel_grey: 7.12,
  steel_light: 16.0,
  teal_paint: 2.56,
  timber: 1.99,
  verdigris: 3.3,
  win_dark: 2.35,
  win_glow: 1.83,
  win_glow_soft: 2.19,
};

// wind flutter for the flags on top of the castle (cloth vertices are displaced in the vertex shader)
function withWind(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader) => {
    if (prev) prev(shader);
    shader.uniforms.uTime = SHARED_TOON.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
vec3 windFlag(vec3 p) {
  // big pale flag streaming from the top mast (hoist at x = 0.95, tail toward +x)
  if (p.x > 0.4 && p.x < 3.7 && p.y > 16.5) {
    float w = clamp((p.x - 0.95) / 2.35, 0.0, 1.0);
    float ww = pow(w, 1.15);
    float ph = p.x * 3.1 - uTime * 5.6 + (p.y - 18.2) * 2.2;
    float ph2 = p.x * 5.6 - uTime * 8.3 + (p.y - 18.2) * 2.0;
    p.z += (sin(ph) * 0.40 + sin(ph2) * 0.11) * ww + 0.06 * w * sin(uTime * 2.1 + p.x * 1.4);
    p.y += (sin(ph * 0.82 + 0.8) * 0.15 - 0.05) * w;
    p.x -= 0.06 * ww * (1.0 - cos(ph));
    return p;
  }
  // small pale flag on the left gable (hoist at x = -4.0, tail toward -x)
  if (p.x < -3.0 && p.x > -5.4) {
    float w = clamp((-4.0 - p.x) / 1.0, 0.0, 1.0);
    float ph = w * 3.6 - uTime * 6.4;
    p.z += (sin(ph) * 0.17 + 0.05 * sin(uTime * 2.3 + w * 2.0)) * w;
    p.y += sin(ph * 0.85 + 0.5) * 0.06 * w - 0.03 * w;
    p.x += 0.03 * w * (1.0 - cos(ph));
    return p;
  }
  // little bunting flags hanging from the slanted line between the right stacks
  float yline = 16.42 - 1.558 * (p.x - 4.84);
  float hang = clamp((yline - p.y) / 0.38, 0.0, 1.0);
  if (hang > 0.0 && p.x > 4.0) {
    float ph = uTime * 7.2 + p.x * 3.6 + p.y * 2.6;
    p.z += (sin(ph) * 0.085 + 0.03 * sin(uTime * 10.5 + p.y * 6.0)) * hang;
    p.x += sin(uTime * 5.8 + p.y * 4.5) * 0.028 * hang;
  }
  return p;
}
`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = windFlag(transformed);');
  };
  mat.customProgramCacheKey = () => 'flag_wind_v1';
  mat.needsUpdate = true;
  return mat;
}

function makeCastleMat(name, src) {
  const em = EMISSIVE[name];
  if (em) return new THREE.MeshBasicMaterial({ color: new THREE.Color(em.color).multiplyScalar(em.intensity), fog: false, toneMapped: false });
  const p = BAKED_SPEC[name] || {};
  const hasVCol = !!(src && src.vertexColors);
  let mat;
  if (hasVCol) {
    mat = bakedMat({
      metal: p.metal ?? clamp((src.metalness ?? 0.3), 0, 1),
      rough: p.rough ?? clamp((src.roughness ?? 0.6) * 0.85, 0.1, 0.95),
      env: p.env ?? 0.9, gain: (BAKED_GAIN[name] ?? 1.9) * ((p.metal ?? 0.4) > 0.45 ? 1.08 : 1.0), grime: p.grime ?? 0.16, jit: p.jit ?? 0.2,
    });
  } else {
    // fallback for flat-colour GLBs
    const c = src && src.color ? src.color.clone() : new THREE.Color('#8a8a8a');
    mat = patinaStdMat(c.multiplyScalar(1.4), { metalness: p.metal ?? 0.5, roughness: p.rough ?? 0.5, envMapIntensity: p.env ?? 1.1 });
  }
  if ((src && src.side === THREE.DoubleSide) || /^fan_|^flag_|^leaf_|^flower_/.test(name)) mat.side = THREE.DoubleSide;
  if (/^flag_/.test(name)) withWind(mat);
  return mat;
}

// soft smoke puff textures (white, tinted by sprite colour)
function makePuffTextures() {
  const texs = [];
  for (let k = 0; k < 3; k++) {
    texs.push(makeCanvasTexture(256, 256, (ctx, w, h) => {
      const rng = mulberry32(100 + k * 17);
      ctx.clearRect(0, 0, w, h);
      ctx.filter = 'blur(6px)';
      for (let i = 0; i < 26; i++) {
        const a = rng() * TAU, rr = Math.sqrt(rng()) * 58;
        const x = 128 + Math.cos(a) * rr, y = 132 + Math.sin(a) * rr * 0.72;
        const r = 26 + rng() * 40;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const alpha = 0.16 + rng() * 0.12;
        g.addColorStop(0, 'rgba(255,255,255,' + alpha + ')');
        g.addColorStop(0.55, 'rgba(255,255,255,' + alpha * 0.55 + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
    }, { srgb: true, aniso: 1 }));
  }
  return texs;
}

class CastleSmoke {
  constructor(root, scene, quality) {
    this.root = root; this.scene = scene;
    this.texs = makePuffTextures();
    this.group = new THREE.Group(); scene.add(this.group);
    const max = quality === 'low' ? 48 : 96;
    this.puffs = [];
    this.timers = STACK_TOPS.map(() => 0);
    this.seeds = STACK_TOPS.map(() => 0);
    for (let i = 0; i < max; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.texs[i % 3], color: 0x4a4448, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false });
      const sp = new THREE.Sprite(mat);
      sp.visible = false; sp.layers.set(2); sp.renderOrder = 5;
      this.group.add(sp);
      this.puffs.push({ sp, alive: false, age: 0, life: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), s0: 1, s1: 3, rot: 0, rotSpd: 0, op: 0.8, dark: 0.3, kind: 'main' });
    }
    this.warm();
  }
  // restart the plume from scratch at the current castle pose (used at t=0 and after timeline jumps)
  warm() {
    for (const p of this.puffs) { p.alive = false; p.sp.visible = false; p.age = 0; }
    this.timers = STACK_TOPS.map(() => 0); this.seeds = STACK_TOPS.map(() => 0);
    for (let i = 0; i < 520; i++) this.update(1 / 60, true);
  }
  spawn(stackIdx) {
    const p = this.puffs.find(q => !q.alive); if (!p) return;
    const [lx, ly, lz, w, kind] = STACK_TOPS[stackIdx];
    const wp = new THREE.Vector3(lx, ly, lz).applyMatrix4(this.root.matrixWorld);
    p.alive = true; p.age = 0; p.kind = kind; p.weight = w;
    p.life = kind === 'main' ? 5.9 : kind === 'mid' ? 5.3 : 4.0;
    p.pos.copy(wp).add(new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.2, (Math.random() - 0.5) * 0.2));
    const r1 = Math.random(), r2 = Math.random();
    p.vel.set(1.15 + r1 * 0.6, 1.0 + r2 * 0.55, 0.05 + (Math.random() - 0.5) * 0.2);
    p.s0 = (kind === 'main' ? 1.05 : kind === 'mid' ? 0.80 : 0.52) * (0.85 + Math.random() * 0.3);
    p.s1 = p.s0 * (4.4 + Math.random() * 1.5) * (kind === 'thin' ? 0.8 : 1);
    p.rot = Math.random() * TAU; p.rotSpd = (Math.random() - 0.5) * 0.42;
    p.op = (kind === 'main' ? 0.66 : kind === 'mid' ? 0.56 : 0.42) * (0.82 + Math.random() * 0.25);
    p.dark = kind === 'thin' ? 0.9 : 0.72;
    p.sp.material.map = this.texs[Math.floor(Math.random() * 3)];
    p.sp.visible = true;
  }
  update(dt, warm = false) {
    const intervals = [0.105, 0.15, 0.22, 0.30];
    for (let s = 0; s < STACK_TOPS.length; s++) {
      this.timers[s] += dt;
      const iv = intervals[s];
      while (this.timers[s] >= iv) { this.timers[s] -= iv; this.spawn(s); }
    }
    for (const p of this.puffs) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) { p.alive = false; p.sp.visible = false; continue; }
      const t = p.age / p.life;
      p.vel.x += (1.25 - p.vel.x) * dt * 0.5;
      p.vel.y += (0.24 - p.vel.y * 0.26) * dt * 0.6;
      p.pos.addScaledVector(p.vel, dt);
      const size = lerp(p.s0, p.s1, Math.pow(t, 0.72));
      p.sp.position.copy(p.pos);
      p.sp.scale.set(size * 1.1, size * 0.98, 1);
      p.sp.material.rotation = p.rot + p.rotSpd * p.age;
      const fadeIn = smoothstep(0, 0.10, t), fadeOut = 1 - smoothstep(0.48, 1.0, t);
      p.sp.material.opacity = p.op * fadeIn * fadeOut;
      // dark charcoal at the funnel → warm grey further up the plume
      const dark = new THREE.Color('#39312f').lerp(new THREE.Color('#7d767c'), smoothstep(0.08, 0.85, t));
      p.sp.material.color.copy(dark);
    }
  }
}

export class Castle {
  constructor(root, bodySway, staticNode, legs, smoke, scene) {
    this.root = root; this.bodySway = bodySway; this.staticNode = staticNode; this.legs = legs; this.smoke = smoke; this.scene = scene;
    // slow, heavy, stilt-legged stride like the reference cut: one full cycle every 3.4 s at 0.70 m/s
    this.T = 3.40; this.D = 0.595; this.v = 0.70; this.bodyY = 1.25; this.legSy = LEG_STRETCH_Y;
    this.amp = this.v * this.D * this.T / 2;
    this.x0 = 6.65;
    this._lastT = -1; this._smokeT = 0;
  }

  static async load(scene, urlOrBuffer, quality = 'high') {
    const loader = new GLTFLoader();
    const gltf = (urlOrBuffer instanceof ArrayBuffer || ArrayBuffer.isView(urlOrBuffer))
      ? await loader.parseAsync(urlOrBuffer, '')
      : await loader.loadAsync(urlOrBuffer);
    const root = new THREE.Group(); root.name = 'castle_root';
    const bodySway = new THREE.Group(); bodySway.name = 'body_sway';
    bodySway.position.set(0, 7.2, 0);
    root.add(bodySway);
    scene.add(root);

    const cache = new Map();
    const convertMaterial = (srcMat) => {
      const name = (srcMat.name || '').replace(/\.\d+$/, '');
      let mat = cache.get(name);
      if (!mat) { mat = makeCastleMat(name, srcMat); mat.name = name; cache.set(name, mat); }
      return mat;
    };
    const cleanGeo = (geo) => {
      if (!geo) return;
      for (const a of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(a)) geo.deleteAttribute(a);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    };
    const convertMesh = (mesh) => {
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(convertMaterial);
      else mesh.material = convertMaterial(mesh.material);
      const nm = mesh.material && mesh.material.name ? mesh.material.name : '';
      mesh.userData.matName = nm;
      const isEm = !!EMISSIVE[nm];
      mesh.castShadow = !isEm; mesh.receiveShadow = !isEm;
      mesh.layers.set(0);
      cleanGeo(mesh.geometry);
    };

    // static body (61 material groups merged into one multi-material mesh)
    const staticNode = gltf.scene.getObjectByName('castle_static');
    gltf.scene.updateMatrixWorld(true);
    staticNode.traverse(o => { if (o.isMesh) convertMesh(o); });

    // ---- pull the tail fan and the small hanging lantern out of the merged static mesh so they can move ----
    // (triangles are partitioned from each material primitive; extracted vertices are re-centred on their pivot)
    const extractFromMesh = (srcMesh, predicate, pivot, name) => {
      const geo = srcMesh.geometry;
      const pos = geo.getAttribute('position'), nrm = geo.getAttribute('normal'), col = geo.getAttribute('color');
      const idx = geo.index ? geo.index.array : null;
      const nIdx = idx ? idx.length : pos.count;
      const kept = [], taken = [];
      for (let t = 0; t < nIdx; t += 3) {
        const a = idx ? idx[t] : t, b = idx ? idx[t + 1] : t + 1, d = idx ? idx[t + 2] : t + 2;
        const cx = (pos.getX(a) + pos.getX(b) + pos.getX(d)) / 3;
        const cy = (pos.getY(a) + pos.getY(b) + pos.getY(d)) / 3;
        const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(d)) / 3;
        if (predicate(cx, cy, cz)) taken.push(a, b, d); else kept.push(a, b, d);
      }
      if (!taken.length) return null;
      geo.setIndex(kept.length ? new THREE.BufferAttribute(new Uint32Array(kept), 1) : null);
      const remap = new Map(), order = [];
      for (const oi of taken) if (!remap.has(oi)) { remap.set(oi, order.length); order.push(oi); }
      const n = order.length;
      const p2 = new Float32Array(n * 3), n2 = new Float32Array(n * 3), c2 = col ? new Float32Array(n * 3) : null;
      for (let i = 0; i < n; i++) {
        const oi = order[i];
        p2[i * 3] = pos.getX(oi) - pivot.x; p2[i * 3 + 1] = pos.getY(oi) - pivot.y; p2[i * 3 + 2] = pos.getZ(oi) - pivot.z;
        n2[i * 3] = nrm.getX(oi); n2[i * 3 + 1] = nrm.getY(oi); n2[i * 3 + 2] = nrm.getZ(oi);
        if (c2) { c2[i * 3] = col.getX(oi); c2[i * 3 + 1] = col.getY(oi); c2[i * 3 + 2] = col.getZ(oi); }
      }
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', new THREE.BufferAttribute(p2, 3));
      g2.setAttribute('normal', new THREE.BufferAttribute(n2, 3));
      if (c2) g2.setAttribute('color', new THREE.BufferAttribute(c2, 3));
      g2.setIndex(new THREE.BufferAttribute(new Uint32Array(taken.length), 1));
      const ia = g2.index.array;
      for (let i = 0; i < taken.length; i++) ia[i] = remap.get(taken[i]);
      g2.computeBoundingSphere();
      const m2 = new THREE.Mesh(g2, srcMesh.material);
      m2.name = name; m2.userData.matName = srcMesh.userData.matName;
      m2.castShadow = srcMesh.castShadow; m2.receiveShadow = srcMesh.receiveShadow; m2.layers.set(0);
      return m2;
    };
    const byMat = new Map();
    staticNode.traverse(o => { if (o.isMesh) { const nm = o.userData.matName; if (nm) { if (!byMat.has(nm)) byMat.set(nm, []); byMat.get(nm).push(o); } } });
    // upper-left windmill (4 lattice sails + hub on the front of the left dome): slow rotation about its Z axle at (-6.56, 13.82)
    // (only the rotor layer in front of the support truss is taken; the truss beams & dome stay static)
    const WIND_PIVOT = new THREE.Vector3(-6.56, 13.82, 1.64);
    const windGroup = new THREE.Group(); windGroup.name = 'windmill_spin'; windGroup.position.copy(WIND_PIVOT); staticNode.add(windGroup);
    const inWindmill = (x, y, z) => {
      if (z < 1.50 || z > 1.82 || x > -5.62) return false;
      const dx = x - WIND_PIVOT.x, dy = y - WIND_PIVOT.y;
      return dx * dx + dy * dy < 1.32 * 1.32;
    };
    for (const nm of ['iron_dark', 'copper_dark', 'steel_grey']) {
      for (const src of (byMat.get(nm) || [])) {
        const m2 = extractFromMesh(src, inWindmill, WIND_PIVOT, 'windmill_' + nm);
        if (m2) windGroup.add(m2);
      }
    }
    // small hanging lantern + chain on the front-left crane (swings about its hook at (-6.55, 8.06, 4.25))
    const LAMP_PIVOT = new THREE.Vector3(-6.55, 8.06, 4.25);
    const lampGroup = new THREE.Group(); lampGroup.name = 'lantern_swing'; lampGroup.position.copy(LAMP_PIVOT); staticNode.add(lampGroup);
    const inLamp = (x, y, z) => x > -6.82 && x < -6.28 && y > 7.22 && y < 8.05 && z > 4.02 && z < 4.48;
    for (const nm of ['glass_lantern', 'iron_dark', 'brass_dark']) {
      for (const src of (byMat.get(nm) || [])) {
        const m2 = extractFromMesh(src, inLamp, LAMP_PIVOT, 'lantern_' + nm);
        if (m2) lampGroup.add(m2);
      }
    }
    staticNode.position.set(0, -7.2, 0);
    staticNode.quaternion.identity();
    bodySway.add(staticNode);

    // ---- legs: take ONE template leg from the GLB (all of its multi-material primitives) and instance it four times ----
    const tpl = {};
    for (const seg of ['thigh', 'shin', 'foot']) {
      const node = gltf.scene.getObjectByName(TPL_NAME + '_' + seg);
      if (!node) throw new Error('missing template leg node ' + TPL_NAME + '_' + seg);
      const meshes = [];
      node.traverse(o => { if (o.isMesh) meshes.push(o); });
      if (!meshes.length) throw new Error('template leg segment has no mesh: ' + seg);
      const parts = [];
      for (const m of meshes) {
        convertMesh(m);
        const geo = m.geometry.clone();
        for (const ak of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(ak)) geo.deleteAttribute(ak);
        parts.push({ geo, mat: m.material });
      }
      tpl[seg] = parts;
    }
    const H0 = new THREE.Vector3().fromArray(TPL_REST.H);
    const K0 = new THREE.Vector3().fromArray(TPL_REST.K).sub(H0);
    const A0 = new THREE.Vector3().fromArray(TPL_REST.A).sub(H0);
    const F0 = new THREE.Vector3().fromArray(TPL_REST.F).sub(H0);
    const dirHA = A0.clone().normalize();
    const pole = K0.clone().addScaledVector(dirHA, -K0.dot(dirHA)).normalize();

    const makeSegment = (parts) => {
      const grp = new THREE.Group();
      for (const part of parts) {
        const mesh = new THREE.Mesh(part.geo, part.mat);
        mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.layers.set(0);
        grp.add(mesh);
      }
      return grp;
    };
    const legs = [];
    for (const lay of LEG_LAYOUT) {
      const group = new THREE.Group();
      group.name = lay.name;
      group.position.set(lay.hip[0], lay.hip[1], lay.hip[2]);
      group.scale.set(lay.sx, LEG_STRETCH_Y, lay.sz);
      root.add(group);
      const thigh = makeSegment(tpl.thigh);
      const shin = makeSegment(tpl.shin);
      const foot = makeSegment(tpl.foot);
      group.add(thigh, shin, foot);
      thigh.position.set(0, 0, 0);
      shin.position.copy(K0);
      foot.position.copy(F0);
      legs.push({
        ...lay, group, thigh, shin, foot,
        K0, A0, F0,
        l1: K0.length(), l2: A0.distanceTo(K0),
        restHK: K0.clone().normalize(), restKA: A0.clone().sub(K0).normalize(),
        restAF: A0.clone().sub(F0), pole: pole.clone(),
        tmp: { q1: new THREE.Quaternion(), q3: new THREE.Quaternion(), K: new THREE.Vector3(), At: new THREE.Vector3(), dir: new THREE.Vector3(), perp: new THREE.Vector3(), ft: new THREE.Vector3(), knee: new THREE.Vector3() },
      });
    }

    const castle = new Castle(root, bodySway, staticNode, legs, null, scene);
    castle.materials = cache;
    castle.windmill = windGroup; castle.lamp = lampGroup;
    castle.setShotTime(0, 0);
    root.updateMatrixWorld(true);
    castle.smoke = new CastleSmoke(root, scene, quality);
    return castle;
  }

  // analytic two-bone IK for one leg. (tx, ty, tz) is the foot target in root space (unscaled, relative to root origin)
  _solveLeg(leg, tx, ty, tz, pitch) {
    const t3 = leg.tmp, hip = leg.hip;
    const ft = t3.ft.set((tx - hip[0]) * leg.sx, (ty - hip[1]) / this.legSy, (tz - hip[2]) * leg.sz);
    const qf = t3.q3.setFromAxisAngle(_AXIS_Z, pitch);
    const At = t3.At.copy(leg.restAF).applyQuaternion(qf).add(ft);
    const dvec = t3.dir.copy(At);
    let d = dvec.length();
    const l1 = leg.l1, l2 = leg.l2;
    const dmax = l1 + l2 - 0.006, dmin = Math.abs(l1 - l2) + 0.006;
    if (d > dmax) { d = dmax; At.copy(dvec).multiplyScalar(d / dvec.length()); } else if (d < dmin) { d = dmin; At.copy(dvec).multiplyScalar(d / dvec.length()); }
    const dir = dvec.copy(At).normalize();
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const poleH = leg.pole;
    const perp = t3.perp.copy(poleH).addScaledVector(dir, -poleH.dot(dir));
    if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1); else perp.normalize();
    const Kt = t3.K.copy(dir).multiplyScalar(a).addScaledVector(perp, h);
    leg.thigh.position.set(0, 0, 0);
    leg.thigh.quaternion.copy(t3.q1.setFromUnitVectors(leg.restHK, Kt.clone().normalize()));
    leg.shin.position.copy(Kt);
    const ankleDir = t3.knee.copy(At).sub(Kt).normalize();
    leg.shin.quaternion.copy(t3.q1.setFromUnitVectors(leg.restKA, ankleDir));
    leg.foot.position.copy(ft);
    leg.foot.quaternion.copy(qf);
  }

  setShotTime(t, elapsed = 0) {
    this._lastT = t;
    const T = this.T, D = this.D, v = this.v, amp = this.amp, bodyY = this.bodyY;
    const rx = this.x0 - v * t;
    const cyc = t / T;
    // heavy walker body: two gentle dips per stride (one per diagonal step), slow lateral weight shift once per stride
    const bob = 0.065 * Math.sin(TAU * 2 * cyc + 0.5) - 0.012;
    const rootY = bodyY + bob;
    this.root.position.set(rx, rootY, 0);
    this.root.rotation.set(0, 0, 0);
    this.bodySway.rotation.x = 0.014 * Math.sin(TAU * cyc + 0.4) + 0.004 * Math.sin(elapsed * 0.6);
    this.bodySway.rotation.z = 0.010 * Math.sin(TAU * cyc + 1.2) + 0.003 * Math.sin(elapsed * 0.8);
    this.bodySway.rotation.y = 0.009 * Math.sin(TAU * cyc + 2.2);
    this.bodySway.position.y = 7.2 + 0.016 * Math.sin(TAU * 2 * cyc + 0.2);

    for (const leg of this.legs) {
      const hip = leg.hip;
      const ph = (((cyc + leg.phase) % 1) + 1) % 1;
      let dx, lift, pitch;
      if (ph < D) {
        // stance: planted foot travels backwards in body space at exactly the walking speed
        const p = ph / D;
        dx = amp * (2 * p - 1);
        lift = 0; pitch = 0;
      } else {
        const p = (ph - D) / (1 - D);
        dx = amp * Math.cos(Math.PI * p);
        lift = 0.66 * Math.pow(Math.sin(Math.PI * p), 0.9);
        pitch = -0.12 * Math.sin(Math.PI * p);
      }
      this._solveLeg(leg, hip[0] + dx, FOOT_REST_Y + lift - rootY, hip[2], pitch);
    }
    this.root.updateMatrixWorld(true);
  }

  // walking pose on the second-stage cliffs (same gait as the meadow walk, arbitrary root x / cliff top)
  _applyWalkPose(cyc, rootX, groundTop, elapsed, ramp = 1, bobRamp = 1) {
    const D = this.D, amp = this.amp, bodyY = this.bodyY;
    const bob = 0.065 * Math.sin(TAU * 2 * cyc + 0.5) - 0.012;
    const rootY = groundTop + bodyY + bob * bobRamp;
    this.root.position.set(rootX, rootY, JUMP.STAGE_Z);
    this.root.rotation.set(0, 0, 0);
    this.bodySway.rotation.x = 0.014 * Math.sin(TAU * cyc + 0.4) + 0.004 * Math.sin(elapsed * 0.6);
    this.bodySway.rotation.z = 0.010 * Math.sin(TAU * cyc + 1.2) + 0.003 * Math.sin(elapsed * 0.8);
    this.bodySway.rotation.y = 0.009 * Math.sin(TAU * cyc + 2.2);
    this.bodySway.position.y = 7.2 + 0.016 * Math.sin(TAU * 2 * cyc + 0.2) * bobRamp;
    for (const leg of this.legs) {
      const hip = leg.hip;
      const ph = (((cyc + leg.phase) % 1) + 1) % 1;
      let dx, lift, pitch;
      if (ph < D) {
        const p = ph / D;
        dx = amp * (2 * p - 1); lift = 0; pitch = 0;
      } else {
        const p = (ph - D) / (1 - D);
        dx = amp * Math.cos(Math.PI * p);
        lift = 0.66 * Math.pow(Math.sin(Math.PI * p), 0.9) * ramp;
        pitch = -0.12 * Math.sin(Math.PI * p) * ramp;
      }
      this._solveLeg(leg, hip[0] + dx, groundTop + FOOT_REST_Y + lift - rootY, hip[2], pitch);
    }
    this.root.updateMatrixWorld(true);
  }

  // scene 2 pose: walk in on the right cliff → plant & crouch → leap LEFT over the gorge → land on the left cliff → walk on
  setJumpPose(lt, elapsed = 0) {
    const J = JUMP;
    const pose = jumpPose(lt);
    if (pose.mode === 'walk') {
      this._applyWalkPose(pose.cyc, pose.x, pose.groundTop, elapsed, pose.ramp, pose.bobRamp);
      this._lampBoost = pose.boost || 1;
      return;
    }
    this.root.position.set(pose.x, pose.y, J.STAGE_Z);
    this.root.rotation.set(0, 0, 0);
    this.bodySway.rotation.set(pose.leanX || 0, pose.yaw || 0, pose.leanZ || 0);
    this.bodySway.position.y = 7.2 + (pose.swayY || 0);
    const fyFull = FOOT_REST_Y - this.bodyY; // root-space foot height with legs fully extended (-1.2)
    for (const leg of this.legs) {
      const hip = leg.hip;
      let tx, ty, tz, pitch = 0;
      if (!pose.air) {
        // feet stay planted on the cliff top while crouching / absorbing the landing
        let lift = 0;
        if (pose.mode === 'settle' && leg.phase > 0.1) {
          // the pair that was mid-swing when the walk-in ended lowers gently onto the ground
          const u = pose.u;
          lift = 0.66 * (1 - smoothstep(0, 0.9, u));
          pitch = -0.12 * (1 - smoothstep(0, 0.85, u));
        }
        tx = hip[0];
        ty = (pose.groundTop + FOOT_REST_Y + lift) - pose.y;
        tz = hip[2];
      } else {
        const s = pose.s, front = leg.sz > 0;
        // front legs tuck first, rear legs trail slightly; all extend again to meet the ground
        const lag = (front ? 0.0 : 0.055) + (leg.sx > 0 ? 0.025 : 0.0);
        const tuck = smoothstep(0.015 + lag, 0.24 + lag, s) * (1 - smoothstep(0.58 + lag * 0.6, 0.92, s));
        const wave = Math.sin(Math.PI * s * 2.0 + (leg.sx > 0 ? 0.6 : -0.4)) * smoothstep(0.10, 0.30, s) * (1 - smoothstep(0.75, 0.95, s));
        const lift = (front ? 1.12 : 0.82) * tuck + 0.05 * wave;
        const back = (front ? -0.60 : -0.28) * tuck;
        tx = hip[0] + back;
        ty = fyFull + lift;
        tz = hip[2] + leg.sz * 0.26 * tuck;
        pitch = -(front ? 0.30 : 0.18) * tuck;
      }
      this._solveLeg(leg, tx, ty, tz, pitch);
    }
    this.root.updateMatrixWorld(true);
    this._lampBoost = pose.boost || 1;
  }

  update(t, elapsed, dt, shotTime, opts) {
    const kind = opts && opts.scene === 'jump' ? 'jump' : 'walk';
    const kindChanged = this._smokeKind !== kind;
    const jump = !!(opts && opts.resetSmoke) || kindChanged || (this._smokeT !== undefined && Math.abs(t - this._smokeT) > 0.5);
    this._smokeT = t; this._smokeKind = kind;
    this._lampBoost = 1;
    if (kind === 'jump') this.setJumpPose(opts.lt, elapsed);
    else this.setShotTime(t, elapsed);
    if (jump && this.smoke) this.smoke.warm();
    this.smoke.update(dt);
    SHARED_TOON.uTime.value = elapsed;
    // windmill on the upper-left dome: slow continuous rotation about its axle (≈10 s per turn)
    if (this.windmill) this.windmill.rotation.z = elapsed * 0.62;
    // hanging lantern at the front-left: gentle gravity pendulum sway (+ brief swing impulse on take-off / landing)
    if (this.lamp) {
      const boost = this._lampBoost || 1, w = 2.45;
      this.lamp.rotation.z = (Math.sin(w * elapsed) * 0.105 + Math.sin(w * 1.9 * elapsed + 1.1) * 0.032) * boost;
      this.lamp.rotation.x = (Math.sin(w * 0.83 * elapsed + 0.6) * 0.045 + Math.sin(w * 1.55 * elapsed + 2.0) * 0.015) * boost;
      this.lamp.rotation.y = Math.sin(w * 1.2 * elapsed + 0.3) * 0.03 * boost;
    }
    const flick = 0.95 + 0.04 * Math.sin(elapsed * 5.3) + 0.03 * Math.sin(elapsed * 8.7 + 1.2);
    for (const [name, mat] of this.materials) {
      const em = EMISSIVE[name];
      if (em) mat.color.set(em.color).multiplyScalar(em.intensity * flick);
    }
  }
}
const _AXIS_Z = new THREE.Vector3(0, 0, 1);
