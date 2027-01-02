// Cinematographer-grounded Look A vs. Look B presets for Relic showcases.
// Each look specifies exact lens physics (focal length, f-stop, spherical vs.
// anamorphic squeeze), film print stock LUT, and optical/grain thresholds.

import { composePreset } from './lens.js'

export const CINEMATOGRAPHERS = Object.freeze({
  deakins: {
    name: 'Roger Deakins',
    credits: 'Blade Runner 2049, 1917, Skyfall',
    signature: 'Naturalistic single-source sculpting, spherical precision, restrained bloom, zero gratuitous flare.',
  },
  fraser: {
    name: 'Greig Fraser',
    credits: 'Dune, The Batman, Rogue One',
    signature: 'Anamorphic warmth, atmospheric desert/neon diffusion, rich amber-to-teal print separation.',
  },
  hoytema: {
    name: 'Hoyte van Hoytema',
    credits: 'Interstellar, Dunkirk, Oppenheimer',
    signature: 'Large-format 65mm clarity, crisp high-altitude contrast, subtle cyan optical streaks.',
  },
  lubezki: {
    name: 'Emmanuel Lubezki',
    credits: 'The Revenant, Tree of Life, Children of Men',
    signature: 'Wide-angle immersion (18-28mm), natural backlight halos, organic emerald/sky fidelity.',
  },
  doyle: {
    name: 'Christopher Doyle',
    credits: 'Fallen Angels, In the Mood for Love, 2046',
    signature: 'Expressive tungsten night neon, deep red halation, saturated nocturnal poetry, kinetic grain.',
  },
  khondji: {
    name: 'Darius Khondji',
    credits: 'Se7en, Uncut Gems, Evita',
    signature: 'Chiaroscuro silver-retention density, moody shadow weight, sculpted specular highlights.',
  },
})

function defineLook(meta, config) {
  return Object.freeze({
    ...meta,
    preset: composePreset(config),
  })
}

