/**
 * 全宇宙自然博物图鉴扩展目录（113 款非 Wilds 原创生态/地貌 + 76 款 Wilds = 189 款全覆盖）。
 *
 * 数据构成：
 *   - 19 款 Pilot 基础生态（`src/render/ecology/pilotCatalog.ts`）
 *   - 94 款 S-Atlas 扩展资产（`src/render/ecology/atlasCatalog.ts`：树变体/明星大树/林下微生态/潮间带/珊瑚热泉/山海奇观）
 *   - 76 款 Wilds 野生生物与异星奇观（`src/codex/codexCatalog.ts`，只读复用不改原文件）
 */

import {
  CODEX_BY_ID,
  CODEX_CATEGORY_LABELS,
  CODEX_ENTRIES,
  type CodexCategory,
  type CodexEntry,
} from './codexCatalog.ts';
import type {
  CodexDiscoveryRecord,
  CodexObservation,
  CodexObservationContext,
} from './codexManager.ts';
import { ATLAS_SPECIES_META, type AtlasGroup } from '../render/ecology/atlasCatalog.ts';
import { PILOT_ASSETS } from '../render/ecology/pilotCatalog.ts';

export type AtlasCodexCategory = AtlasGroup;
export type FullCodexCategory = CodexCategory | AtlasCodexCategory;

export interface FullCodexEntry {
  readonly id: string;
  readonly label: string;
  readonly category: FullCodexCategory;
  readonly habitat: string;
  readonly summary: string;
  readonly hint: string;
  readonly accent: string;
  readonly scanRadius: number;
  readonly presetId?: string;
  readonly recommendedPreset?: string;
  readonly source: 'wilds' | 'pilot' | 'atlas';
}

export const ATLAS_CODEX_CATEGORY_LABELS: Readonly<Record<AtlasCodexCategory, string>> = {
  trees: '乔木树冠',
  forest: '林下微生态',
  shore: '潮间海岸',
  reef: '珊瑚热泉',
  land: '山海奇观',
};

export const FULL_CODEX_CATEGORY_LABELS: Readonly<Record<FullCodexCategory, string>> = {
  ...CODEX_CATEGORY_LABELS,
  ...ATLAS_CODEX_CATEGORY_LABELS,
};

interface SpeciesMetaSpec {
  readonly label?: string;
  readonly category?: AtlasCodexCategory;
  readonly habitat: string;
  readonly summary: string;
  readonly hint: string;
  readonly accent: string;
  readonly scanRadius: number;
  readonly presetId: string;
}

/** 19 款 ECO-01 Pilot 基础生态物种编目（与 pilotCatalog.ts 19 个唯一 ID 一一对应）。 */
const PILOT_META: Readonly<Record<string, SpeciesMetaSpec & { readonly label: string; readonly category: AtlasCodexCategory }>> = {
  'pine-1': {
    label: '海风黑松 01',
    category: 'trees',
    habitat: '温带山地与海岸林缘',
    summary: '迎海风生长的常绿黑松主型，苍翠针叶冠层疏朗挺拔。',
    hint: '前往 0001 温带森林（V09）或海岸林缘（V07）低空观察。',
    accent: '#4ea876',
    scanRadius: 48,
    presetId: 'V09',
  },
  'bay-1': {
    label: '香樟 01',
    category: 'trees',
    habitat: '温带湿润阔叶林',
    summary: '枝繁叶茂的温带常绿阔叶乔木，在阳光下呈现柔和碧绿叶冠。',
    hint: '前往 0001 温带森林（V09）林冠中穿梭即可发现。',
    accent: '#59bd7e',
    scanRadius: 48,
    presetId: 'V09',
  },
  'birch-1': {
    label: '银桦 01',
    category: 'trees',
    habitat: '温带林缘向阳坡',
    summary: '银白斑驳树皮配以轻盈细叶的桦树，常成簇勾勒出明亮林缘线。',
    hint: '前往 0001 温带森林（V09）或草甸林缘地带观察。',
    accent: '#9bd17b',
    scanRadius: 48,
    presetId: 'V09',
  },
  'fir-1': {
    label: '冷杉 01',
    category: 'trees',
    habitat: '高山与高纬针叶林',
    summary: '塔形挺拔的高山冷杉，层叠深绿枝干耐寒抗风。',
    hint: '前往 0001 温带森林高坡（V09）或高海拔林区观察。',
    accent: '#3e8f75',
    scanRadius: 50,
    presetId: 'V09',
  },
  grass: {
    label: '滨海细草',
    category: 'forest',
    habitat: '温带草甸与林下',
    summary: '细密柔韧的贴地丛生禾草，铺展成随风微颤的浅绿草毯。',
    hint: '在 0001 温带森林（V09）或海岸草坡（V07）地面步行观察。',
    accent: '#7cd470',
    scanRadius: 24,
    presetId: 'V07',
  },
  daisy: {
    label: '滨海白雏菊',
    category: 'forest',
    habitat: '温带向阳花坡草甸',
    summary: '金蕊雪瓣的小巧野花，盛放于海岸阳光草甸与林缘空地。',
    hint: '前往 0001 海岸线（V07）或森林林窗（V09）低飞观察。',
    accent: '#f5f0c6',
    scanRadius: 24,
    presetId: 'V07',
  },
  gold: {
    label: '黄金菊',
    category: 'forest',
    habitat: '温带温暖开阔草甸',
    summary: '花瓣如暖阳般灿烂的金黄菊丛，为绿坡点亮明快色彩。',
    hint: '在 0001 海岸草甸（V07）与温带花坡步行探索。',
    accent: '#f2c14e',
    scanRadius: 24,
    presetId: 'V07',
  },
  violet: {
    label: '三色堇',
    category: 'forest',
    habitat: '温带湿润林缘草甸',
    summary: '呈柔和堇紫渐变花瓣的低矮野花，喜阴湿微凉林缘微气候。',
    hint: '在 0001 温带森林（V09）林缘草地近距离观测。',
    accent: '#a282f0',
    scanRadius: 24,
    presetId: 'V09',
  },
  flax: {
    label: '蓝亚麻',
    category: 'forest',
    habitat: '温带海风草坡',
    summary: '纤细枝条顶端缀着晴空蓝小花，微风吹拂时轻盈摇曳。',
    hint: '前往 0001 海岸草甸（V07）步行观察。',
    accent: '#6db2f2',
    scanRadius: 24,
    presetId: 'V07',
  },
  oat: {
    label: '野生燕麦穗',
    category: 'forest',
    habitat: '温带微风丘陵草甸',
    summary: '高挑垂穗的野生禾本植物，在夕照下透出淡淡麦金色光晕。',
    hint: '前往 0001 海岸草坡（V07）或林缘草地即可发现。',
    accent: '#d9c675',
    scanRadius: 24,
    presetId: 'V07',
  },
  slab: {
    label: '层理岩板',
    category: 'shore',
    habitat: '海岸岩滩与山地露头',
    summary: '经海浪与风雨剥蚀露出的扁平沉积岩板，构筑稳固的海岸与林地基岩。',
    hint: '前往 0001 浅湾岸边（Beach）或荒漠/森林岩坡观察。',
    accent: '#8c99a6',
    scanRadius: 34,
    presetId: 'Beach',
  },
  moss: {
    label: '苔藓砾石',
    category: 'forest',
    habitat: '温带潮湿林地与溪畔',
    summary: '表层覆满绒绿苔衣的林间大石，常见蕨类与菌菇依附其旁。',
    hint: '前往 0001 温带森林（V09）树荫下观察地面岩块。',
    accent: '#5ca36f',
    scanRadius: 30,
    presetId: 'V09',
  },
  shingle: {
    label: '海岸砾石',
    category: 'shore',
    habitat: '温带潮间带高潮滩',
    summary: '长期受潮汐拍打磨圆的碎卵石簇，零星散布于沙滩后缘。',
    hint: '在 0001 浅湾涉水岸线（Beach）地面步行观测。',
    accent: '#9aa3ad',
    scanRadius: 26,
    presetId: 'Beach',
  },
  fern: {
    label: '森林蕨',
    category: 'forest',
    habitat: '温带阔叶林荫下',
    summary: '羽状复叶舒展成优雅弧形的林下蕨丛，喜湿润散射林光。',
    hint: '前往 0001 温带森林（V09）树冠下漫步即可发现。',
    accent: '#54b86a',
    scanRadius: 26,
    presetId: 'V09',
  },
  hydrangea: {
    label: '蓝绣球丛',
    category: 'forest',
    habitat: '温带湿润林缘与花坡',
    summary: '团簇如云的晴蓝绣球花灌丛，在海风与林影间格外清丽。',
    hint: '前往 0001 温带森林林缘（V09）或海岸草甸观察。',
    accent: '#76b5ff',
    scanRadius: 28,
    presetId: 'V09',
  },
  sapling: {
    label: '林下幼苗',
    category: 'forest',
    habitat: '温带林窗更新带',
    summary: '从林隙光柱中向上抽枝的年轻树苗，象征森林生态的自然更替。',
    hint: '在 0001 温带森林（V09）林窗地带贴近地面观察。',
    accent: '#7cd973',
    scanRadius: 28,
    presetId: 'V09',
  },
  'nurse-log': {
    label: '苔木倒木',
    category: 'forest',
    habitat: '温带老龄林腐殖地面',
    summary: '倾倒后被青苔与孢子覆盖的古树干，成为菌类与幼苗的温床。',
    hint: '前往 0001 温带森林（V09）深处林地地面观察。',
    accent: '#738f58',
    scanRadius: 30,
    presetId: 'V09',
  },
  'leaf-fall': {
    label: '秋季落叶毯',
    category: 'forest',
    habitat: '温带混交林地表',
    summary: '金褐交织的厚实落叶层，锁住林地水分并滋养土壤微生物。',
    hint: '在 0001 温带森林（V09）乔木树冠下方低头观察。',
    accent: '#d4904c',
    scanRadius: 24,
    presetId: 'V09',
  },
  amanita: {
    label: '红伞毒蝇菇',
    category: 'forest',
    habitat: '温带潮湿针阔林腐殖层',
    summary: '绯红菌盖点缀洁白鳞斑的森林蘑菇，宛如童话林地的点睛微标。',
    hint: '在 0001 温带森林（V09）苔石与倒木旁蹲下或低飞寻找。',
    accent: '#e85d5d',
    scanRadius: 22,
    presetId: 'V09',
  },
};

