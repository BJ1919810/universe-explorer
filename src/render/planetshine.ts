/**
 * Real-time parent-driven planetshine (e.g. Earthshine / Saturnshine) model
 * for airless moons. Pure math module with no GPU side effects.
 */

import type { Vec3 } from '../core/vec3.ts';
import { dot, length, normalize, scale } from '../core/vec3.ts';
import { deriveSeed, type BodyDefinition } from '../universe/bodies.ts';
import { reflectedPhase } from './apparent.ts';

export interface PlanetshineState {
  readonly direction: Vec3;
  readonly color: readonly [number, number, number];
  readonly strength: number; // 0..1
  readonly sunDirection: Vec3;
}

export const ZERO_PLANETSHINE: PlanetshineState = {
  direction: [0, 1, 0],
  color: [0.42, 0.72, 1.0],
  strength: 0,
  sunDirection: [1, 0, 0],
};

const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x;

const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

export function parentAlbedoTint(parent: BodyDefinition): readonly [number, number, number] {
  if (parent.kind === 'gasgiant') {
    if (parent.id.startsWith('ue:sector:') && deriveSeed(parent.id, 'belts') % 3 === 0) {
      return [0.45, 0.82, 0.98];
    }
    return [0.95, 0.82, 0.58];
  }
  if (parent.surfaceStyle === 'ice') {
    return [0.58, 0.86, 1.0];
  }
  if (parent.surfaceStyle === 'martian') {
    return [0.90, 0.56, 0.36];
  }
  if (!parent.surfaceStyle || parent.surfaceStyle === 'temperate') {
    return [0.42, 0.72, 1.0];
  }
  return [0.68, 0.76, 0.88];
}

export function computePlanetshine(input: {
  parent: BodyDefinition;
  parentRelFixed: Vec3;
  sunDirFromParentFixed: Vec3;
  sunDirLocalFixed: Vec3;
  upDir: Vec3;
  altitudeAboveGround: number;
}): PlanetshineState {
  const {
    parent,
    parentRelFixed,
    sunDirFromParentFixed,
    sunDirLocalFixed,
    upDir,
    altitudeAboveGround,
  } = input;

  const sunDirection = normalize(sunDirLocalFixed);
  const dist = length(parentRelFixed);
  if (!Number.isFinite(dist) || dist <= parent.radius) {
    return {
      ...ZERO_PLANETSHINE,
      sunDirection,
    };
  }

  const parentDir = normalize(parentRelFixed);
  const up = normalize(upDir);
  const aboveHorizon = smoothstep(-0.22, 0.22, dot(parentDir, up));
  const angDiamDeg =
    (2 * Math.asin(Math.max(0, Math.min(0.99, parent.radius / dist))) * 180) / Math.PI;
  const sizeBoost = clamp(0.48 + 0.52 * smoothstep(1.5, 12.0, angDiamDeg), 0.48, 1.0);
  const phaseCos = dot(normalize(sunDirFromParentFixed), scale(parentDir, -1));
  const phaseFactor = 0.45 + 0.55 * Math.sqrt(Math.max(0, reflectedPhase(phaseCos)));
  const altFade = 1 - smoothstep(3000, 38000, altitudeAboveGround);
  const strength = clamp(aboveHorizon * sizeBoost * phaseFactor * altFade, 0, 1);

  return {
    direction: parentDir,
    color: parentAlbedoTint(parent),
    strength,
    sunDirection,
  };
}
