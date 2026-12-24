/**
 * 附近观景目的地搜索器（纯元数据、有界、可取消，零地形/GPU 实例化）。
 *
 * 支持三种可解释的条件模式：
 *   - `ringed-horizon`（「冰面看环」）：带星环气态巨行星的可着陆卫星，推算当前时刻视直径、光照与直飞进场仰角；
 *   - `double-moon`（「多卫星」）：同一巨行星拥有 >= 2 颗卫星的系统，优先推荐可着陆冰卫星；
 *   - `alien-worlds`（「异星地貌」）：附近可着陆冰封/火山/荒漠异星世界，优先兼顾地貌多样性。
 *
 * 注意：绝不硬编码任何星区坐标或特定种子，在任意 seed（如 42 / 73）下行为一致。
 */

import { distance, dot, length, normalize, sub, type Vec3 } from '../core/vec3.ts';
import type { BodyDefinition } from './bodies.ts';
import { bodyLabel } from './companions.ts';
import { galacticPosition, nearby } from './galaxy.ts';
import { starAt, type StarAddress, type StellarNeighborhood } from './sector.ts';
import type { SystemModel } from './system.ts';
import { resolveRingSpecForBody } from '../render/planetaryRings.ts';

export type ScenicFilterMode = 'ringed-horizon' | 'double-moon' | 'alien-worlds';

export type ScenicVisibility = 'recommended' | 'high-elev' | 'low-elev' | 'other-side' | 'local';

export interface ScenicCandidate {
  readonly star: StarAddress;
  readonly starLabel: string;
  readonly bodyId: string;
  readonly bodyName: string;
  readonly bodyShortName: string;
  readonly bodyStyle: string;
  readonly distanceLy: number;
  readonly parentName?: string;
  readonly parentAngularDeg?: number;
  readonly approachElevDeg?: number;
  readonly parentIllumFrac?: number;
  readonly moonCount?: number;
  readonly visibility: ScenicVisibility;
  readonly visibilityLabel: string;
  readonly summary: string;
  readonly score: number;
}

export interface ScenicSearchOptions {
  readonly mode: ScenicFilterMode;
  readonly observerGalacticPos: Vec3;
  readonly originCell: Vec3;
  readonly simTime: number;
  readonly radiusCells?: number;
  readonly maxStars?: number;
  readonly maxResults?: number;
  readonly budgetMs?: number;
  readonly signal?: AbortSignal;
}

export interface ScenicSearchResult {
  readonly mode: ScenicFilterMode;
  readonly candidates: readonly ScenicCandidate[];
  readonly scannedStars: number;
  readonly elapsedMs: number;
  readonly truncated: boolean;
  readonly aborted: boolean;
}

const DEFAULT_RADIUS_CELLS = 8;
const DEFAULT_MAX_STARS = 320;
const DEFAULT_MAX_RESULTS = 8;
const DEFAULT_BUDGET_MS = 80;

const RAD_TO_DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function shortBodyName(sys: SystemModel, body: BodyDefinition): string {
  const hostName = sys.star.name;
  if (body.name.startsWith(hostName + ' ')) {
    return body.name.slice(hostName.length).trim();
  }
  return body.name;
}

function parentGeometry(
  sys: SystemModel,
  moon: BodyDefinition,
  parent: BodyDefinition,
  observerGalacticPos: Vec3,
  starPosGalactic: Vec3,
  distanceLy: number,
  simTime: number,
): {
  parentAngularDeg: number;
  approachElevDeg: number | undefined;
  parentIllumFrac: number;
} {
  const moonPos = sys.bodyPositionAt(moon.id, simTime);
  const parentPos = sys.bodyPositionAt(parent.id, simTime);
  const starPos = sys.bodyPositionAt(sys.star.id, simTime);

  const toParentVec = sub(parentPos, moonPos);
  const orbitDist = Math.max(parent.radius * 1.05, length(toParentVec));
  const parentAngularDeg = 2 * Math.asin(Math.min(0.99, parent.radius / orbitDist)) * RAD_TO_DEG;

  const toParent = normalize(toParentVec);
  let approachElevDeg: number | undefined;
  if (distanceLy >= 0.05) {
    const approachNormal = normalize(sub(observerGalacticPos, starPosGalactic));
    approachElevDeg = Math.asin(clamp(dot(approachNormal, toParent), -1, 1)) * RAD_TO_DEG;
  }

  const parentToSun = normalize(sub(starPos, parentPos));
  const parentToMoon = normalize(sub(moonPos, parentPos));
  const parentIllumFrac = 0.5 * (1 + clamp(dot(parentToSun, parentToMoon), -1, 1));

  return { parentAngularDeg, approachElevDeg, parentIllumFrac };
}

