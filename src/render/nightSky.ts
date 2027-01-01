import type { Quat } from '../core/quat.ts';
import { quatRotate } from '../core/quat.ts';
import { cross, dot, length, normalize, sub, type Vec3 } from '../core/vec3.ts';
import type { BodyDefinition } from '../universe/bodies.ts';
import { reflectedPhase } from './apparent.ts';

export interface NightMoonLight {
  readonly direction: Vec3;
  readonly intensity: number;
  readonly hasMoon: boolean;
}

/**
 * Single source of truth for the cold cyan-blue night visual palette
 * (pre-tonemap linear HDR values calibrated for PostProcessPipeline so
 * display sRGB lands on the unified ~205°–215° cyan-blue family).
 */
export const NIGHT_PALETTE = {
  zenith: [0.0014, 0.0072, 0.0210] as const,
  midSky: [0.0032, 0.0165, 0.0455] as const,
  horizon: [0.0130, 0.0520, 0.1350] as const,
  moonHaloNear: [0.024, 0.195, 0.375] as const,
  moonHaloFar: [0.0055, 0.058, 0.135] as const,
  cloudShadow: [0.0115, 0.0465, 0.1220] as const,
  cloudMid: [0.0225, 0.0780, 0.1840] as const,
  cloudLit: [0.0410, 0.1240, 0.2700] as const,
  cloudRim: [0.0820, 0.2150, 0.4300] as const,
  cloudMoonProx: [0.032, 0.145, 0.275] as const,
  moonlightDirTint: [0.72, 0.94, 1.12] as const,
} as const;

export interface ResolveNightMoonInput {
  readonly bodies: readonly BodyDefinition[];
  readonly activeBody: BodyDefinition;
  readonly activeOrigin: Vec3;
  readonly activeInvRot: Quat;
  readonly cameraPos: Vec3;
  readonly upDir: Vec3;
  readonly sunPos: Vec3;
  readonly bodyPositionAt: (bodyId: string) => Vec3;
}

export interface SurfaceGalacticGlowInput {
  readonly altitude: number;
  readonly sunElevationDeg: number;
  readonly contrast: number;
  readonly isTemperate: boolean;
  readonly isLunar: boolean;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

export function resolveNightMoonLight(input: ResolveNightMoonInput): NightMoonLight {
  const up = normalize(input.upDir);
  let bestIntensity = 0;
  let bestDir: Vec3 | undefined;

  for (const b of input.bodies) {
    if (b.parentId !== input.activeBody.id) {
      continue;
    }

    const moonPos = input.bodyPositionAt(b.id);
    const relFixed = sub(
      quatRotate(input.activeInvRot, sub(moonPos, input.activeOrigin)),
      input.cameraPos,
    );
    const dist = length(relFixed);

    if (!Number.isFinite(dist) || dist <= b.radius) {
      continue;
    }

    const moonDir = normalize(relFixed);
    const elevCos = dot(moonDir, up);

    if (elevCos <= -0.05) {
      continue;
    }

    const sunFromMoon = normalize(sub(input.sunPos, moonPos));
    const toActive = normalize(sub(input.activeOrigin, moonPos));
    const phase = reflectedPhase(dot(sunFromMoon, toActive));
    const angDeg = (2 * Math.asin(Math.min(0.99, b.radius / dist)) * 180) / Math.PI;
    const sizeWeight = 0.50 + 0.50 * smoothstep(0.4, 3.5, angDeg);
    const horizonFade = smoothstep(-0.05, 0.22, elevCos);
    const intensity = clamp(phase * sizeWeight * horizonFade, 0, 1);

    if (intensity > bestIntensity) {
      bestIntensity = intensity;
      bestDir = moonDir;
    }
  }

  if (bestIntensity > 0.001 && bestDir !== undefined) {
    return {
      direction: bestDir,
      intensity: bestIntensity,
      hasMoon: true,
    };
  }

  const ref: Vec3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const tangent = normalize(cross(up, ref));
  const direction = normalize([
    up[0] * 0.72 + tangent[0] * 0.69,
    up[1] * 0.72 + tangent[1] * 0.69,
    up[2] * 0.72 + tangent[2] * 0.69,
  ]);

  return {
    direction,
    intensity: 0.42,
    hasMoon: false,
  };
}

export function computeNightWeight(altitude: number, sunElevationDeg: number): number {
  return clamp(
    (1 - smoothstep(-10, -1, sunElevationDeg)) * (1 - smoothstep(4_500, 16_000, altitude)),
    0,
    1,
  );
}

export function computeNightFogMask(altitude: number, sunElevationDeg: number): number {
  return computeNightWeight(altitude, sunElevationDeg);
}

export function computeNightExposureScale(
  altitude: number,
  sunElevationDeg: number,
  isTemperate: boolean,
): number {
  if (!isTemperate) return 1;
  return 1 + 0.18 * computeNightWeight(altitude, sunElevationDeg);
}

export function computeNightMoonLightGain(
  altitude: number,
  sunElevationDeg: number,
  moonIntensity: number,
  isTemperate: boolean,
): number {
  if (!isTemperate) return 0;
  // Wait until sun visibility reaches zero (~-2.5°) before fading in directional moonlight.
  const nightRamp = 1 - smoothstep(-12, -3, sunElevationDeg);
  const altFade = 1 - smoothstep(4_500, 16_000, altitude);
  return nightRamp * altFade * 0.36 * (0.60 + 0.40 * clamp(moonIntensity, 0, 1));
}

export function computeSurfaceGalacticGlow(input: SurfaceGalacticGlowInput): number {
  if (input.isTemperate) {
    return clamp(
      (1 - smoothstep(-10, -1, input.sunElevationDeg)) *
        (1 - smoothstep(15_000, 90_000, input.altitude)) *
        clamp(input.contrast, 0, 1),
      0,
      1,
    );
  }

  if (input.isLunar) {
    return clamp(
      0.42 * (1 - smoothstep(10_000, 40_000, input.altitude)),
      0,
      1,
    );
  }

  return 0;
}
