/**
 * 万物有灵图鉴总目录（76 款自包含高模全覆盖）。
 *
 * 单一真相源：直接由 WILD-01（海洋 7 + 空中 5 = 12）、WILD-02（奇观地貌 15 + 异星植物 24 = 39）、
 * WILD-03（夏野花卉 25）汇总去重，确保与 167 个自包含 GLB 资产 100% 对应，零额外资源加载。
 */

import { FAUNA_ASSETS } from '../render/ecology/wilds/faunaCatalog.ts';
import { GEO_FLORA_ASSETS } from '../render/ecology/wilds/geoFloraCatalog.ts';
import { SUMMER_ASSETS } from '../render/ecology/wilds/summerCatalog.ts';

export type CodexCategory = 'ocean' | 'flight' | 'geo' | 'flora' | 'summer';

export interface CodexEntry {
  readonly id: string;
  readonly label: string;
  readonly category: CodexCategory;
  readonly habitat: string;
  readonly summary: string;
  readonly hint: string;
  readonly accent: string;
  readonly scanRadius: number;
  readonly recommendedPreset?: string;
}

export const CODEX_CATEGORY_LABELS: Readonly<Record<CodexCategory, string>> = {
  ocean: '海洋生灵',
  flight: '空中生灵',
  geo: '奇观地貌',
  flora: '异星植物',
  summer: '夏野花卉',
};

interface MetaOverride {
  readonly habitat: string;
  readonly summary: string;
  readonly hint: string;
  readonly accent: string;
  readonly recommendedPreset?: string;
}

const VOLCANIC_IDS = new Set([
  'magma', 'lava-tube', 'obsidian', 'wine-spire', 'copper', 'bloodfruit', 'iron-lotus', 'vesper', 'heliotrope',
]);
const ICE_IDS = new Set([
  'tongue', 'serac', 'crevasse', 'iceberg', 'ice-arc', 'cathedral', 'chandelier', 'beacon', 'spindle', 'glass-bloom', 'prismatic',
]);
const MARTIAN_IDS = new Set([
  'barchan', 'star-dune', 'wave-stone', 'terraces', 'yardang', 'bastion', 'spike-pad', 'crown-coral', 'scale-dome', 'wheel', 'umbra',
]);
const LUNAR_IDS = new Set([
  'impact', 'crater-chain', 'sun-sail', 'sky-fern', 'balloons', 'sky-harp', 'aeroseed', 'arch-vine',
]);
const WETLAND_IDS = new Set(['lotus', 'water-lily', 'cattail', 'reed', 'iris']);

