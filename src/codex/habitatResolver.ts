/**
 * 图鉴「前往栖息地」可达性解析与异星生态启用规则单一真相源。
 *
 * 规则：
 *   - `supportsBioLunarFlora(body)` 同时驱动 `app.ts` 的异星低重力生态生成与图鉴导航，
 *     杜绝出现「图鉴引导前往 LunarGrove，但运行时显式关闭该卫星异星植物」的断层。
 *   - 任意种子（如 seed=42 或 seed=73）下：优先返回当前世界真实存在且符合生态规则的预设；
 *     否则在邻域星表中轻量检索最近的可着陆目标天体（不实例化地形，耗时 < 2 ms）。
 */

import type { BodyDefinition } from '../universe/bodies.ts';
import { bodyLabel } from '../universe/companions.ts';
import { nearby } from '../universe/galaxy.ts';
import { LY, betweenStars, starAt } from '../universe/sector.ts';
import type { World } from '../universe/world.ts';
import type { FullCodexEntry } from './atlasCodexCatalog.ts';

export const PURE_MOON_PRESET_BODY_ID = 'ue:sector:1:42:6,3,3:b:m1';

export type BioHabitatStyle = 'bio-lunar' | 'ice' | 'martian' | 'volcanic';

/** 单一真相源：某颗天体是否承载低重力异星植物群系（太阳系月球与月脊预设保持纯净月貌）。 */
export function supportsBioLunarFlora(body: BodyDefinition): boolean {
  return (
    body.surfaceStyle === 'lunar' &&
    !body.id.startsWith('sol:') &&
    body.id !== PURE_MOON_PRESET_BODY_ID
  );
}

const BIO_LUNAR_FLORA_IDS = new Set([
  'sun-sail',
  'sky-fern',
  'balloons',
  'sky-harp',
  'aeroseed',
  'arch-vine',
]);

const ICE_CODEX_IDS = new Set([
  'tongue',
  'serac',
  'crevasse',
  'iceberg',
  'ice-arc',
  'cathedral',
  'chandelier',
  'beacon',
  'spindle',
  'glass-bloom',
  'prismatic',
]);

const MARTIAN_CODEX_IDS = new Set([
  'barchan',
  'star-dune',
  'wave-stone',
  'terraces',
  'yardang',
  'bastion',
  'spike-pad',
  'crown-coral',
  'scale-dome',
  'wheel',
  'umbra',
]);

const VOLCANIC_CODEX_IDS = new Set([
  'magma',
  'lava-tube',
  'obsidian',
  'wine-spire',
  'copper',
  'bloodfruit',
  'iron-lotus',
  'vesper',
  'heliotrope',
]);

const LUNAR_GEO_IDS = new Set(['impact', 'crater-chain']);

export function habitatStyleForCodexEntry(entry: FullCodexEntry): BioHabitatStyle | null {
  if (BIO_LUNAR_FLORA_IDS.has(entry.id)) return 'bio-lunar';
  if (ICE_CODEX_IDS.has(entry.id)) return 'ice';
  if (MARTIAN_CODEX_IDS.has(entry.id)) return 'martian';
  if (VOLCANIC_CODEX_IDS.has(entry.id)) return 'volcanic';
  if (LUNAR_GEO_IDS.has(entry.id)) return 'volcanic';
  return null;
}

export type CodexHabitatAction =
  | { readonly kind: 'preset'; readonly presetId: string; readonly buttonLabel: string }
  | {
      readonly kind: 'navigate';
      readonly bodyId: string;
      readonly starLabel: string;
      readonly bodyLabel: string;
      readonly distanceLy: number;
      readonly buttonLabel: string;
    }
  | { readonly kind: 'hint-only'; readonly note: string };

function matchesStyle(body: BodyDefinition, style: BioHabitatStyle): boolean {
  if (!body.landable) return false;
  switch (style) {
    case 'bio-lunar':
      return supportsBioLunarFlora(body);
    case 'ice':
      return body.surfaceStyle === 'ice';
    case 'martian':
      return body.surfaceStyle === 'martian';
    case 'volcanic':
      return body.surfaceStyle === 'volcanic';
  }
}

export function resolveCodexHabitat(entry: FullCodexEntry, world: World): CodexHabitatAction {
  const bioStyle = habitatStyleForCodexEntry(entry);
  const presetId = entry.recommendedPreset;
  const preset = presetId !== undefined ? world.presets.find((p) => p.id === presetId) : undefined;

  // 若是低重力异星植物，禁止把玩家导去显式禁用该生态的纯净月脊预设
  if (preset && bioStyle === 'bio-lunar') {
    const body = world.neighborhood?.resolve(preset.bodyId) ?? world.system.bodies.find((b) => b.id === preset.bodyId);
    if (body && supportsBioLunarFlora(body)) {
      return { kind: 'preset', presetId: preset.id, buttonLabel: '快速取景（跳转） ↗' };
    }
  } else if (preset) {
    return { kind: 'preset', presetId: preset.id, buttonLabel: '快速取景（跳转） ↗' };
  }

  // 在统一宇宙 / 星区模式下轻量搜索当前种子最近的可着陆目标天体
  const region = world.neighborhood;
  if (region && bioStyle !== null) {
    const origin = region.current;
    const candidates: Array<{ body: BodyDefinition; starLabel: string; distanceLy: number }> = [];
    const seenStars = new Set<string>();
    const inspectStar = (star: ReturnType<typeof starAt>) => {
      if (seenStars.has(star.id)) return;
      seenStars.add(star.id);
      const bodies = region.bodiesForStar(star.id);
      const dLy = Math.hypot(...betweenStars(origin, star)) / LY;
      for (const b of bodies) {
        if (matchesStyle(b, bioStyle)) {
          candidates.push({
            body: b,
            starLabel: region.starDisplayName(star),
            distanceLy: dLy,
          });
        }
      }
    };

    // 先检查当前系和固定邻域，再在附近 6 格内检索（支持任意种子如 seed=73）
    inspectStar(origin);
    if (!origin.id.startsWith('ue:star:2:')) {
      nearby(origin.cell, 6, region.seed, (cell) => {
        inspectStar(starAt(cell, region.seed));
      });
    } else {
      for (const sky of region.sky) inspectStar(sky.star);
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.distanceLy - b.distanceLy || a.body.id.localeCompare(b.body.id));
      const best = candidates[0]!;
      const label = `${best.starLabel} · ${bodyLabel(best.body)}`;
      const distText = best.distanceLy < 0.01 ? '本星系' : `${best.distanceLy.toFixed(1)} ly`;
      return {
        kind: 'navigate',
        bodyId: best.body.id,
        starLabel: best.starLabel,
        bodyLabel: label,
        distanceLy: best.distanceLy,
        buttonLabel: `设为航向 · ${distText} ↗`,
      };
    }
  }

  return {
    kind: 'hint-only',
    note: `当前世界未直接定位到固定坐标 · ${entry.habitat}`,
  };
}