/** 94 款 S-Atlas 扩展物种编目（覆盖 atlasCatalog.ts 全部 ID）。 */
const ATLAS_META: Readonly<Record<string, SpeciesMetaSpec>> = {
  // ── 树形态变体（8） + 明星大树（5） ─────────────────────────────────────────
  'pine-2': {
    habitat: '温带山地与海岸林缘',
    summary: '树冠偏展、枝干微倾的黑松变体，勾勒出海风雕塑般的苍劲剪影。',
    hint: '在 0001 海岸林地或高山针叶林带（V09 / Earth）低空探索。',
    accent: '#4aa374',
    scanRadius: 48,
    presetId: 'V09',
  },
  'pine-3': {
    habitat: '温带山地与海岸迎风坡',
    summary: '冠幅阔达十余米的老龄黑松变体，主干曲折而针叶层厚实。',
    hint: '在 0001 高山针叶林或海岸高坡（V09）低空飞行观测。',
    accent: '#42996d',
    scanRadius: 50,
    presetId: 'V09',
  },
  'bay-2': {
    habitat: '温带阔叶混交林',
    summary: '双主干分叉的香樟形态变体，圆润绿冠层次分明。',
    hint: '前往 0001 阔叶林带或温带花坡林缘（V09）即可发现。',
    accent: '#5cc283',
    scanRadius: 48,
    presetId: 'V09',
  },
  'bay-3': {
    habitat: '温带阔叶混交林',
    summary: '高冠伞盖型香樟变体，常在阳光充足的丘陵林地拔地而起。',
    hint: '前往 0001 阔叶混交林带（V09）低空巡航观察。',
    accent: '#63cc8b',
    scanRadius: 48,
    presetId: 'V09',
  },
  'birch-2': {
    habitat: '温带林缘阳光带',
    summary: '修长优雅的银桦双枝变体，风起时细叶如银箔般轻闪。',
    hint: '在 0001 温带花坡草甸或阔叶林缘（V09 / V07）观察。',
    accent: '#a3d982',
    scanRadius: 48,
    presetId: 'V09',
  },
  'birch-3': {
    habitat: '温带林缘与冷凉坡地',
    summary: '细直高耸的银桦形态，常与山樱和香樟共筑明亮林际天际线。',
    hint: '前往 0001 阔叶混交林或花坡林缘（V09）探索。',
    accent: '#b0e08b',
    scanRadius: 48,
    presetId: 'V09',
  },
  'fir-2': {
    habitat: '高山针叶林与温带林区',
    summary: '枝形紧致修长的冷杉变体，犹如指向天穹的深碧箭塔。',
    hint: '前往 0001 高山针叶林或地球山地（V09 / Valley）观察。',
    accent: '#39856d',
    scanRadius: 50,
    presetId: 'V09',
  },
  'fir-3': {
    habitat: '高山针叶林',
    summary: '下枝繁茂宽阔的巨型冷杉变体，在陡坡林海间格外醒目。',
    hint: '在 0001 高山针叶林带（V09）低空掠过林冠即可观测。',
    accent: '#347c66',
    scanRadius: 50,
    presetId: 'V09',
  },
  banyan: {
    habitat: '热带海湾与湿润低地森林',
    summary: '垂落千条气生根的参天古榕，巨冠蔽日，自成一方微型生态天地。',
    hint: '前往 0001 温暖湿润海岸低地或阔叶林（Beach / Earth）寻找巨型树冠。',
    accent: '#4db87d',
    scanRadius: 68,
    presetId: 'Beach',
  },
  sakura: {
    habitat: '温带花坡与阔叶林缘',
    summary: '满枝缀满淡樱粉花簇的温带名木，微风拂过时落英缤纷如梦似幻。',
    hint: '在 0001 温带花坡草甸或阔叶林缘（V07 / V09）低飞即可邂逅。',
    accent: '#ff9ec2',
    scanRadius: 54,
    presetId: 'V07',
  },
  willow: {
    habitat: '温带低海拔水岸与浅湾后缘',
    summary: '万千青翠柔枝垂拂水面的垂丝柳，常伴海岸浅湾与湿润花坡生长。',
    hint: '前往 0001 海岸浅湾低地（Beach / V07）岸边观察。',
    accent: '#7ee098',
    scanRadius: 52,
    presetId: 'Beach',
  },
  flame: {
    habitat: '热带海岸与暖温带林缘',
    summary: '羽叶之上燃起满树赤橙云霞的凤凰木，远眺如海岸线上的温暖灯塔。',
    hint: '在 0001 热带或暖湿低地林区（Beach / Earth）低空搜索。',
    accent: '#ff6f4a',
    scanRadius: 56,
    presetId: 'Beach',
  },
  palm: {
    habitat: '热带椰林海湾与沙丘海岸',
    summary: '树干呈优雅弯月弧度向海面探出的椰树，摇曳出慵懒清澈的南国风情。',
    hint: '前往 0001 温暖海滩或地球热带海岸低地（Beach / Earth）观察。',
    accent: '#6ed48c',
    scanRadius: 54,
    presetId: 'Beach',
  },

  // ── 海岸地标（3） + 潮间带生态（12） ───────────────────────────────────────
  cliff: {
    habitat: '海岸高潮滩与岩礁岬角',
    summary: '受海浪长期掏蚀塑形的陡峭海蚀崖，岩层纹理分明、屹立于浪花之间。',
    hint: '在 0001 浅湾岸线（Beach / V07）贴近潮间带飞行观察。',
    accent: '#8a9bad',
    scanRadius: 64,
    presetId: 'Beach',
  },
  drift: {
    habitat: '潮间带水际线',
    summary: '经海水长期浸泡漂白的枯木段，静静搁浅于潮汐线沙砾之上。',
    hint: '前往 0001 浅湾涉水区（Beach）沿水际线步行观察。',
    accent: '#b8a58e',
    scanRadius: 28,
    presetId: 'Beach',
  },
  gate: {
    habitat: '海岸岬角与岩礁浅滩',
    summary: '海水穿透岬角基岩雕琢出的天然岬角石门，浪涌穿门而过。',
    hint: '在 0001 浅湾海岸带（Beach / V07）沿海岸线低空搜寻。',
    accent: '#8295ab',
    scanRadius: 64,
    presetId: 'Beach',
  },
  scallop: {
    habitat: '潮间带浅沙水际',
    summary: '壳面带有粉橙霞纹的扇贝壳，随退潮露出澄净湿润的浅滩。',
    hint: '在 0001 浅湾涉水区（Beach）水际线低头漫步观察。',
    accent: '#f0a68b',
    scanRadius: 22,
    presetId: 'Beach',
  },
  whelk: {
    habitat: '潮间带礁石与沙砾缝隙',
    summary: '螺旋饱满、色泽如焦糖蜜糖的海螺壳，常见于潮池边缘。',
    hint: '前往 0001 浅湾水际带（Beach）步行探索。',
    accent: '#e0b16e',
    scanRadius: 22,
    presetId: 'Beach',
  },
  mussels: {
    habitat: '潮间带礁岩',
    summary: '成簇紧紧附着在湿滑礁石上的蓝黑色贻贝群落，迎着拍岸浪花生存。',
    hint: '在 0001 潮间带海岸（Beach）岩礁边缘近距离观测。',
    accent: '#596e8c',
    scanRadius: 26,
    presetId: 'Beach',
  },
  barnacles: {
    habitat: '潮间带中低潮岩面',
    summary: '密布于海蚀岩表面的灰白钙质小火山状藤壶群，记录着潮位升降线。',
    hint: '在 0001 浅湾岸边岩石带（Beach）贴近观察。',
    accent: '#b8c3cc',
    scanRadius: 24,
    presetId: 'Beach',
  },
  tidepool: {
    habitat: '潮间带礁坪凹陷处',
    summary: '退潮后蓄留清澈海水的月牙形天然潮池，倒映天光且孕育迷你生灵。',
    hint: '在 0001 浅湾海岸岩滩（Beach / V07）低飞或步行探索。',
    accent: '#5ec9db',
    scanRadius: 36,
    presetId: 'Beach',
  },
  'tide-reef': {
    habitat: '潮间带浪花拍岸区',
    summary: '凹凸错落、承接碎浪白沫的近岸碎浪礁群，是海岸线最活跃的生态过渡带。',
    hint: '前往 0001 浅湾岸线（Beach / V07）水际观察。',
    accent: '#6899ad',
    scanRadius: 38,
    presetId: 'Beach',
  },
  wrack: {
    habitat: '高潮线砂滩边缘',
    summary: '随涨潮推上岸滩的海漂木与干湿海藻带，庇护着大量砂砾微小生物。',
    hint: '在 0001 浅湾岸边（Beach）沿潮痕线步行探索。',
    accent: '#8a8254',
    scanRadius: 28,
    presetId: 'Beach',
  },
  'beach-rose': {
    habitat: '高潮滩与沙丘后缘',
    summary: '耐海风盐雾的滨海野生蔷薇灌丛，在砂砾与海风中绽放明艳粉花。',
    hint: '前往 0001 海岸高潮滩（Beach / V07）步行观察。',
    accent: '#f07ca4',
    scanRadius: 28,
    presetId: 'Beach',
  },
  bindweed: {
    habitat: '滨海沙丘表层',
    summary: '贴沙蔓延、点缀淡粉喇叭花朵的滨旋花，用根系默默稳固海滨流沙。',
    hint: '在 0001 海岸沙丘带（Beach / V07）近地面观察。',
    accent: '#f2b8d0',
    scanRadius: 24,
    presetId: 'Beach',
  },
  lilies: {
    habitat: '海岸沙坡与礁岸草地',
    summary: '亭亭玉立于海风中的白花海水仙，洁白星瓣散发出清冽幽香。',
    hint: '前往 0001 浅湾沙坡（Beach / V07）步行探索。',
    accent: '#eef7ff',
    scanRadius: 26,
    presetId: 'Beach',
  },
  'dune-grass': {
    habitat: '海岸沙丘与防风滩',
    summary: '成丛摇曳的银穗滨麦草，在逆光海风下闪耀出丝缎般银白穗芒。',
    hint: '在 0001 海岸沙坡（Beach / V07）步行或低空观察。',
    accent: '#c2d6bf',
    scanRadius: 28,
    presetId: 'Beach',
  },
  pandanus: {
    habitat: '热带沙岸与礁盘后缘',
    summary: '具支柱根系与剑形螺旋叶簇的热带露兜灌丛，牢牢抓紧松软海沙。',
    hint: '前往 0001 热带海岸低地（Beach）寻找奇特的支柱根灌木。',
    accent: '#68b86a',
    scanRadius: 32,
    presetId: 'Beach',
  },

  // ── 海底珊瑚礁与热泉（30） ──────────────────────────────────────────────────
  staghorn: {
    habitat: '浅海透光珊瑚花园（0.6–8.5 m）',
    summary: '分枝如晚霞鹿角的造礁硬珊瑚，为热带彩鱼群提供天然迷宫庇护。',
    hint: '前往 0001 浅湾下潜（Lagoon）进入浅海珊瑚礁区观察。',
    accent: '#ff8e72',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  pocillopora: {
    habitat: '浅海透光珊瑚花园（0.6–8.5 m）',
    summary: '呈柔和紫丁香色调的紧密丛枝珊瑚，在澄澈水波折射下泛着晶莹光泽。',
    hint: '在 0001 浅湾（Lagoon）水下 2–8 m 处巡游即可发现。',
    accent: '#c58cf5',
    scanRadius: 30,
    presetId: 'Lagoon',
  },
  seafan: {
    habitat: '浅海与中层礁坡（2–16 m）',
    summary: '迎向洋流舒展绯红网状枝脉的扇形软珊瑚，滤食水中浮游微粒。',
    hint: '潜入 0001 浅湾或中深海域（Lagoon / DeepSea）礁坡观察。',
    accent: '#eb596e',
    scanRadius: 34,
    presetId: 'Lagoon',
  },
  goldwhip: {
    habitat: '浅海至中深海流通道（2–16 m）',
    summary: '纤长柔韧、通体鎏金的金丝柳珊瑚鞭丛，随暗涌优雅摆动。',
    hint: '在 0001 浅湾水下礁壁（Lagoon）或深水边坡（DeepSea）观测。',
    accent: '#f5c351',
    scanRadius: 34,
    presetId: 'Lagoon',
  },
  table: {
    habitat: '浅海阳光礁坪（2–10 m）',
    summary: '逐层水平铺展如水下阶梯的层台珊瑚，最大化承接穿透海面的天光。',
    hint: '在 0001 浅湾（Lagoon）水下珊瑚花园探索。',
    accent: '#e89d6b',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  lettuce: {
    habitat: '浅海透光礁台（2–8.5 m）',
    summary: '卷曲褶皱犹如翡翠菜叶的翠青叶珊瑚，边缘流露柔嫩半透明感。',
    hint: '在 0001 浅湾（Lagoon）潜入水下 2–8 m 观察。',
    accent: '#63d996',
    scanRadius: 30,
    presetId: 'Lagoon',
  },
  discs: {
    habitat: '极浅海床砂砾带（0.6–8.5 m）',
    summary: '如满月银盘平贴海底的独立珊瑚个体，触手微张捕食水流浮游物。',
    hint: '在 0001 浅湾（Lagoon）或岸边极浅水域下潜寻找。',
    accent: '#82d1c4',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  brain: {
    habitat: '极浅至中浅海礁床（0.6–8.5 m）',
    summary: '球状表面蜿蜒着奇异迷宫沟壑的迷纹脑珊瑚，拥有数百年缓慢生长史。',
    hint: '前往 0001 浅湾（Lagoon / Beach 浅水）水下即可清晰辨认。',
    accent: '#d9b56c',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  starpolyps: {
    habitat: '极浅珊瑚礁盘（0.6–8.5 m）',
    summary: '簇生着金色星心水螅体的铺地软珊瑚，成片绽放宛如海底繁星。',
    hint: '在 0001 浅湾（Lagoon）水下贴近礁盘表面观察。',
    accent: '#ffd966',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  bubble: {
    habitat: '浅海避流礁洞口（0.6–8.5 m）',
    summary: '白天膨胀出饱满晶莹水泡囊体的奇异珊瑚，在焦散光斑下宛如珍珠簇。',
    hint: '在 0001 浅湾（Lagoon）水下探索礁盘背流面。',
    accent: '#a3e3d8',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  barrel: {
    habitat: '浅海至中深礁坡（2–16 m）',
    summary: '形似赤陶大桶的海底巨型海绵，持续泵水过滤维持珊瑚礁海水澄澈。',
    hint: '前往 0001 浅湾或中深海域（Lagoon / DeepSea）水下观察。',
    accent: '#d67856',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  pipes: {
    habitat: '浅海与中深海礁壁（2–16 m）',
    summary: '簇聚着钴蓝色中空圆管的蓝管海绵，出水口泛出幽蓝冷光质感。',
    hint: '在 0001 浅湾（Lagoon）或深水边坡（DeepSea）水下观测。',
    accent: '#4d9eff',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  cup: {
    habitat: '浅海礁盘（2–8.5 m）',
    summary: '杯壁规整而呈明黄色泽的金杯海绵，常独立点缀在彩珊瑚丛旁。',
    hint: '前往 0001 浅湾（Lagoon）水下 2–8 m 处观察。',
    accent: '#f0cc4a',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  rose: {
    habitat: '极浅珊瑚礁与海草间（0.6–8.5 m）',
    summary: '触手末端膨大如玫瑰花苞的奶嘴海葵，与小丑鱼缔结着经典共生契约。',
    hint: '在 0001 浅湾（Lagoon）水下彩鱼栖息处附近寻找。',
    accent: '#ff7096',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  jade: {
    habitat: '浅海礁石缝隙（0.6–8.5 m）',
    summary: '摇曳着数百条翡翠荧光长须的海葵，是浅滩彩鱼最喜爱的庇护所。',
    hint: '在 0001 浅湾（Lagoon）潜入浅滩珊瑚区观察。',
    accent: '#4ae09c',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  plume: {
    habitat: '中浅至深海礁石（5–22 m）',
    summary: '从钙质管鞘中绽开日轮般绚丽鳃羽冠的多毛管虫，稍遇惊扰便敏捷缩回。',
    hint: '前往 0001 浅湾外缘或中深海（Lagoon / DeepSea）水下观察。',
    accent: '#ff9654',
    scanRadius: 30,
    presetId: 'DeepSea',
  },
  clam: {
    habitat: '浅海沙砾礁床（0.6–8.5 m）',
    summary: '半掩波纹双壳、露出星空蓝斑纹外套膜的大型砗磲贝。',
    hint: '在 0001 浅湾（Lagoon）潜入水下贴近海床观察。',
    accent: '#4ea1ff',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  kelp: {
    habitat: '中深海巨藻森林带（8.5–22 m）',
    summary: '高达六米以上的巨藻林柱，浮囊托举着宽厚藻叶直指海面光柱。',
    hint: '前往 0001 远洋深水（DeepSea）按住 C 下潜进入海底巨藻林。',
    accent: '#5ea856',
    scanRadius: 54,
    presetId: 'DeepSea',
  },
  wakame: {
    habitat: '中深海岩礁（8.5–16 m）',
    summary: '羽状波浪叶缘随洋流翻卷起舞的裙带藻群，构筑中层海域的柔韧林荫。',
    hint: '在 0001 远洋深水（DeepSea）水下 8–16 m 处探索。',
    accent: '#6bb058',
    scanRadius: 32,
    presetId: 'DeepSea',
  },
  dulse: {
    habitat: '中深海微光岩礁（8.5–16 m）',
    summary: '适应深处蓝绿光环境的绯羽红藻，叶片呈优雅半透明酒红色。',
    hint: '潜入 0001 远洋深水（DeepSea）中深层海床观察。',
    accent: '#d4556a',
    scanRadius: 30,
    presetId: 'DeepSea',
  },
  eelgrass: {
    habitat: '极浅沙泥海床（0.6–8.5 m）',
    summary: '在浅湾沙床绵延成片的水下绿原，柔和摇曳间庇护着幼鱼与海龟。',
    hint: '在 0001 浅湾（Lagoon / Beach 近海）下潜观察平坦海床。',
    accent: '#59bf78',
    scanRadius: 32,
    presetId: 'Lagoon',
  },
  paddle: {
    habitat: '极浅透明浅滩（0.6–3.5 m）',
    summary: '成片铺盖浅海白沙的短叶海草坪，从水面俯瞰呈清透翡翠斑块。',
    hint: '前往 0001 浅湾（Lagoon / Beach）低空俯瞰或水下贴底观察。',
    accent: '#73d689',
    scanRadius: 28,
    presetId: 'Lagoon',
  },
  grapes: {
    habitat: '极浅暖水礁盘（0.6–6 m）',
    summary: '匍匐枝上串满晶莹翠绿球囊的海葡萄藻，被誉为海底的绿色鱼子酱。',
    hint: '在 0001 浅湾（Lagoon）极浅水下礁盘边缘寻找。',
    accent: '#6de079',
    scanRadius: 26,
    presetId: 'Lagoon',
  },
  sargassum: {
    habitat: '中深海礁石区（8.5–16 m）',
    summary: '挂满微小气囊的褐色马尾藻丛，在海流中挺拔舒展为水下微型灌木。',
    hint: '潜入 0001 远洋深水（DeepSea）中层海域观察。',
    accent: '#b3894b',
    scanRadius: 32,
    presetId: 'DeepSea',
  },
  'sea-lettuce': {
    habitat: '极浅阳光礁石（0.6–4 m）',
    summary: '薄如蝉翼、边缘呈翡翠波浪卷的波边石莼，几乎贴附在浅滩石面生长。',
    hint: '前往 0001 浅湾（Lagoon / Beach）近岸浅水区下潜观察。',
    accent: '#78e382',
    scanRadius: 26,
    presetId: 'Lagoon',
  },
  'reef-shelf': {
    habitat: '浅海至深海基盘（0.6–30 m）',
    summary: '由历代珊瑚骨骼沉积胶结而成的宽阔钙质礁盘，撑起整座水下花园。',
    hint: '在 0001 浅湾（Lagoon）或深海（DeepSea）水下巡航即可见。',
    accent: '#8cb8c2',
    scanRadius: 44,
    presetId: 'Lagoon',
  },
  chimney: {
    habitat: '深海热液构造带（≥ 16 m）',
    summary: '矿物质沉淀堆砌而成的海底多管烟囱群，在幽暗深渊中矗立如古代遗柱。',
    hint: '前往 0001 远洋深水（DeepSea）持续下潜至 16 m 以下深海床。',
    accent: '#738294',
    scanRadius: 52,
    presetId: 'DeepSea',
  },
  'swim-through': {
    habitat: '中深海礁壁（8.5–28 m）',
    summary: '可供潜水者与鱼群自由穿行的天然拱形海底礁洞，日光从洞顶漏下束束丁达尔光。',
    hint: '在 0001 远洋深水（DeepSea）水下 8 m 以下区域寻找可穿越礁洞。',
    accent: '#5ea1bd',
    scanRadius: 54,
    presetId: 'DeepSea',
  },
  bommie: {
    habitat: '浅海珊瑚花园（2–8.5 m）',
    summary: '孤立隆起于沙海之上的花园珊瑚丘，集聚了多种小型彩珊瑚与海葵。',
    hint: '前往 0001 浅湾（Lagoon）水下探索珊瑚斑块核心。',
    accent: '#e08979',
    scanRadius: 42,
    presetId: 'Lagoon',
  },
  vent: {
    habitat: '深海黑岩热泉带（≥ 16 m）',
    summary: '从裂谷地壳喷涌炙热矿液的黑岩热泉口，在冰冷深海滋养出不依赖日光的奇特生命圈。',
    hint: '在 0001 远洋深水（DeepSea）潜入 ≥16 m 深海海床探测热泉。',
    accent: '#ff7b3b',
    scanRadius: 54,
    presetId: 'DeepSea',
  },

  // ── 山海奇观地貌（15） ──────────────────────────────────────────────────────
  organ: {
    habitat: '温带海岸与火山岩区',
    summary: '岩浆冷却收缩形成的笔直多棱柱状风琴玄武岩壁，节理整齐如天工管风琴。',
    hint: '前往 0001 海岸带（V07 / Beach）或火山星（V16）远眺山崖。',
    accent: '#6f7c8f',
    scanRadius: 210,
    presetId: 'V07',
  },
  steps: {
    habitat: '温带海岸礁崖与火山台地',
    summary: '逐级跌落向海面的六角形火山岩潮阶，退潮时石阶间常蓄满镜面海水。',
    hint: '在 0001 海岸带（V07）或火山星（V16）低空飞行搜寻。',
    accent: '#7e8c9e',
    scanRadius: 210,
    presetId: 'V07',
  },
  needle: {
    habitat: '温带海岸、内陆群山与火山星',
    summary: '孤立直刺云霄的陡峭望潮孤峰，在晨雾与云海间格外险峻。',
    hint: '前往 0001 海岸或山地（V07 / V09）及火山星（V16）远景观察。',
    accent: '#8ca1b8',
    scanRadius: 240,
    presetId: 'V07',
  },
  karst: {
    habitat: '温带山岳内陆',
    summary: '层峦叠嶂、苍翠笼罩的青岚喀斯特峰林，在空气透视中绘出新海诚式远山画卷。',
    hint: '前往 0001 温带山地内陆（V09）高空或山脊线眺望天际线。',
    accent: '#64a89e',
    scanRadius: 280,
    presetId: 'V09',
  },
  bluff: {
    habitat: '温带海岸与高地断层',
    summary: '垂直劈落、泛着苍白钙质岩光的白垩断崖，将碧海与青坡硬朗切分。',
    hint: '在 0001 海岸线（V07）或山地边缘（V09）中空飞行观测。',
    accent: '#d6dce3',
    scanRadius: 250,
    presetId: 'V07',
  },
  fin: {
    habitat: '温带山地与荒漠戈壁',
    summary: '随地层倾斜翘起如巨兽背鳍的斜脊页岩，在斜阳下投出锐利长影。',
    hint: '前往 0001 山岳内陆（V09）或荒漠红岩星（MartianCanyon）探索。',
    accent: '#b58d6b',
    scanRadius: 220,
    presetId: 'MartianCanyon',
  },
  hoodoo: {
    habitat: '荒漠戈壁与红岩峡谷',
    summary: '硬软岩层经亿万年风沙差异磨蚀残留的风蚀石林石柱群。',
    hint: '前往「荒漠红岩 · 雅丹赤峡（MartianCanyon）」或 0001 荒漠（V10）观察。',
    accent: '#d98757',
    scanRadius: 220,
    presetId: 'MartianCanyon',
  },
  mushroom: {
    habitat: '荒漠红岩风蚀区',
    summary: '底部纤细而顶盖宽厚的风帽石奇观，精准记录了近地风沙的最大磨蚀高度。',
    hint: '在「荒漠红岩 · 雅丹赤峡（MartianCanyon）」或 0001 荒漠（V10）低空寻找。',
    accent: '#cc7a4e',
    scanRadius: 200,
    presetId: 'MartianCanyon',
  },
  mesa: {
    habitat: '荒漠红岩高原',
    summary: '顶部如刀削般平坦、四壁陡峭赤红的落日台地，在暮光下燃烧着暖赭金辉。',
    hint: '前往「荒漠红岩 · 雅丹赤峡（MartianCanyon）」中远景飞行观测。',
    accent: '#e07246',
    scanRadius: 270,
    presetId: 'MartianCanyon',
  },
  spire: {
    habitat: '温带海岸与火山海湾',
    summary: '矗立于浪涛外侧的双帆海蚀柱，历经风浪洗礼却依然相守望海。',
    hint: '在 0001 海岸线（V07）或火山星（V16）沿海低空搜索。',
    accent: '#7ea2b8',
    scanRadius: 230,
    presetId: 'V07',
  },
  bridge: {
    habitat: '荒漠红岩峡谷带',
    summary: '凌空飞架于两座红岩峭壁间的赤砂天然桥，风沙穿过桥洞发出苍凉呼啸。',
    hint: '前往「荒漠红岩 · 雅丹赤峡（MartianCanyon）」或 0001 荒漠（V10）探索。',
    accent: '#d47048',
    scanRadius: 240,
    presetId: 'MartianCanyon',
  },
  'sea-arch': {
    habitat: '温带海岸线',
    summary: '海浪日夜冲刷礁岬凿通的潮声穿海拱，拱门之下海天相接。',
    hint: '前往 0001 海岸线（V07 / V08）沿外海岬角飞行即可远望。',
    accent: '#6daec4',
    scanRadius: 240,
    presetId: 'V07',
  },
  grotto: {
    habitat: '温带海岸礁崖',
    summary: '开口临海的幽蓝海蚀窟，阳光自水面反射入洞壁，映出梦幻水波光纹。',
    hint: '在 0001 海岸线（V07）贴海面低空飞行探寻。',
    accent: '#4da0c9',
    scanRadius: 230,
    presetId: 'V07',
  },
  cavern: {
    habitat: '温带喀斯特山地与荒漠岩区',
    summary: '内悬千姿百态钟乳石与石笋的巨大洞厅遗迹，见证漫长地质水文变迁。',
    hint: '前往 0001 内陆山地（V09）或荒漠岩区（MartianCanyon）探索。',
    accent: '#9ca8b8',
    scanRadius: 250,
    presetId: 'V09',
  },
  caldera: {
    habitat: '火山星活跃地质带',
    summary: '直径近两百米的环形破火山口，岩壁陡峻、深处隐现炽烈地热余晖。',
    hint: '前往火山星 0002（V16）高空或中空巡航即可俯瞰完整火山口。',
    accent: '#eb5e34',
    scanRadius: 280,
    presetId: 'V16',
  },

  // ── 林下微生态（21） ────────────────────────────────────────────────────────
  ambercap: {
    habitat: '温带阔叶混交林腐殖层',
    summary: '菌盖透着温润蜜糖光泽的小巧伞菌群，常围聚在潮湿树根与枯枝旁。',
    hint: '在 0001 阔叶林地（V09）步行贴近地面探索。',
    accent: '#f0b354',
    scanRadius: 22,
    presetId: 'V09',
  },
  chanterelle: {
    habitat: '温带针叶与阔叶林荫下',
    summary: '漏斗状金黄褶皱菌盖散发微弱果香的鸡油菌丛，偏好苔藓湿润林地。',
    hint: '前往 0001 森林地表（V09）漫步寻找林下金色小伞。',
    accent: '#f5c742',
    scanRadius: 22,
    presetId: 'V09',
  },
  inkcap: {
    habitat: '温带潮湿林地落叶层',
    summary: '纤细高挑、边缘缀有褶皱蕾丝裙边的长裙墨伞菌，朝生暮化灵动脆美。',
    hint: '在 0001 阔叶林（V09）阴湿林地近地面观察。',
    accent: '#c2cbd6',
    scanRadius: 22,
    presetId: 'V09',
  },
  lilac: {
    habitat: '温带阔叶林苔藓地被',
    summary: '通体呈淡雅紫罗兰色调的林下小菇，在幽绿苔原间格外清雅。',
    hint: '前往 0001 温带阔叶林（V09）苔藓旁步行寻找。',
    accent: '#b487f5',
    scanRadius: 22,
    presetId: 'V09',
  },
  brackets: {
    habitat: '温带森林枯干与树桩表面',
    summary: '如波浪扇片般层层叠叠长在枯木上的云芝真菌，纹路呈精细同心环带。',
    hint: '在 0001 森林（V09）倾倒枯木或树干基部观察。',
    accent: '#c9a679',
    scanRadius: 24,
    presetId: 'V09',
  },
  hollow: {
    habitat: '温带阔叶老林地面',
    summary: '内部中空、外壁缠满丝绒青苔的古树桩，常作为小型林兽与真菌的微型居所。',
    hint: '前往 0001 阔叶混交林（V09）步行探索。',
    accent: '#639458',
    scanRadius: 30,
    presetId: 'V09',
  },
  buttress: {
    habitat: '温带阔叶老林与大树基部',
    summary: '如翼板般向四周延展稳固巨树重心的板根群，夹角间常汇集丰厚落叶。',
    hint: '在 0001 阔叶混交林（V09）巨木林下步行观察。',
    accent: '#826b54',
    scanRadius: 34,
    presetId: 'V09',
  },
  snag: {
    habitat: '温带高山与阔叶林间',
    summary: '历经雷火洗礼仍挺立林间的苍白枯树干，成为啄木鸟与藤蔓攀附的天然柱标。',
    hint: '前往 0001 温带森林（V09）林冠间隙观察。',
    accent: '#a89f94',
    scanRadius: 42,
    presetId: 'V09',
  },
  kindling: {
    habitat: '温带森林林下地表',
    summary: '经林风折断散落于苔草间的细枝堆，悄悄归还森林养分循环。',
    hint: '在 0001 温带森林（V09）林间步行观察地面。',
    accent: '#9c7c5c',
    scanRadius: 24,
    presetId: 'V09',
  },
  'moss-bed': {
    habitat: '温带潮湿林地地面',
    summary: '如星芒般辐射铺展的绒厚苔藓垫，踩上去仿佛铺设着柔软翡翠绒毯。',
    hint: '前往 0001 温带森林（V09）树荫下低头观察。',
    accent: '#5ebf68',
    scanRadius: 24,
    presetId: 'V09',
  },
  acorns: {
    habitat: '温带阔叶林落叶层',
    summary: '带着粗糙毛绒壳斗坠落在林下泥土上的饱满橡实，等待来年萌发新林。',
    hint: '在 0001 阔叶林（V09）近地面仔细观察落叶隙间。',
    accent: '#a87644',
    scanRadius: 20,
    presetId: 'V09',
  },
  cones: {
    habitat: '温带针叶林地面',
    summary: '鳞片随空气湿度悄然开合的松果集群，静静躺卧在松针与苔藓之间。',
    hint: '在 0001 针叶或阔叶混交林（V09）松树下步行寻找。',
    accent: '#8f6540',
    scanRadius: 20,
    presetId: 'V09',
  },
  fiddlehead: {
    habitat: '温带湿润林荫下',
    summary: '顶端依然盘卷如小提琴琴头的幼嫩蕨芽，正积蓄春意缓缓舒展。',
    hint: '前往 0001 温带森林（V09）蕨类丛中近距离观察。',
    accent: '#7ad468',
    scanRadius: 24,
    presetId: 'V09',
  },
  maidenhair: {
    habitat: '温带林间阴湿岩壁旁',
    summary: '乌亮纤细茎干上排布着扇形嫩绿小叶的铁线蕨，轻盈如林间绿雾。',
    hint: '在 0001 阔叶林（V09）溪畔与苔石边步行寻找。',
    accent: '#63cf77',
    scanRadius: 24,
    presetId: 'V09',
  },
  clover: {
    habitat: '温带林缘与草坡地表',
    summary: '三枚心形嫩叶并蒂舒展的林间酢浆草，晨露未晞时叶面微挂银珠。',
    hint: '前往 0001 温带花坡或林地（V07 / V09）贴近地面观察。',
    accent: '#78db6b',
    scanRadius: 22,
    presetId: 'V09',
  },
  ivy: {
    habitat: '温带阔叶林巨木树干',
    summary: '沿树皮螺旋向上攀缘的常春藤蔓，用四季常青的叶片为老树披上绿袍。',
    hint: '在 0001 阔叶混交林（V09）乔木躯干附近观察。',
    accent: '#4aa863',
    scanRadius: 28,
    presetId: 'V09',
  },
  wisteria: {
    habitat: '温带阔叶林缘阳光带',
    summary: '垂挂出层层淡紫瀑布花穗的藤萝花帘，在林隙光束里宛如紫色垂幕。',
    hint: '前往 0001 阔叶林区（V09）寻找林缘垂落的花瀑。',
    accent: '#b78ef7',
    scanRadius: 30,
    presetId: 'V09',
  },
  bamboo: {
    habitat: '温带高湿山坡林谷',
    summary: '青翠修直、节节分明的竹影小径，海风吹过时竹叶沙沙轻鸣。',
    hint: '前往 0001 湿润阔叶山林高坡（V09）低空探索。',
    accent: '#69c977',
    scanRadius: 44,
    presetId: 'V09',
  },
  berries: {
    habitat: '温带林缘灌丛',
    summary: '绿叶掩映间缀满宝石红果实的野生莓丛，为林间飞鸟提供甘甜食源。',
    hint: '在 0001 温带森林（V09）灌木丛中步行寻找。',
    accent: '#e84d6f',
    scanRadius: 26,
    presetId: 'V09',
  },
  bells: {
    habitat: '温带阔叶林下与花坡',
    summary: '成片铺绽出湛蓝小铃铛花朵的蓝铃花径，将幽静林地染作淡蓝花海。',
    hint: '前往 0001 温带花坡或阔叶林（V07 / V09）低飞观察。',
    accent: '#6fa6ff',
    scanRadius: 26,
    presetId: 'V09',
  },
  lily: {
    habitat: '温带林缘阳光草坡',
    summary: '花瓣向后反卷、如橙红星火绽放的橙星卷丹，热烈地点亮绿茵林缘。',
    hint: '在 0001 温带花坡或林缘空地（V07 / V09）步行观察。',
    accent: '#ff8547',
    scanRadius: 26,
    presetId: 'V09',
  },
};

function buildAtlasCodexEntries(): FullCodexEntry[] {
  const entries: FullCodexEntry[] = [];
  const seen = new Set<string>();

  // 1. 19 款 Pilot 基础生态（保持与 pilotCatalog.ts 首次出现顺序一致）
  for (const asset of PILOT_ASSETS) {
    if (seen.has(asset.id)) continue;
    seen.add(asset.id);
    const spec = PILOT_META[asset.id];
    if (!spec) {
      throw new Error(`Missing PILOT_META for pilot id: ${asset.id}`);
    }
    entries.push({
      id: asset.id,
      label: spec.label,
      category: spec.category,
      habitat: spec.habitat,
      summary: spec.summary,
      hint: spec.hint,
      accent: spec.accent,
      scanRadius: spec.scanRadius,
      presetId: spec.presetId,
      recommendedPreset: spec.presetId,
      source: 'pilot',
    });
  }

  // 2. 94 款 S-Atlas 扩展物种（严格对齐 ATLAS_SPECIES_META）
  for (const meta of ATLAS_SPECIES_META) {
    if (seen.has(meta.id)) continue;
    seen.add(meta.id);
    const spec = ATLAS_META[meta.id];
    if (!spec) {
      throw new Error(`Missing ATLAS_META for atlas id: ${meta.id}`);
    }
    entries.push({
      id: meta.id,
      label: spec.label ?? meta.label,
      category: spec.category ?? meta.group,
      habitat: spec.habitat,
      summary: spec.summary,
      hint: spec.hint,
      accent: spec.accent,
      scanRadius: spec.scanRadius,
      presetId: spec.presetId,
      recommendedPreset: spec.presetId,
      source: 'atlas',
    });
  }

  return entries;
}

function adaptWildsEntry(entry: CodexEntry): FullCodexEntry {
  return {
    id: entry.id,
    label: entry.label,
    category: entry.category,
    habitat: entry.habitat,
    summary: entry.summary,
    hint: entry.hint,
    accent: entry.accent,
    scanRadius: entry.scanRadius,
    ...(entry.recommendedPreset
      ? { presetId: entry.recommendedPreset, recommendedPreset: entry.recommendedPreset }
      : {}),
    source: 'wilds',
  };
}

/** 113 款非 Wilds 原创自然与奇观编目（19 Pilot + 94 S-Atlas）。 */
export const ATLAS_CODEX_ENTRIES: readonly FullCodexEntry[] = buildAtlasCodexEntries();

export const ATLAS_CODEX_BY_ID: ReadonlyMap<string, FullCodexEntry> = new Map(
  ATLAS_CODEX_ENTRIES.map((e) => [e.id, e]),
);

/** 189 款全宇宙自然图鉴总目录（76 Wilds + 113 Pilot/S-Atlas）。 */
export const FULL_CODEX_ENTRIES: readonly FullCodexEntry[] = [
  ...CODEX_ENTRIES.map(adaptWildsEntry),
  ...ATLAS_CODEX_ENTRIES,
];

export const FULL_CODEX_BY_ID: ReadonlyMap<string, FullCodexEntry> = new Map(
  FULL_CODEX_ENTRIES.map((e) => [e.id, e]),
);

export interface FullCodexCategoryProgress {
  readonly unlocked: number;
  readonly total: number;
}

export interface FullCodexSnapshot {
  readonly unlockedCount: number;
  readonly totalCount: number;
  readonly progressPercent: number;
  readonly wildsUnlockedCount: number;
  readonly wildsTotalCount: number;
  readonly atlasUnlockedCount: number;
  readonly atlasTotalCount: number;
  readonly byCategory: Readonly<Record<FullCodexCategory, FullCodexCategoryProgress>>;
  readonly unlockedIds: readonly string[];
  readonly records: Readonly<Record<string, Readonly<CodexDiscoveryRecord>>>;
}

const LEGACY_WILDS_STORAGE_KEY = 'universe-explorer:codex:v1';
const FULL_STORAGE_KEY = 'universe-explorer:codex:full:v1';
const MAX_STORED_THUMBNAILS = 24;

/**
 * 189 款全宇宙自然图鉴状态管理器。
 *
 * - 统一按 ID 观测与收录 76 Wilds + 113 Pilot/S-Atlas 全部 189 款词条；
 * - 持久化兼容既有 `universe-explorer:codex:v1`（自动吸收旧 Wilds 存档并回写 Wilds 子集），
 *   同时将完整 189 款进度保存至 `universe-explorer:codex:full:v1`；
 * - 在无 localStorage 的 Node 单测或隐私模式下安全降级，不抛异常。
 */
function isFiniteVec3Tuple(raw: unknown): raw is readonly [number, number, number] {
  return (
    Array.isArray(raw) &&
    raw.length === 3 &&
    typeof raw[0] === 'number' &&
    typeof raw[1] === 'number' &&
    typeof raw[2] === 'number' &&
    Number.isFinite(raw[0]) &&
    Number.isFinite(raw[1]) &&
    Number.isFinite(raw[2])
  );
}

function applyCodexContext(
  record: CodexDiscoveryRecord,
  context: CodexObservationContext | undefined,
  overwritePose: boolean,
): boolean {
  if (!context) return false;
  let changed = false;
  if (context.bodyId && (overwritePose || !record.firstBodyId)) {
    record.firstBodyId = context.bodyId;
    changed = true;
  }
  if (context.starId && (overwritePose || !record.firstStarId)) {
    record.firstStarId = context.starId;
    changed = true;
  }
  if (context.seed !== undefined && Number.isFinite(context.seed) && (overwritePose || record.firstSeed === undefined)) {
    record.firstSeed = Math.round(context.seed);
    changed = true;
  }
  if (context.position && (overwritePose || !record.firstPosition)) {
    record.firstPosition = [context.position[0], context.position[1], context.position[2]];
    changed = true;
  }
  if (context.forward && (overwritePose || !record.firstForward)) {
    record.firstForward = [context.forward[0], context.forward[1], context.forward[2]];
    changed = true;
  }
  if (context.up && (overwritePose || !record.firstUp)) {
    record.firstUp = [context.up[0], context.up[1], context.up[2]];
    changed = true;
  }
  if (context.simTime !== undefined && Number.isFinite(context.simTime) && (overwritePose || record.firstSimTime === undefined)) {
    record.firstSimTime = context.simTime;
    changed = true;
  }
  if (
    (context.flightMode === 'fly' || context.flightMode === 'walk' || context.flightMode === 'swim') &&
    (overwritePose || record.firstFlightMode === undefined)
  ) {
    record.firstFlightMode = context.flightMode;
    changed = true;
  }
  if (context.zoom !== undefined && Number.isFinite(context.zoom) && (overwritePose || record.firstZoom === undefined)) {
    record.firstZoom = Math.max(1, Math.min(10, context.zoom));
    changed = true;
  }
  if (context.fovDeg !== undefined && Number.isFinite(context.fovDeg) && (overwritePose || record.firstFovDeg === undefined)) {
    record.firstFovDeg = Math.max(10, Math.min(120, context.fovDeg));
    changed = true;
  }
  if (context.bookmarkId && (overwritePose || !record.bookmarkId)) {
    record.bookmarkId = context.bookmarkId;
    changed = true;
  }
  return changed;
}

export class FullCodexStore {
  private readonly records = new Map<string, CodexDiscoveryRecord>();
  private readonly persist: boolean;
  private lastScanCount = 0;

  constructor(persist = true) {
    this.persist = persist;
    if (persist) this.loadFromStorage();
  }

  observe(
    samples: readonly CodexObservation[],
    bodyName: string,
    mode: 'proximity' | 'scan' = 'proximity',
    thumbnailDataUrl?: string,
    context?: CodexObservationContext,
  ): FullCodexEntry[] {
    const mult = mode === 'scan' ? 1.85 : 1.0;
    const newlyUnlocked: FullCodexEntry[] = [];
    let dirty = false;
    let thumbCount = 0;
    if (thumbnailDataUrl) {
      for (const r of this.records.values()) if (r.thumbnailDataUrl) thumbCount++;
    }

    // 防止广域扫描将同一张远景缩略图复制到 20+ 条目：仅选距相机最近的 1 条待配图条目挂载环境照
    let ambientThumbTargetId: string | null = null;
    if (thumbnailDataUrl && thumbCount < MAX_STORED_THUMBNAILS) {
      let bestDist = Infinity;
      for (const s of samples) {
        const entry = FULL_CODEX_BY_ID.get(s.id);
        if (!entry || s.distance > entry.scanRadius * mult) continue;
        const existing = this.records.get(entry.id);
        if (existing?.thumbnailDataUrl) continue;
        if (s.distance < bestDist) {
          bestDist = s.distance;
          ambientThumbTargetId = entry.id;
        }
      }
    }

    for (const s of samples) {
      const entry = FULL_CODEX_BY_ID.get(s.id);
      if (entry === undefined) continue;
      if (s.distance > entry.scanRadius * mult) continue;

      const existing = this.records.get(entry.id);
      if (existing === undefined) {
        const record: CodexDiscoveryRecord = {
          id: entry.id,
          firstBody: bodyName,
          firstSeenAt: Date.now(),
          count: 1,
        };
        applyCodexContext(record, context, true);
        if (thumbnailDataUrl && entry.id === ambientThumbTargetId && thumbCount < MAX_STORED_THUMBNAILS) {
          record.thumbnailDataUrl = thumbnailDataUrl;
          record.photoKind = context?.photoKind ?? 'ambient';
          thumbCount++;
        }
        this.records.set(entry.id, record);
        newlyUnlocked.push(entry);
        dirty = true;
      } else {
        if (applyCodexContext(existing, context, false)) dirty = true;
        if (
          thumbnailDataUrl &&
          !existing.thumbnailDataUrl &&
          entry.id === ambientThumbTargetId &&
          thumbCount < MAX_STORED_THUMBNAILS
        ) {
          existing.thumbnailDataUrl = thumbnailDataUrl;
          existing.photoKind = context?.photoKind ?? 'ambient';
          thumbCount++;
          dirty = true;
        }
        if (mode === 'scan') {
          existing.count++;
          dirty = true;
        }
      }
    }

    if (mode === 'scan') this.lastScanCount++;
    if (dirty && this.persist) this.saveToStorage();
    return newlyUnlocked;
  }

  /** 精察特写收录：升级/写入特写缩略图并更新精确回访坐标。 */
  recordCloseup(
    entryId: string,
    bodyName: string,
    thumbnailDataUrl: string | undefined,
    context: CodexObservationContext,
  ): { entry: FullCodexEntry; isNew: boolean } | null {
    const entry = FULL_CODEX_BY_ID.get(entryId);
    if (!entry) return null;

    const validThumb =
      typeof thumbnailDataUrl === 'string' && thumbnailDataUrl.startsWith('data:image/')
        ? thumbnailDataUrl
        : undefined;

    const existing = this.records.get(entry.id);
    if (existing === undefined) {
      const record: CodexDiscoveryRecord = {
        id: entry.id,
        firstBody: bodyName,
        firstSeenAt: Date.now(),
        count: 1,
      };
      applyCodexContext(record, context, true);
      if (validThumb) {
        record.thumbnailDataUrl = validThumb;
        record.photoKind = 'closeup';
      }
      this.records.set(entry.id, record);
      if (this.persist) this.saveToStorage();
      return { entry, isNew: true };
    }

    existing.count++;
    applyCodexContext(existing, context, true);
    if (validThumb) {
      existing.thumbnailDataUrl = validThumb;
      existing.photoKind = 'closeup';
    }
    if (this.persist) this.saveToStorage();
    return { entry, isNew: false };
  }

  isUnlocked(id: string): boolean {
    return this.records.has(id);
  }

  getRecord(id: string): Readonly<CodexDiscoveryRecord> | undefined {
    return this.records.get(id);
  }

  get scanCount(): number {
    return this.lastScanCount;
  }

  clearProgress(): void {
    this.records.clear();
    if (this.persist) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(FULL_STORAGE_KEY);
          localStorage.removeItem(LEGACY_WILDS_STORAGE_KEY);
        }
      } catch {
        // 忽略存储限制
      }
    }
  }

  snapshot(): FullCodexSnapshot {
    const byCategory: Record<FullCodexCategory, { unlocked: number; total: number }> = {
      ocean: { unlocked: 0, total: 0 },
      flight: { unlocked: 0, total: 0 },
      geo: { unlocked: 0, total: 0 },
      flora: { unlocked: 0, total: 0 },
      summer: { unlocked: 0, total: 0 },
      trees: { unlocked: 0, total: 0 },
      forest: { unlocked: 0, total: 0 },
      shore: { unlocked: 0, total: 0 },
      reef: { unlocked: 0, total: 0 },
      land: { unlocked: 0, total: 0 },
    };

    const unlockedIds: string[] = [];
    let wildsUnlockedCount = 0;
    let atlasUnlockedCount = 0;

    for (const entry of FULL_CODEX_ENTRIES) {
      const bucket = byCategory[entry.category];
      bucket.total++;
      if (this.records.has(entry.id)) {
        bucket.unlocked++;
        unlockedIds.push(entry.id);
        if (entry.source === 'wilds') wildsUnlockedCount++;
        else atlasUnlockedCount++;
      }
    }

    const totalCount = FULL_CODEX_ENTRIES.length;
    const unlockedCount = unlockedIds.length;
    const recordsObj: Record<string, Readonly<CodexDiscoveryRecord>> = {};
    for (const [k, v] of this.records) recordsObj[k] = { ...v };

    return {
      unlockedCount,
      totalCount,
      progressPercent: totalCount > 0 ? Math.round((unlockedCount / totalCount) * 1000) / 10 : 0,
      wildsUnlockedCount,
      wildsTotalCount: CODEX_ENTRIES.length,
      atlasUnlockedCount,
      atlasTotalCount: ATLAS_CODEX_ENTRIES.length,
      byCategory,
      unlockedIds,
      records: recordsObj,
    };
  }

  private mergeStoredArray(raw: string | null): void {
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (
        typeof item !== 'object' ||
        item === null ||
        typeof (item as { id?: unknown }).id !== 'string'
      ) {
        continue;
      }
      const id = (item as { id: string }).id;
      if (!FULL_CODEX_BY_ID.has(id)) continue;

      const rec = item as {
        id: string;
        firstBody?: unknown;
        firstSeenAt?: unknown;
        count?: unknown;
        thumbnailDataUrl?: unknown;
        photoKind?: unknown;
        firstBodyId?: unknown;
        firstStarId?: unknown;
        firstSeed?: unknown;
        firstPosition?: unknown;
        firstForward?: unknown;
        firstUp?: unknown;
        firstSimTime?: unknown;
        firstFlightMode?: unknown;
        firstZoom?: unknown;
        firstFovDeg?: unknown;
        bookmarkId?: unknown;
      };
      const firstBody = typeof rec.firstBody === 'string' ? rec.firstBody : '未知天体';
      const firstSeenAt = typeof rec.firstSeenAt === 'number' && Number.isFinite(rec.firstSeenAt)
        ? rec.firstSeenAt
        : Date.now();
      const count = typeof rec.count === 'number' && rec.count > 0 ? Math.floor(rec.count) : 1;
      const thumb = typeof rec.thumbnailDataUrl === 'string' && rec.thumbnailDataUrl.startsWith('data:image/')
        ? rec.thumbnailDataUrl
        : undefined;
      const photoKind = rec.photoKind === 'closeup' || rec.photoKind === 'ambient' ? rec.photoKind : undefined;
      const ctx: CodexObservationContext = {
        ...(typeof rec.firstBodyId === 'string' && rec.firstBodyId.length > 0 ? { bodyId: rec.firstBodyId } : {}),
        ...(typeof rec.firstStarId === 'string' && rec.firstStarId.length > 0 ? { starId: rec.firstStarId } : {}),
        ...(typeof rec.firstSeed === 'number' && Number.isFinite(rec.firstSeed) ? { seed: Math.round(rec.firstSeed) } : {}),
        ...(isFiniteVec3Tuple(rec.firstPosition) ? { position: rec.firstPosition } : {}),
        ...(isFiniteVec3Tuple(rec.firstForward) ? { forward: rec.firstForward } : {}),
        ...(isFiniteVec3Tuple(rec.firstUp) ? { up: rec.firstUp } : {}),
        ...(typeof rec.firstSimTime === 'number' && Number.isFinite(rec.firstSimTime) ? { simTime: rec.firstSimTime } : {}),
        ...(rec.firstFlightMode === 'fly' || rec.firstFlightMode === 'walk' || rec.firstFlightMode === 'swim'
          ? { flightMode: rec.firstFlightMode } : {}),
        ...(typeof rec.firstZoom === 'number' && Number.isFinite(rec.firstZoom) ? { zoom: rec.firstZoom } : {}),
        ...(typeof rec.firstFovDeg === 'number' && Number.isFinite(rec.firstFovDeg) ? { fovDeg: rec.firstFovDeg } : {}),
        ...(typeof rec.bookmarkId === 'string' && rec.bookmarkId.length > 0 ? { bookmarkId: rec.bookmarkId } : {}),
      };

      const prev = this.records.get(id);
      if (prev === undefined) {
        const nextRec: CodexDiscoveryRecord = { id, firstBody, firstSeenAt, count };
        if (thumb) nextRec.thumbnailDataUrl = thumb;
        if (photoKind) nextRec.photoKind = photoKind;
        applyCodexContext(nextRec, ctx, true);
        this.records.set(id, nextRec);
      } else {
        const preferIncomingCloseup = photoKind === 'closeup' && prev.photoKind !== 'closeup' && !!thumb;
        const mergedThumb = preferIncomingCloseup ? thumb : (prev.thumbnailDataUrl ?? thumb);
        const mergedKind = preferIncomingCloseup ? 'closeup' : (prev.photoKind ?? photoKind);
        const nextRec: CodexDiscoveryRecord = {
          ...prev,
          id,
          firstBody: prev.firstSeenAt <= firstSeenAt ? prev.firstBody : firstBody,
          firstSeenAt: Math.min(prev.firstSeenAt, firstSeenAt),
          count: Math.max(prev.count, count),
        };
        if (mergedThumb) nextRec.thumbnailDataUrl = mergedThumb;
        if (mergedKind) nextRec.photoKind = mergedKind;
        applyCodexContext(nextRec, ctx, preferIncomingCloseup);
        this.records.set(id, nextRec);
      }
    }
  }

  private loadFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      this.mergeStoredArray(localStorage.getItem(LEGACY_WILDS_STORAGE_KEY));
      this.mergeStoredArray(localStorage.getItem(FULL_STORAGE_KEY));
    } catch {
      // 损坏或无权限时静默忽略
    }
  }

  private saveToStorage(): void {
    if (typeof localStorage === 'undefined') return;
    const allValues = [...this.records.values()];
    const wildsValues = allValues
      .filter((r) => CODEX_BY_ID.has(r.id))
      .map(({ id, firstBody, firstSeenAt, count }) => ({ id, firstBody, firstSeenAt, count }));
    try {
      localStorage.setItem(FULL_STORAGE_KEY, JSON.stringify(allValues));
      localStorage.setItem(LEGACY_WILDS_STORAGE_KEY, JSON.stringify(wildsValues));
    } catch {
      // 配额满时剥离缩略图，保留图鉴进度与回访坐标
      try {
        const stripped = allValues.map(({ thumbnailDataUrl: _t, ...rest }) => rest);
        localStorage.setItem(FULL_STORAGE_KEY, JSON.stringify(stripped));
        localStorage.setItem(LEGACY_WILDS_STORAGE_KEY, JSON.stringify(wildsValues));
      } catch {
        // 隐私模式静默忽略
      }
    }
  }
}
