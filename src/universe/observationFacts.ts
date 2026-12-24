/**
 * 可验证的天文观测事实与个人奇观记录（纯计算模块，绝不虚构数据）。
 *
 * 用于拍照存手账（O）与探索者手账（.）保存时，依据实时相机、天体与母星几何
 * 生成 100% 可复核的观测摘要与个人里程碑标签（如「首次地表观星环」「最远手账足迹」「最大母星视角」）。
 */

import { cross, dot, length, normalize, sub, type Vec3 } from '../core/vec3.ts';

export type RevisitFlightMode = 'fly' | 'walk' | 'swim';

export interface RevisitModeInput {
  readonly savedMode: RevisitFlightMode | null;
  readonly landable: boolean;
  readonly eyeHeight: number;
  readonly agl: number;
  readonly groundHeight: number;
  readonly eyeAltitude: number;
  readonly seaLevel?: number;
}

/**
 * 依据保存的运动模式与就绪后的真实局部地形/海平面，安全决定回访后的运动状态。
 * 兼容没有保存 flightMode 的旧手账/图鉴记录（savedMode = null）。
 */
export function resolveRevisitFlightMode(input: RevisitModeInput): RevisitFlightMode {
  if (!input.landable) return 'fly';
  const deepWater =
    input.seaLevel !== undefined && input.seaLevel - input.groundHeight >= input.eyeHeight - 0.32;
  const nearSurface = input.agl >= -1.0 && input.agl <= input.eyeHeight + 0.9;

  if (input.savedMode === 'swim') {
    if (deepWater) return 'swim';
    return nearSurface ? 'walk' : 'fly';
  }
  if (input.savedMode === 'walk') {
    if (deepWater && input.seaLevel !== undefined && input.eyeAltitude <= input.seaLevel + 0.35) {
      return 'swim';
    }
    return 'walk';
  }
  if (input.savedMode === 'fly') {
    return 'fly';
  }
  // Legacy record without savedMode: safely infer from local altitude and sea level
  if (deepWater && input.seaLevel !== undefined && input.eyeAltitude <= input.seaLevel + 0.35) {
    return 'swim';
  }
  if (nearSurface) return 'walk';
  return 'fly';
}

export interface BookmarkObservation {
  readonly seed?: number;
  readonly distanceFromHomeLy?: number;
  readonly parentBodyId?: string;
  readonly parentName?: string;
  readonly parentAngularDeg?: number;
  readonly parentElevationDeg?: number;
  readonly ringedParent?: boolean;
  readonly hasHorizon?: boolean;
  readonly subjectId?: string;
  readonly subjectLabel?: string;
  readonly wonders?: readonly string[];
}