export const CINEMA_PRESETS = Object.freeze({
  'slop-city': {
    title: 'Slop City',
    lookA: defineLook(
      {
        id: 'slop-city-a',
        cinematographer: 'Darius Khondji',
        reference: 'Se7en / Uncut Gems',
        label: 'Khondji · 40mm Ana 2× · Bleach Bypass',
      },
      {
        lens: { focalLengthMm: 40, fStop: 2.0, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'bleach_bypass',
        bloom: { intensity: 0.24, threshold: 0.88, knee: 0.40, radius: 1.05 },
        flare: { streaks: 0.26, ghosts: 0.12, starburst: 0.10, tint: [0.76, 0.84, 0.96] },
        halation: { intensity: 0.16, threshold: 0.82, tint: [1.0, 0.30, 0.10] },
        ca: { strength: 0.0022 },
        vignette: { strength: 0.36, softness: 0.68 },
        tonemap: { mode: 'agx', exposure: 0.08, lutIntensity: 1.0 },
        grain: { intensity: 0.046, size: 1.45, chroma: 0.22 },
        sharpen: { intensity: 0.22 },
      },
    ),
    lookB: defineLook(
      {
        id: 'slop-city-b',
        cinematographer: 'Christopher Doyle',
        reference: 'Fallen Angels',
        label: 'Doyle · 24mm Sph f/1.4 · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 24, fStop: 1.4, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.42, threshold: 0.78, knee: 0.50, radius: 1.25 },
        flare: { streaks: 0.10, ghosts: 0.20, starburst: 0.14, tint: [0.58, 0.90, 1.0] },
        halation: { intensity: 0.38, threshold: 0.74, tint: [1.0, 0.20, 0.06] },
        ca: { strength: 0.0032 },
        vignette: { strength: 0.30, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.12, lutIntensity: 1.0 },
        grain: { intensity: 0.052, size: 1.55, chroma: 0.48 },
        sharpen: { intensity: 0.12 },
      },
    ),
  },

  maverick: {
    title: 'Maverick',
    lookA: defineLook(
      {
        id: 'maverick-a',
        cinematographer: 'Greig Fraser',
        reference: 'Dune / Rogue One',
        label: 'Fraser · 50mm Ana 2× · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 50, fStop: 2.0, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'kodak2383',
        bloom: { intensity: 0.30, threshold: 0.90, knee: 0.45, radius: 1.1 },
        flare: { streaks: 0.30, ghosts: 0.16, starburst: 0.12, tint: [1.0, 0.82, 0.58] },
        halation: { intensity: 0.22, threshold: 0.84, tint: [1.0, 0.28, 0.06] },
        ca: { strength: 0.0018 },
        vignette: { strength: 0.28, softness: 0.74 },
        tonemap: { mode: 'agx', exposure: 0.04, lutIntensity: 1.0 },
        grain: { intensity: 0.032, size: 1.3, chroma: 0.28 },
        sharpen: { intensity: 0.20 },
      },
    ),
    lookB: defineLook(
      {
        id: 'maverick-b',
        cinematographer: 'Hoyte van Hoytema',
        reference: 'Dunkirk IMAX 65mm',
        label: 'Hoytema · 65mm Sph f/2.8 · Ektachrome',
      },
      {
        lens: { focalLengthMm: 65, fStop: 2.8, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'ektachrome',
        bloom: { intensity: 0.20, threshold: 0.96, knee: 0.38, radius: 0.9 },
        flare: { streaks: 0.06, ghosts: 0.10, starburst: 0.08, tint: [0.76, 0.88, 1.0] },
        halation: { intensity: 0.10, threshold: 0.90, tint: [1.0, 0.26, 0.08] },
        ca: { strength: 0.0010 },
        vignette: { strength: 0.22, softness: 0.80 },
        tonemap: { mode: 'agx', exposure: 0.02, lutIntensity: 1.0 },
        grain: { intensity: 0.022, size: 1.15, chroma: 0.24 },
        sharpen: { intensity: 0.26 },
      },
    ),
  },

  'forest-trail': {
    title: 'Forest Trail',
    lookA: defineLook(
      {
        id: 'forest-trail-a',
        cinematographer: 'Roger Deakins',
        reference: '1917 / Skyfall',
        label: 'Deakins · 35mm Sph f/2.0 · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 35, fStop: 2.0, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'kodak2383',
        bloom: { intensity: 0.24, threshold: 0.92, knee: 0.45, radius: 1.0 },
        flare: { streaks: 0.0, ghosts: 0.06, starburst: 0.04, tint: [1.0, 0.90, 0.72] },
        halation: { intensity: 0.14, threshold: 0.86, tint: [1.0, 0.26, 0.06] },
        ca: { strength: 0.0012 },
        vignette: { strength: 0.30, softness: 0.74 },
        tonemap: { mode: 'agx', exposure: 0.05, lutIntensity: 1.0 },
        grain: { intensity: 0.030, size: 1.3, chroma: 0.25 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'forest-trail-b',
        cinematographer: 'Emmanuel Lubezki',
        reference: 'The Revenant',
        label: 'Lubezki · 18mm Sph f/1.8 · Fuji 3513',
      },
      {
        lens: { focalLengthMm: 18, fStop: 1.8, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'fuji3513',
        bloom: { intensity: 0.32, threshold: 0.86, knee: 0.48, radius: 1.15 },
        flare: { streaks: 0.0, ghosts: 0.14, starburst: 0.10, tint: [0.80, 0.96, 0.90] },
        halation: { intensity: 0.18, threshold: 0.84, tint: [1.0, 0.28, 0.08] },
        ca: { strength: 0.0024 },
        vignette: { strength: 0.34, softness: 0.68 },
        tonemap: { mode: 'agx', exposure: 0.08, lutIntensity: 1.0 },
        grain: { intensity: 0.036, size: 1.4, chroma: 0.32 },
        sharpen: { intensity: 0.16 },
      },
    ),
  },

  'dune-collapse': {
    title: 'Dune Collapse',
    lookA: defineLook(
      {
        id: 'dune-collapse-a',
        cinematographer: 'Greig Fraser',
        reference: 'Dune',
        label: 'Fraser · 45mm Ana 1.8× · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 45, fStop: 2.2, anamorphicSqueeze: 1.8, format: 'anamorphic' },
        stock: 'kodak2383',
        bloom: { intensity: 0.34, threshold: 0.88, knee: 0.48, radius: 1.2 },
        flare: { streaks: 0.22, ghosts: 0.14, starburst: 0.10, tint: [1.0, 0.80, 0.50] },
        halation: { intensity: 0.24, threshold: 0.82, tint: [1.0, 0.30, 0.06] },
        ca: { strength: 0.0018 },
        vignette: { strength: 0.32, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.02, lutIntensity: 1.0 },
        grain: { intensity: 0.036, size: 1.35, chroma: 0.26 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'dune-collapse-b',
        cinematographer: 'Hoyte van Hoytema',
        reference: 'Oppenheimer / Interstellar',
        label: 'Hoytema · 50mm Sph f/2.8 · Bleach Bypass',
      },
      {
        lens: { focalLengthMm: 50, fStop: 2.8, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'bleach_bypass',
        bloom: { intensity: 0.20, threshold: 0.94, knee: 0.38, radius: 0.95 },
        flare: { streaks: 0.04, ghosts: 0.08, starburst: 0.08, tint: [0.92, 0.92, 0.95] },
        halation: { intensity: 0.12, threshold: 0.88, tint: [1.0, 0.32, 0.10] },
        ca: { strength: 0.0012 },
        vignette: { strength: 0.34, softness: 0.70 },
        tonemap: { mode: 'agx', exposure: 0.06, lutIntensity: 1.0 },
        grain: { intensity: 0.044, size: 1.4, chroma: 0.16 },
        sharpen: { intensity: 0.26 },
      },
    ),
  },

  'breaking-surf': {
    title: 'Breaking Surf',
    lookA: defineLook(
      {
        id: 'breaking-surf-a',
        cinematographer: 'Emmanuel Lubezki',
        reference: 'The Tree of Life',
        label: 'Lubezki · 21mm Sph f/2.0 · Ektachrome',
      },
      {
        lens: { focalLengthMm: 21, fStop: 2.0, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'ektachrome',
        bloom: { intensity: 0.32, threshold: 0.88, knee: 0.45, radius: 1.1 },
        flare: { streaks: 0.0, ghosts: 0.18, starburst: 0.14, tint: [0.72, 0.94, 1.0] },
        halation: { intensity: 0.16, threshold: 0.86, tint: [1.0, 0.28, 0.08] },
        ca: { strength: 0.0022 },
        vignette: { strength: 0.26, softness: 0.76 },
        tonemap: { mode: 'agx', exposure: 0.04, lutIntensity: 1.0 },
        grain: { intensity: 0.028, size: 1.25, chroma: 0.30 },
        sharpen: { intensity: 0.20 },
      },
    ),
    lookB: defineLook(
      {
        id: 'breaking-surf-b',
        cinematographer: 'Roger Deakins',
        reference: 'Blade Runner 2049',
        label: 'Deakins · 32mm Sph f/2.0 · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 32, fStop: 2.0, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'kodak2383',
        bloom: { intensity: 0.26, threshold: 0.90, knee: 0.42, radius: 1.0 },
        flare: { streaks: 0.0, ghosts: 0.08, starburst: 0.06, tint: [1.0, 0.84, 0.62] },
        halation: { intensity: 0.22, threshold: 0.84, tint: [1.0, 0.24, 0.06] },
        ca: { strength: 0.0014 },
        vignette: { strength: 0.32, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.02, lutIntensity: 1.0 },
        grain: { intensity: 0.032, size: 1.35, chroma: 0.26 },
        sharpen: { intensity: 0.22 },
      },
    ),
  },

  'wet-dog': {
    title: 'Wet Dog Shake',
    lookA: defineLook(
      {
        id: 'wet-dog-a',
        cinematographer: 'Emmanuel Lubezki',
        reference: 'Children of Men',
        label: 'Lubezki · 28mm Sph f/1.8 · Fuji 3513',
      },
      {
        lens: { focalLengthMm: 28, fStop: 1.8, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'fuji3513',
        bloom: { intensity: 0.34, threshold: 0.84, knee: 0.48, radius: 1.15 },
        flare: { streaks: 0.0, ghosts: 0.14, starburst: 0.10, tint: [0.88, 0.96, 0.92] },
        halation: { intensity: 0.20, threshold: 0.82, tint: [1.0, 0.26, 0.06] },
        ca: { strength: 0.0020 },
        vignette: { strength: 0.28, softness: 0.74 },
        tonemap: { mode: 'agx', exposure: 0.06, lutIntensity: 1.0 },
        grain: { intensity: 0.034, size: 1.35, chroma: 0.32 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'wet-dog-b',
        cinematographer: 'Roger Deakins',
        reference: 'No Country for Old Men',
        label: 'Deakins · 40mm Sph f/2.2 · AgX Neutral',
      },
      {
        lens: { focalLengthMm: 40, fStop: 2.2, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'agx',
        bloom: { intensity: 0.22, threshold: 0.94, knee: 0.40, radius: 0.95 },
        flare: { streaks: 0.0, ghosts: 0.05, starburst: 0.04, tint: [0.95, 0.95, 1.0] },
        halation: { intensity: 0.10, threshold: 0.88, tint: [1.0, 0.26, 0.08] },
        ca: { strength: 0.0010 },
        vignette: { strength: 0.26, softness: 0.78 },
        tonemap: { mode: 'agx', exposure: 0.04, lutIntensity: 1.0 },
        grain: { intensity: 0.024, size: 1.2, chroma: 0.20 },
        sharpen: { intensity: 0.24 },
      },
    ),
  },

  'kerr-aurora': {
    title: 'Kerr Aurora',
    lookA: defineLook(
      {
        id: 'kerr-aurora-a',
        cinematographer: 'Hoyte van Hoytema',
        reference: 'Interstellar',
        label: 'Hoytema · 50mm Ana 2× · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 50, fStop: 2.0, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.42, threshold: 0.76, knee: 0.50, radius: 1.25 },
        flare: { streaks: 0.36, ghosts: 0.22, starburst: 0.16, tint: [0.62, 0.82, 1.0] },
        halation: { intensity: 0.28, threshold: 0.74, tint: [1.0, 0.24, 0.08] },
        ca: { strength: 0.0022 },
        vignette: { strength: 0.28, softness: 0.76 },
        tonemap: { mode: 'agx', exposure: 0.10, lutIntensity: 1.0 },
        grain: { intensity: 0.036, size: 1.35, chroma: 0.34 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'kerr-aurora-b',
        cinematographer: 'Greig Fraser',
        reference: 'Rogue One',
        label: 'Fraser · 65mm Ana 1.5× · Ektachrome',
      },
      {
        lens: { focalLengthMm: 65, fStop: 1.8, anamorphicSqueeze: 1.5, format: 'anamorphic' },
        stock: 'ektachrome',
        bloom: { intensity: 0.36, threshold: 0.80, knee: 0.46, radius: 1.1 },
        flare: { streaks: 0.24, ghosts: 0.18, starburst: 0.14, tint: [0.58, 1.0, 0.82] },
        halation: { intensity: 0.22, threshold: 0.78, tint: [1.0, 0.22, 0.10] },
        ca: { strength: 0.0018 },
        vignette: { strength: 0.24, softness: 0.78 },
        tonemap: { mode: 'agx', exposure: 0.08, lutIntensity: 1.0 },
        grain: { intensity: 0.026, size: 1.2, chroma: 0.28 },
        sharpen: { intensity: 0.22 },
      },
    ),
  },

  'low-orbit': {
    title: 'Low Orbit',
    lookA: defineLook(
      {
        id: 'low-orbit-a',
        cinematographer: 'Christopher Doyle',
        reference: '2046',
        label: 'Doyle · 32mm Ana 2× · Ektachrome',
      },
      {
        lens: { focalLengthMm: 32, fStop: 1.4, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'ektachrome',
        bloom: { intensity: 0.40, threshold: 0.78, knee: 0.48, radius: 1.2 },
        flare: { streaks: 0.34, ghosts: 0.22, starburst: 0.16, tint: [0.68, 0.88, 1.0] },
        halation: { intensity: 0.28, threshold: 0.76, tint: [1.0, 0.22, 0.12] },
        ca: { strength: 0.0028 },
        vignette: { strength: 0.26, softness: 0.74 },
        tonemap: { mode: 'agx', exposure: 0.08, lutIntensity: 1.0 },
        grain: { intensity: 0.034, size: 1.35, chroma: 0.38 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'low-orbit-b',
        cinematographer: 'Hoyte van Hoytema',
        reference: 'Ad Astra',
        label: 'Hoytema · 40mm Sph f/2.4 · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 40, fStop: 2.4, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.26, threshold: 0.86, knee: 0.42, radius: 1.0 },
        flare: { streaks: 0.10, ghosts: 0.12, starburst: 0.08, tint: [0.74, 0.86, 1.0] },
        halation: { intensity: 0.16, threshold: 0.82, tint: [1.0, 0.26, 0.08] },
        ca: { strength: 0.0014 },
        vignette: { strength: 0.30, softness: 0.76 },
        tonemap: { mode: 'agx', exposure: 0.06, lutIntensity: 1.0 },
        grain: { intensity: 0.028, size: 1.25, chroma: 0.26 },
        sharpen: { intensity: 0.22 },
      },
    ),
  },

  'rainforest-ravine': {
    title: 'Rainforest Ravine',
    lookA: defineLook(
      {
        id: 'rainforest-ravine-a',
        cinematographer: 'Emmanuel Lubezki',
        reference: 'The Revenant',
        label: 'Lubezki · 24mm Sph f/2.0 · Fuji 3513',
      },
      {
        lens: { focalLengthMm: 24, fStop: 2.0, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'fuji3513',
        bloom: { intensity: 0.34, threshold: 0.84, knee: 0.48, radius: 1.15 },
        flare: { streaks: 0.0, ghosts: 0.14, starburst: 0.10, tint: [0.76, 0.96, 0.86] },
        halation: { intensity: 0.16, threshold: 0.84, tint: [1.0, 0.26, 0.08] },
        ca: { strength: 0.0020 },
        vignette: { strength: 0.28, softness: 0.74 },
        tonemap: { mode: 'agx', exposure: 0.06, lutIntensity: 1.0 },
        grain: { intensity: 0.032, size: 1.35, chroma: 0.30 },
        sharpen: { intensity: 0.16 },
      },
    ),
    lookB: defineLook(
      {
        id: 'rainforest-ravine-b',
        cinematographer: 'Roger Deakins',
        reference: 'Sicario',
        label: 'Deakins · 35mm Sph f/2.2 · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 35, fStop: 2.2, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'kodak2383',
        bloom: { intensity: 0.24, threshold: 0.90, knee: 0.42, radius: 1.0 },
        flare: { streaks: 0.0, ghosts: 0.06, starburst: 0.05, tint: [1.0, 0.88, 0.68] },
        halation: { intensity: 0.18, threshold: 0.84, tint: [1.0, 0.24, 0.06] },
        ca: { strength: 0.0012 },
        vignette: { strength: 0.32, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.04, lutIntensity: 1.0 },
        grain: { intensity: 0.030, size: 1.3, chroma: 0.24 },
        sharpen: { intensity: 0.22 },
      },
    ),
  },

  'velvet-silk': {
    title: 'Velvet and Silk',
    lookA: defineLook(
      {
        id: 'velvet-silk-a',
        cinematographer: 'Darius Khondji',
        reference: 'Evita / Delicatessen',
        label: 'Khondji · 50mm Sph f/1.4 · Kodak 2383',
      },
      {
        lens: { focalLengthMm: 50, fStop: 1.4, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'kodak2383',
        bloom: { intensity: 0.28, threshold: 0.86, knee: 0.45, radius: 1.1 },
        flare: { streaks: 0.0, ghosts: 0.08, starburst: 0.06, tint: [1.0, 0.80, 0.66] },
        halation: { intensity: 0.26, threshold: 0.80, tint: [1.0, 0.20, 0.06] },
        ca: { strength: 0.0016 },
        vignette: { strength: 0.38, softness: 0.68 },
        tonemap: { mode: 'agx', exposure: 0.08, lutIntensity: 1.0 },
        grain: { intensity: 0.038, size: 1.4, chroma: 0.28 },
        sharpen: { intensity: 0.18 },
      },
    ),
    lookB: defineLook(
      {
        id: 'velvet-silk-b',
        cinematographer: 'Christopher Doyle',
        reference: 'In the Mood for Love',
        label: 'Doyle · 40mm Sph f/1.4 · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 40, fStop: 1.4, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.36, threshold: 0.80, knee: 0.50, radius: 1.2 },
        flare: { streaks: 0.06, ghosts: 0.14, starburst: 0.10, tint: [1.0, 0.68, 0.54] },
        halation: { intensity: 0.36, threshold: 0.74, tint: [1.0, 0.18, 0.05] },
        ca: { strength: 0.0022 },
        vignette: { strength: 0.34, softness: 0.70 },
        tonemap: { mode: 'agx', exposure: 0.10, lutIntensity: 1.0 },
        grain: { intensity: 0.048, size: 1.5, chroma: 0.44 },
        sharpen: { intensity: 0.14 },
      },
    ),
  },

  asphalt: {
    title: 'Wet Asphalt',
    lookA: defineLook(
      {
        id: 'asphalt-a',
        cinematographer: 'Darius Khondji',
        reference: 'Se7en',
        label: 'Khondji · 35mm Ana 2× · Bleach Bypass',
      },
      {
        lens: { focalLengthMm: 35, fStop: 2.0, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'bleach_bypass',
        bloom: { intensity: 0.28, threshold: 0.84, knee: 0.42, radius: 1.05 },
        flare: { streaks: 0.28, ghosts: 0.14, starburst: 0.12, tint: [0.80, 0.86, 0.96] },
        halation: { intensity: 0.20, threshold: 0.80, tint: [1.0, 0.26, 0.08] },
        ca: { strength: 0.0020 },
        vignette: { strength: 0.36, softness: 0.68 },
        tonemap: { mode: 'agx', exposure: 0.10, lutIntensity: 1.0 },
        grain: { intensity: 0.044, size: 1.45, chroma: 0.20 },
        sharpen: { intensity: 0.22 },
      },
    ),
    lookB: defineLook(
      {
        id: 'asphalt-b',
        cinematographer: 'Roger Deakins',
        reference: 'Blade Runner 2049',
        label: 'Deakins · 32mm Sph f/1.8 · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 32, fStop: 1.8, anamorphicSqueeze: 1.0, format: 'spherical' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.34, threshold: 0.80, knee: 0.46, radius: 1.15 },
        flare: { streaks: 0.06, ghosts: 0.10, starburst: 0.08, tint: [1.0, 0.78, 0.56] },
        halation: { intensity: 0.34, threshold: 0.74, tint: [1.0, 0.20, 0.05] },
        ca: { strength: 0.0016 },
        vignette: { strength: 0.32, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.12, lutIntensity: 1.0 },
        grain: { intensity: 0.036, size: 1.35, chroma: 0.32 },
        sharpen: { intensity: 0.18 },
      },
    ),
  },

  'wormhole-tokyo': {
    title: 'Wormhole Tokyo',
    lookA: defineLook(
      {
        id: 'wormhole-tokyo-a',
        cinematographer: 'Christopher Doyle',
        reference: 'Fallen Angels',
        label: 'Doyle · 24mm Ana 2× · Vision3 500T',
      },
      {
        lens: { focalLengthMm: 24, fStop: 1.4, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'vision3_500t',
        bloom: { intensity: 0.40, threshold: 0.76, knee: 0.48, radius: 1.2 },
        flare: { streaks: 0.34, ghosts: 0.20, starburst: 0.14, tint: [0.60, 0.88, 1.0] },
        halation: { intensity: 0.38, threshold: 0.72, tint: [1.0, 0.18, 0.05] },
        ca: { strength: 0.0028 },
        vignette: { strength: 0.30, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.10, lutIntensity: 1.0 },
        grain: { intensity: 0.048, size: 1.5, chroma: 0.44 },
        sharpen: { intensity: 0.14 },
      },
    ),
    lookB: defineLook(
      {
        id: 'wormhole-tokyo-b',
        cinematographer: 'Darius Khondji',
        reference: 'Uncut Gems',
        label: 'Khondji · 50mm Ana 2× · Ektachrome',
      },
      {
        lens: { focalLengthMm: 50, fStop: 2.0, anamorphicSqueeze: 2.0, format: 'anamorphic' },
        stock: 'ektachrome',
        bloom: { intensity: 0.30, threshold: 0.84, knee: 0.42, radius: 1.0 },
        flare: { streaks: 0.26, ghosts: 0.16, starburst: 0.12, tint: [0.84, 0.72, 1.0] },
        halation: { intensity: 0.22, threshold: 0.80, tint: [1.0, 0.24, 0.08] },
        ca: { strength: 0.0022 },
        vignette: { strength: 0.32, softness: 0.72 },
        tonemap: { mode: 'agx', exposure: 0.06, lutIntensity: 1.0 },
        grain: { intensity: 0.034, size: 1.35, chroma: 0.32 },
        sharpen: { intensity: 0.24 },
      },
    ),
  },
})

export const FLAGSHIP_SHOWCASES = Object.freeze(Object.keys(CINEMA_PRESETS))

export function getCinemaPresets(showcaseId) {
  const entry = CINEMA_PRESETS[showcaseId]
  if (!entry) {
    throw new Error(`No cinema presets defined for "${showcaseId}". Available: ${FLAGSHIP_SHOWCASES.join(', ')}`)
  }
  return entry
}