const SPECIFIC_META: Readonly<Record<string, MetaOverride>> = {
  whale: {
    habitat: '温带远洋深海',
    summary: '体长逾十米的深海巨兽，尾鳍缓慢起伏穿行于透蓝海流之中。',
    hint: '前往 0001 远洋深水（DeepSea）按住 C 下潜巡游即可相遇。',
    accent: '#38a3d1',
    recommendedPreset: 'DeepSea',
  },
  manta: {
    habitat: '温带蔚蓝深海',
    summary: '背缀星点斑纹的宽翼魔鬼鱼，于海洋中层舒展双翼静谧滑翔。',
    hint: '在 0001 远洋深水（DeepSea）潜入水下 3 m 以上观察中层海域。',
    accent: '#49b8e6',
    recommendedPreset: 'DeepSea',
  },
  'moon-jelly': {
    habitat: '温带深海浮游带',
    summary: '半透明伞盖随水流呼吸脉动，在幽蓝海水中折射出柔和荧光。',
    hint: '潜入 0001 远洋深海（DeepSea）即可在身周发现成群漂浮的月光水母。',
    accent: '#8a8cff',
    recommendedPreset: 'DeepSea',
  },
  turtle: {
    habitat: '温带中浅海域',
    summary: '覆青褐背甲的海龟，划动前肢在阳光丁达尔光束间悠然穿行。',
    hint: '前往 0001 深海或浅湾水下（DeepSea / Lagoon）即可观测。',
    accent: '#42b89a',
    recommendedPreset: 'DeepSea',
  },
  clownfish: {
    habitat: '温带阳光表层海',
    summary: '橙白相间的热带彩鱼群，常结伴在表层光柱中划出灵动 8 字回游。',
    hint: '在 0001 远洋深水或浅湾下潜（DeepSea）即可遇见鱼群。',
    accent: '#ff8a4c',
    recommendedPreset: 'DeepSea',
  },
  'blue-tang': {
    habitat: '温带阳光表层海',
    summary: '通体宝石蓝并缀明黄尾鳍的珊瑚鱼，集群游动如流动蓝绸。',
    hint: '在 0001 远洋深水（DeepSea）水下巡游观察。',
    accent: '#3f8cff',
    recommendedPreset: 'DeepSea',
  },
  bannerfish: {
    habitat: '温带阳光表层海',
    summary: '背鳍修长飘逸的金纹蝶鱼，在海流与焦散光影中灵巧穿行。',
    hint: '潜入 0001 远洋深海（DeepSea）即可发现。',
    accent: '#f0c451',
    recommendedPreset: 'DeepSea',
  },
  gull: {
    habitat: '温带海岸与低空',
    summary: '借海风宽幅盘旋的银翼海鸥，翼展舒展、振翅悠长。',
    hint: '在 0001 海岸线（V07）抬头仰望低空即可观测。',
    accent: '#9bd5f5',
    recommendedPreset: 'V07',
  },
  swallow: {
    habitat: '温带低空林缘',
    summary: '双尾如剪的敏捷飞鸟，贴着树梢与花坡高速掠飞折返。',
    hint: '在 0001 海岸线或草甸低空（V07）抬头观察。',
    accent: '#5ea0d8',
    recommendedPreset: 'V07',
  },
  butterfly: {
    habitat: '温带草甸近地面',
    summary: '翅面染暖橙黑纹的琥珀斑蝶，轻盈翩跹于野花丛间。',
    hint: '在 0001 海岸草甸（V07）贴近地面步行或低飞即可发现。',
    accent: '#f59c42',
    recommendedPreset: 'V07',
  },
  dragonfly: {
    habitat: '温带水岸与草甸',
    summary: '碧绿细长的迅捷飞虫，常在水岸草甸上空悬停与急转。',
    hint: '在 0001 海岸低地（V07）近地面观察。',
    accent: '#49d1a5',
    recommendedPreset: 'V07',
  },
  firefly: {
    habitat: '温带草甸 · 黄昏与夜晚',
    summary: '仅在太阳低于 8° 的暮色与夜幕现身，尾端散发柔和金绿微光。',
    hint: '前往 0001 晨昏海岸（V08）低空，或用拍照模式将太阳高度调至 8° 以下。',
    accent: '#d9f26b',
    recommendedPreset: 'V08',
  },
  magma: {
    habitat: '火山星活跃板块带',
    summary: '锥体遍布炽热岩浆裂脉的活火山，余烬微光穿透暗红火山霾。',
    hint: '前往火山星 0002（V16）低空巡航观察远景火山锥。',
    accent: '#f25b2a',
    recommendedPreset: 'V16',
  },
  'lava-tube': {
    habitat: '火山星熔岩原',
    summary: '表面凝结波纹玄武岩壳的空心熔岩隧道，残存暗红热流纹理。',
    hint: '在火山星 0002（V16）中近景低空飞行探索。',
    accent: '#d94d26',
    recommendedPreset: 'V16',
  },
  obsidian: {
    habitat: '火山星与低重力岩星',
    summary: '急速冷却形成的棱面黑曜石尖林，斜阳下泛出冷峻玻璃光泽。',
    hint: '在火山星 0002（V16）或低重力异星（LunarGrove）近景探索。',
    accent: '#5c5899',
    recommendedPreset: 'V16',
  },
};