function classifyRingVisibility(
  parentAngularDeg: number,
  approachElevDeg: number | undefined,
): { visibility: ScenicVisibility; visibilityLabel: string } {
  if (approachElevDeg === undefined) {
    return { visibility: 'local', visibilityLabel: '当前星系 · 视落点而定' };
  }
  if (approachElevDeg >= 6 && approachElevDeg <= 28 && parentAngularDeg >= 7) {
    return { visibility: 'recommended', visibilityLabel: '低悬推荐 · 可能可见' };
  }
  if (approachElevDeg > 28) {
    return { visibility: 'high-elev', visibilityLabel: '仰角偏高 · 可能可见' };
  }
  if (approachElevDeg >= 0) {
    return { visibility: 'low-elev', visibilityLabel: '贴近地平 · 可能遮挡' };
  }
  return { visibility: 'other-side', visibilityLabel: '背侧进场 · 需绕飞或调时' };
}

export function searchScenicDestinations(
  region: StellarNeighborhood,
  options: ScenicSearchOptions,
): ScenicSearchResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const radiusCells = Math.max(1, Math.min(12, Math.floor(options.radiusCells ?? DEFAULT_RADIUS_CELLS)));
  const maxStars = Math.max(1, Math.min(600, Math.floor(options.maxStars ?? DEFAULT_MAX_STARS)));
  const maxResults = Math.max(1, Math.min(24, Math.floor(options.maxResults ?? DEFAULT_MAX_RESULTS)));
  const budgetMs = Math.max(10, options.budgetMs ?? DEFAULT_BUDGET_MS);

  if (options.signal?.aborted) {
    return {
      mode: options.mode,
      candidates: [],
      scannedStars: 0,
      elapsedMs: now() - t0,
      truncated: false,
      aborted: true,
    };
  }

  const nearbyStars: { star: StarAddress; pos: Vec3; distanceLy: number }[] = [];
  const seenStars = new Set<string>();
  nearby(options.originCell, radiusCells, region.seed, (cell) => {
    const resolved = starAddressFromCell(cell, region.seed);
    if (!resolved || seenStars.has(resolved.id)) return;
    seenStars.add(resolved.id);
    const pos = galacticPosition(resolved);
    const distanceLy = distance(options.observerGalacticPos, pos);
    nearbyStars.push({ star: resolved, pos, distanceLy });
  });

  nearbyStars.sort((a, b) => a.distanceLy - b.distanceLy || a.star.id.localeCompare(b.star.id));

  let truncated = nearbyStars.length > maxStars;
  const limit = Math.min(nearbyStars.length, maxStars);
  const byKey = new Map<string, ScenicCandidate>();
  let scannedStars = 0;
  let aborted = false;

  for (let i = 0; i < limit; i++) {
    if (options.signal?.aborted) {
      aborted = true;
      break;
    }
    if (i > 0 && now() - t0 > budgetMs) {
      truncated = true;
      break;
    }
    const item = nearbyStars[i]!;
    const sys = region.systemForStar(item.star.id);
    if (!sys) continue;
    scannedStars++;

    const starLabel = region.starDisplayName(item.star);

    if (options.mode === 'ringed-horizon') {
      const ringedParents = sys.bodies.filter(
        (b) => b.kind === 'gasgiant' && resolveRingSpecForBody(b) !== null,
      );
      for (const parent of ringedParents) {
        const moons = sys.bodies.filter((m) => m.landable && m.parentId === parent.id);
        for (const moon of moons) {
          const geom = parentGeometry(
            sys,
            moon,
            parent,
            options.observerGalacticPos,
            item.pos,
            item.distanceLy,
            options.simTime,
          );
          const { visibility, visibilityLabel } = classifyRingVisibility(
            geom.parentAngularDeg,
            geom.approachElevDeg,
          );
          const score =
            (moon.surfaceStyle === 'ice' ? 28 : 10) +
            (visibility === 'recommended'
              ? 42
              : visibility === 'high-elev'
                ? 16
                : visibility === 'low-elev'
                  ? 10
                  : visibility === 'local'
                    ? 14
                    : -18) +
            Math.min(geom.parentAngularDeg, 18) * 1.8 +
            (geom.parentIllumFrac >= 0.25 ? 8 : 0) -
            item.distanceLy * 0.55;
          const elevText =
            geom.approachElevDeg !== undefined
              ? ` · 预估仰角 ${Math.round(geom.approachElevDeg)}°`
              : '';
          const candidate: ScenicCandidate = {
            star: item.star,
            starLabel,
            bodyId: moon.id,
            bodyName: moon.name,
            bodyShortName: shortBodyName(sys, moon),
            bodyStyle: moon.surfaceStyle ?? 'lunar',
            distanceLy: item.distanceLy,
            parentName: parent.name,
            parentAngularDeg: geom.parentAngularDeg,
            ...(geom.approachElevDeg !== undefined ? { approachElevDeg: geom.approachElevDeg } : {}),
            parentIllumFrac: geom.parentIllumFrac,
            visibility,
            visibilityLabel,
            summary: `${bodyLabel(moon)} · 母星 ${geom.parentAngularDeg.toFixed(1)}°${elevText}`,
            score,
          };
          const key = `${item.star.id}|${moon.id}`;
          const prev = byKey.get(key);
          if (!prev || candidate.score > prev.score) byKey.set(key, candidate);
        }
      }
    } else if (options.mode === 'double-moon') {
      const hosts = sys.bodies.filter((b) => b.kind !== 'star');
      for (const host of hosts) {
        const allMoons = sys.bodies.filter((m) => m.parentId === host.id);
        if (allMoons.length < 2) continue;
        const landableMoons = allMoons.filter((m) => m.landable);
        if (landableMoons.length === 0) continue;
        // Pick the best landable moon orbiting this host (prefer ice, ringed parent, largest angular diameter)
        let bestCand: ScenicCandidate | null = null;
        const hasRings = host.kind === 'gasgiant' && resolveRingSpecForBody(host) !== null;
        for (const moon of landableMoons) {
          const geom = parentGeometry(
            sys,
            moon,
            host,
            options.observerGalacticPos,
            item.pos,
            item.distanceLy,
            options.simTime,
          );
          const score =
            allMoons.length * 14 +
            (moon.surfaceStyle === 'ice' ? 16 : 6) +
            (hasRings ? 18 : 0) +
            Math.min(geom.parentAngularDeg, 16) * 1.2 -
            item.distanceLy * 0.7;
          const cand: ScenicCandidate = {
            star: item.star,
            starLabel,
            bodyId: moon.id,
            bodyName: moon.name,
            bodyShortName: shortBodyName(sys, moon),
            bodyStyle: moon.surfaceStyle ?? 'lunar',
            distanceLy: item.distanceLy,
            parentName: host.name,
            parentAngularDeg: geom.parentAngularDeg,
            ...(geom.approachElevDeg !== undefined ? { approachElevDeg: geom.approachElevDeg } : {}),
            parentIllumFrac: geom.parentIllumFrac,
            moonCount: allMoons.length,
            visibility: 'recommended',
            visibilityLabel: `${allMoons.length} 颗卫星 · 可能同框`,
            summary: `${bodyLabel(moon)} · ${hasRings ? '带环' : ''}母星 ${geom.parentAngularDeg.toFixed(1)}°`,
            score,
          };
          if (!bestCand || cand.score > bestCand.score) bestCand = cand;
        }
        if (bestCand) {
          byKey.set(`${item.star.id}|${bestCand.bodyId}`, bestCand);
        }
      }
    } else {
      // alien-worlds
      for (const body of sys.bodies) {
        if (!body.landable) continue;
        const style = body.surfaceStyle;
        if (style !== 'ice' && style !== 'volcanic' && style !== 'martian') continue;
        const isMoon = !!body.parentId;
        const score = 30 + (isMoon ? 4 : 8) - item.distanceLy * 1.2;
        const cand: ScenicCandidate = {
          star: item.star,
          starLabel,
          bodyId: body.id,
          bodyName: body.name,
          bodyShortName: shortBodyName(sys, body),
          bodyStyle: style,
          distanceLy: item.distanceLy,
          visibility: 'recommended',
          visibilityLabel: bodyLabel(body),
          summary: `${bodyLabel(body)} · 可着陆地表探索`,
          score,
        };
        byKey.set(`${item.star.id}|${body.id}`, cand);
      }
    }
  }

  let ranked = [...byKey.values()].sort(
    (a, b) =>
      b.score - a.score ||
      a.distanceLy - b.distanceLy ||
      a.bodyId.localeCompare(b.bodyId),
  );

  // For alien-worlds, gently surface diverse surface styles near the top
  if (options.mode === 'alien-worlds' && ranked.length > 3) {
    const picked: ScenicCandidate[] = [];
    const seenStyles = new Set<string>();
    const rest: ScenicCandidate[] = [];
    for (const c of ranked) {
      if (!seenStyles.has(c.bodyStyle)) {
        seenStyles.add(c.bodyStyle);
        picked.push(c);
      } else {
        rest.push(c);
      }
    }
    ranked = [...picked, ...rest];
  }

  return {
    mode: options.mode,
    candidates: ranked.slice(0, maxResults),
    scannedStars,
    elapsedMs: now() - t0,
    truncated,
    aborted,
  };
}

function starAddressFromCell(cell: Vec3, seed: number): StarAddress | null {
  try {
    return starAt(cell, seed);
  } catch {
    return null;
  }
}