export interface SceneObservationInput {
  readonly seed?: number;
  readonly distanceFromHomeLy?: number;
  readonly bodyLandable: boolean;
  readonly bodyRadius: number;
  readonly altitudeAboveGround: number;
  readonly localUp: Vec3;
  readonly cameraPos: Vec3;
  readonly cameraForward: Vec3;
  readonly cameraUp?: Vec3;
  readonly fovDeg: number;
  readonly zoom?: number;
  readonly aspect: number;
  readonly parentBodyId?: string;
  readonly parentName?: string;
  readonly parentRadius?: number;
  readonly parentPosFixed?: Vec3;
  readonly parentHasRings?: boolean;
  readonly subjectId?: string;
  readonly subjectLabel?: string;
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * 依据当前实时几何计算可验证的观测元数据。
 */
export function evaluateSceneObservation(input: SceneObservationInput): BookmarkObservation {
  // 与 Three.js PerspectiveCamera.updateProjectionMatrix() 完全一致的有效视场半正切
  const effZoom = input.zoom !== undefined && Number.isFinite(input.zoom) ? clamp(input.zoom, 1, 100) : 1;
  const tanHalfV = Math.tan(clamp(input.fovDeg, 10, 120) * 0.5 * DEG_TO_RAD) / effZoom;
  const aspect = Math.max(0.4, Math.min(4, input.aspect || 16 / 9));
  const tanHalfH = tanHalfV * aspect;

  const upN = normalize(input.localUp);
  const camFwd = normalize(input.cameraForward);

  // 构建精确正交相机基（right, camUp, camFwd）
  let rawUp: Vec3 = input.cameraUp ? normalize(input.cameraUp) : upN;
  let rightVec = cross(camFwd, rawUp);
  if (length(rightVec) < 1e-5) {
    rawUp = Math.abs(camFwd[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    rightVec = cross(camFwd, rawUp);
  }
  const camRight = normalize(rightVec);
  const camUp = normalize(cross(camRight, camFwd));

  const distanceFromHomeLy =
    input.distanceFromHomeLy !== undefined && Number.isFinite(input.distanceFromHomeLy)
      ? input.distanceFromHomeLy >= 0.01
        ? round2(input.distanceFromHomeLy)
        : 0
      : undefined;

  // 地平线判定：使用有效 FOV（含望远镜 zoom）采样实际视锥 3×3 边界射线与球面地平线俯角求交
  let hasHorizon = false;
  if (input.bodyLandable && input.bodyRadius > 0 && input.altitudeAboveGround < 50_000) {
    const agl = Math.max(0, input.altitudeAboveGround);
    const dipRad = -Math.acos(clamp(input.bodyRadius / (input.bodyRadius + agl), 0, 1));
    let minElev = Infinity;
    let maxElev = -Infinity;
    for (const sx of [-1, 0, 1]) {
      for (const sy of [-1, 0, 1]) {
        const rx = camFwd[0] + sx * tanHalfH * camRight[0] + sy * tanHalfV * camUp[0];
        const ry = camFwd[1] + sx * tanHalfH * camRight[1] + sy * tanHalfV * camUp[1];
        const rz = camFwd[2] + sx * tanHalfH * camRight[2] + sy * tanHalfV * camUp[2];
        const rayN = normalize([rx, ry, rz]);
        const elev = Math.asin(clamp(dot(rayN, upN), -1, 1));
        if (elev < minElev) minElev = elev;
        if (elev > maxElev) maxElev = elev;
      }
    }
    hasHorizon = minElev <= dipRad && maxElev >= dipRad;
  }

  let parentInFrame = false;
  let parentAngularDeg: number | undefined;
  let parentElevationDeg: number | undefined;
  let ringedParent = false;

  if (
    input.parentPosFixed &&
    input.parentRadius !== undefined &&
    input.parentRadius > 0
  ) {
    const toParentVec = sub(input.parentPosFixed, input.cameraPos);
    const dist = length(toParentVec);
    if (dist > input.parentRadius * 1.01) {
      const toParent = normalize(toParentVec);
      const angRadiusRad = Math.asin(clamp(input.parentRadius / dist, 0, 0.99));
      const angDiamDeg = round1(2 * angRadiusRad * RAD_TO_DEG);
      const elevDeg = round1(Math.asin(clamp(dot(upN, toParent), -1, 1)) * RAD_TO_DEG);

      // 精确 3D 视锥四平面距离检查（区分水平与垂直视场，覆盖 1×/4×/10× 望远镜）
      const cx = dot(toParent, camRight);
      const cy = dot(toParent, camUp);
      const cz = dot(toParent, camFwd);
      const invH = 1 / Math.hypot(1, tanHalfH);
      const invV = 1 / Math.hypot(1, tanHalfV);
      const dLeft = (cx + cz * tanHalfH) * invH;
      const dRight = (-cx + cz * tanHalfH) * invH;
      const dBottom = (cy + cz * tanHalfV) * invV;
      const dTop = (-cy + cz * tanHalfV) * invV;
      const tol = Math.sin(angRadiusRad * 0.85);
      const inFrustum = cz > 0 && dLeft >= -tol && dRight >= -tol && dBottom >= -tol && dTop >= -tol;
      const aboveHorizon = !input.bodyLandable || input.altitudeAboveGround >= 5_000 || elevDeg > -3;

      if (inFrustum && aboveHorizon) {
        parentInFrame = true;
        parentAngularDeg = angDiamDeg;
        parentElevationDeg = elevDeg;
        if (
          input.bodyLandable &&
          input.altitudeAboveGround < 5_000 &&
          input.parentHasRings === true
        ) {
          ringedParent = true;
        }
      }
    }
  }

  const out: {
    seed?: number;
    distanceFromHomeLy?: number;
    parentBodyId?: string;
    parentName?: string;
    parentAngularDeg?: number;
    parentElevationDeg?: number;
    ringedParent?: boolean;
    hasHorizon?: boolean;
    subjectId?: string;
    subjectLabel?: string;
  } = {};

  if (input.seed !== undefined && Number.isFinite(input.seed)) out.seed = Math.round(input.seed);
  if (distanceFromHomeLy !== undefined) out.distanceFromHomeLy = distanceFromHomeLy;
  // 只有母星真实落在当前画面视锥且未沉入地平线下方时，才记录母星观测字段与授予相关奇观
  if (parentInFrame) {
    if (input.parentBodyId) out.parentBodyId = input.parentBodyId;
    if (input.parentName) out.parentName = input.parentName;
    if (parentAngularDeg !== undefined) out.parentAngularDeg = parentAngularDeg;
    if (parentElevationDeg !== undefined) out.parentElevationDeg = parentElevationDeg;
    if (ringedParent) out.ringedParent = true;
  }
  if (input.bodyLandable && input.altitudeAboveGround < 50_000) out.hasHorizon = hasHorizon;
  if (input.subjectId) out.subjectId = input.subjectId;
  if (input.subjectLabel) out.subjectLabel = input.subjectLabel;
  return out;
}

export interface EnrichedObservationResult {
  readonly observation: BookmarkObservation;
  readonly wonders: readonly string[];
  readonly defaultTitle?: string;
  readonly defaultNote: string;
}

/**
 * 与已有手账比对，生成真实可达的个人奇观标签、自动标题与事实性观测备注。
 */
export function enrichObservationWithWonders(
  obs: BookmarkObservation,
  existing: readonly { readonly observation?: BookmarkObservation }[],
  bodyName: string,
  bodyStyle?: string,
): EnrichedObservationResult {
  const wonders: string[] = [];

  if (obs.ringedParent && !existing.some((b) => b.observation?.ringedParent === true)) {
    wonders.push('首次地表观星环');
  }

  const distLy = obs.distanceFromHomeLy ?? 0;
  if (distLy >= 1) {
    let maxPrevDist = 0;
    for (const b of existing) {
      const d = b.observation?.distanceFromHomeLy;
      if (typeof d === 'number' && Number.isFinite(d) && d > maxPrevDist) maxPrevDist = d;
    }
    if (distLy >= maxPrevDist + 0.05) {
      wonders.push('最远手账足迹');
    }
  }

  const angDeg = obs.parentAngularDeg ?? 0;
  if (angDeg >= 4) {
    let maxPrevAng = 0;
    for (const b of existing) {
      const a = b.observation?.parentAngularDeg;
      if (typeof a === 'number' && Number.isFinite(a) && a > maxPrevAng) maxPrevAng = a;
    }
    if (angDeg >= maxPrevAng + 0.2) {
      wonders.push('最大母星视角');
    }
  }

  const observation: BookmarkObservation =
    wonders.length > 0 ? { ...obs, wonders } : { ...obs };

  let defaultTitle: string | undefined;
  if (obs.ringedParent) {
    if (obs.subjectLabel) defaultTitle = `${obs.subjectLabel}与星环 · ${bodyName}`;
    else if (bodyStyle === 'ice') defaultTitle = `冰面观星环 · ${bodyName}`;
    else defaultTitle = `地表观星环 · ${bodyName}`;
  }

  const parts: string[] = [];
  if (distLy >= 0.5) {
    parts.push(`距出生地 ${distLy < 100 ? round1(distLy) : Math.round(distLy)} 光年`);
  }
  if (obs.ringedParent && obs.parentAngularDeg !== undefined) {
    const elev = obs.parentElevationDeg !== undefined ? `，仰角 ${round1(obs.parentElevationDeg)}°` : '';
    parts.push(`仰望带环母星（视直径 ${round1(obs.parentAngularDeg)}°${elev}）`);
    if (obs.hasHorizon) parts.push('含地平线');
  } else if (obs.parentAngularDeg !== undefined && obs.parentAngularDeg >= 2) {
    const elev = obs.parentElevationDeg !== undefined ? ` · 仰角 ${round1(obs.parentElevationDeg)}°` : '';
    parts.push(`母星视直径 ${round1(obs.parentAngularDeg)}°${elev}`);
  }
  if (obs.subjectLabel) {
    parts.push(`前景：${obs.subjectLabel}`);
  }

  return {
    observation,
    wonders,
    ...(defaultTitle !== undefined ? { defaultTitle } : {}),
    defaultNote: parts.join(' · '),
  };
}