function defaultMeta(id: string, label: string, category: CodexCategory): MetaOverride {
  const custom = SPECIFIC_META[id];
  if (custom) return custom;

  if (category === 'geo') {
    if (ICE_IDS.has(id)) {
      return {
        habitat: '极地冰原星',
        summary: `在严寒冰壳构造挤压与极风雕琢下形成的「${label}」冰川奇观。`,
        hint: '通过导航目录前往「极地冰原 · 极光冰穹（IceHaven）」探索。',
        accent: '#63d2ff',
        recommendedPreset: 'IceHaven',
      };
    }
    if (MARTIAN_IDS.has(id)) {
      return {
        habitat: '荒漠红岩星',
        summary: `经亿万年红尘风暴与干涸古湖蚀刻而成的「${label}」红岩地貌。`,
        hint: '通过导航目录前往「荒漠红岩 · 雅丹赤峡（MartianCanyon）」探索。',
        accent: '#e07b42',
        recommendedPreset: 'MartianCanyon',
      };
    }
    if (LUNAR_IDS.has(id)) {
      return {
        habitat: '低重力异星 / 火山星',
        summary: `高速天体撞击遗留的「${label}」环状盆地结构，清晰记录地壳演化史。`,
        hint: '前往「低重力异星 · 浮囊奇林（LunarGrove）」或火山星 0002（V16）探索。',
        accent: '#a7b4c9',
        recommendedPreset: 'LunarGrove',
      };
    }
    return {
      habitat: '火山星',
      summary: `剧烈火山热液与地壳活动塑造的「${label}」地貌奇观。`,
      hint: '前往火山星 0002（V16）低空探索。',
      accent: '#eb6534',
      recommendedPreset: 'V16',
    };
  }

  if (category === 'flora') {
    if (ICE_IDS.has(id)) {
      return {
        habitat: '极地冰原星',
        summary: `演化出晶化半透明组织与幽蓝冷光的极地奇植「${label}」，于极光下悄然绽放。`,
        hint: '前往「极地冰原 · 极光冰穹（IceHaven）」近地面探索。',
        accent: '#5ce0d8',
        recommendedPreset: 'IceHaven',
      };
    }
    if (MARTIAN_IDS.has(id)) {
      return {
        habitat: '荒漠红岩星',
        summary: `厚甲抗风、高度保水的红岩荒漠异星植群「${label}」，扎根于氧化铁沙砾之中。`,
        hint: '前往「荒漠红岩 · 雅丹赤峡（MartianCanyon）」低空或步行探索。',
        accent: '#d98845',
        recommendedPreset: 'MartianCanyon',
      };
    }
    if (LUNAR_IDS.has(id)) {
      return {
        habitat: '低重力异星',
        summary: `依托低重力环境舒展庞大伞叶与气囊结构的奇异生命「${label}」。`,
        hint: '前往「低重力异星 · 浮囊奇林（LunarGrove）」近地面漫步观察。',
        accent: '#9f87ff',
        recommendedPreset: 'LunarGrove',
      };
    }
    return {
      habitat: '火山星',
      summary: `汲取地热与富铁矿脉生长的耐热异星植群「${label}」，呈深赤或金属色泽。`,
      hint: '前往火山星 0002（V16）近地面探索。',
      accent: '#e04f4f',
      recommendedPreset: 'V16',
    };
  }

  // summer
  if (WETLAND_IDS.has(id)) {
    return {
      habitat: '温带湿润水岸',
      summary: `生长于温带低地溪畔与浅湾湿地的「${label}」，微风拂过时枝叶轻摇。`,
      hint: '前往 0001 海岸浅湾低地（Beach / V07 岸边）步行探索。',
      accent: '#63d6a4',
      recommendedPreset: 'Beach',
    };
  }
  return {
    habitat: '温带湿润草甸',
    summary: `盛放于湿润绿坡与林缘间的夏野花卉「${label}」，在微风里随骨骼柔摆。`,
    hint: '前往 0001 湿润海岸草甸（V07）低空或步行即可发现。',
    accent: '#85d96c',
    recommendedPreset: 'V07',
  };
}

function buildCodexEntries(): CodexEntry[] {
  const map = new Map<string, CodexEntry>();

  for (const item of FAUNA_ASSETS) {
    if (map.has(item.id)) continue;
    const category: CodexCategory = item.group === 'ocean' ? 'ocean' : 'flight';
    const meta = defaultMeta(item.id, item.label, category);
    map.set(item.id, {
      id: item.id,
      label: item.label,
      category,
      habitat: meta.habitat,
      summary: meta.summary,
      hint: meta.hint,
      accent: meta.accent,
      scanRadius: category === 'ocean' ? 56 : 48,
      ...(meta.recommendedPreset ? { recommendedPreset: meta.recommendedPreset } : {}),
    });
  }

  for (const item of GEO_FLORA_ASSETS) {
    if (map.has(item.id)) continue;
    const category: CodexCategory = item.group === 'geo' ? 'geo' : 'flora';
    const meta = defaultMeta(item.id, item.label, category);
    map.set(item.id, {
      id: item.id,
      label: item.label,
      category,
      habitat: meta.habitat,
      summary: meta.summary,
      hint: meta.hint,
      accent: meta.accent,
      scanRadius: category === 'geo' ? 195 : 42,
      ...(meta.recommendedPreset ? { recommendedPreset: meta.recommendedPreset } : {}),
    });
  }

  for (const item of SUMMER_ASSETS) {
    if (map.has(item.id)) continue;
    const meta = defaultMeta(item.id, item.label, 'summer');
    map.set(item.id, {
      id: item.id,
      label: item.label,
      category: 'summer',
      habitat: meta.habitat,
      summary: meta.summary,
      hint: meta.hint,
      accent: meta.accent,
      scanRadius: 24,
      ...(meta.recommendedPreset ? { recommendedPreset: meta.recommendedPreset } : {}),
    });
  }

  return [...map.values()];
}

export const CODEX_ENTRIES: readonly CodexEntry[] = buildCodexEntries();
export const CODEX_BY_ID: ReadonlyMap<string, CodexEntry> = new Map(
  CODEX_ENTRIES.map((e) => [e.id, e]),
);
