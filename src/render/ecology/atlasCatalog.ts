/**
 * 全量原创扩展资产白名单目录（94 物种、216 个原始 LOD GLB）。
 *
 * 覆盖此前未接入主线的全部资产：
 *   - models/：4 种温带树 -2/-3 形态变体（8 款）+ 海岸地标（cliff/drift/gate，3 款）
 *   - atlas/models/：5 款特色明星树（sakura/willow/banyan/flame/palm）、30 款海底珊瑚礁与热泉、
 *     15 款山海奇观地貌、21 款林下微生态、12 款潮间带与海岸生态
 * 与 pilotCatalog.ts（19 款 / 42 GLB）+ wilds（76 款 / 167 GLB）合计 189 款 / 425 GLB，
 * 严格使用 Vite ?url 显式静态导入，原始 GLB 只读且按需懒加载。
 */
import a_pine_2_L0 from '../../../experiments/coastal-models/models/pine-2-L0.glb?url';
import a_pine_2_L1 from '../../../experiments/coastal-models/models/pine-2-L1.glb?url';
import a_pine_2_L2 from '../../../experiments/coastal-models/models/pine-2-L2.glb?url';
import a_pine_3_L0 from '../../../experiments/coastal-models/models/pine-3-L0.glb?url';
import a_pine_3_L1 from '../../../experiments/coastal-models/models/pine-3-L1.glb?url';
import a_pine_3_L2 from '../../../experiments/coastal-models/models/pine-3-L2.glb?url';
import a_bay_2_L0 from '../../../experiments/coastal-models/models/bay-2-L0.glb?url';
import a_bay_2_L1 from '../../../experiments/coastal-models/models/bay-2-L1.glb?url';
import a_bay_2_L2 from '../../../experiments/coastal-models/models/bay-2-L2.glb?url';
import a_bay_3_L0 from '../../../experiments/coastal-models/models/bay-3-L0.glb?url';
import a_bay_3_L1 from '../../../experiments/coastal-models/models/bay-3-L1.glb?url';
import a_bay_3_L2 from '../../../experiments/coastal-models/models/bay-3-L2.glb?url';
import a_birch_2_L0 from '../../../experiments/coastal-models/models/birch-2-L0.glb?url';
import a_birch_2_L1 from '../../../experiments/coastal-models/models/birch-2-L1.glb?url';
import a_birch_2_L2 from '../../../experiments/coastal-models/models/birch-2-L2.glb?url';
import a_birch_3_L0 from '../../../experiments/coastal-models/models/birch-3-L0.glb?url';
import a_birch_3_L1 from '../../../experiments/coastal-models/models/birch-3-L1.glb?url';
import a_birch_3_L2 from '../../../experiments/coastal-models/models/birch-3-L2.glb?url';
import a_fir_2_L0 from '../../../experiments/coastal-models/models/fir-2-L0.glb?url';
import a_fir_2_L1 from '../../../experiments/coastal-models/models/fir-2-L1.glb?url';
import a_fir_2_L2 from '../../../experiments/coastal-models/models/fir-2-L2.glb?url';
import a_fir_3_L0 from '../../../experiments/coastal-models/models/fir-3-L0.glb?url';
import a_fir_3_L1 from '../../../experiments/coastal-models/models/fir-3-L1.glb?url';
import a_fir_3_L2 from '../../../experiments/coastal-models/models/fir-3-L2.glb?url';
import a_cliff_L0 from '../../../experiments/coastal-models/models/cliff-L0.glb?url';
import a_cliff_L1 from '../../../experiments/coastal-models/models/cliff-L1.glb?url';
import a_drift_L0 from '../../../experiments/coastal-models/models/drift-L0.glb?url';
import a_drift_L1 from '../../../experiments/coastal-models/models/drift-L1.glb?url';
import a_gate_L0 from '../../../experiments/coastal-models/models/gate-L0.glb?url';
import a_gate_L1 from '../../../experiments/coastal-models/models/gate-L1.glb?url';
import a_staghorn_L0 from '../../../experiments/coastal-models/atlas/models/staghorn-L0.glb?url';
import a_staghorn_L1 from '../../../experiments/coastal-models/atlas/models/staghorn-L1.glb?url';
import a_pocillopora_L0 from '../../../experiments/coastal-models/atlas/models/pocillopora-L0.glb?url';
import a_pocillopora_L1 from '../../../experiments/coastal-models/atlas/models/pocillopora-L1.glb?url';
import a_seafan_L0 from '../../../experiments/coastal-models/atlas/models/seafan-L0.glb?url';
import a_seafan_L1 from '../../../experiments/coastal-models/atlas/models/seafan-L1.glb?url';
import a_goldwhip_L0 from '../../../experiments/coastal-models/atlas/models/goldwhip-L0.glb?url';
import a_goldwhip_L1 from '../../../experiments/coastal-models/atlas/models/goldwhip-L1.glb?url';
import a_table_L0 from '../../../experiments/coastal-models/atlas/models/table-L0.glb?url';
import a_table_L1 from '../../../experiments/coastal-models/atlas/models/table-L1.glb?url';
import a_lettuce_L0 from '../../../experiments/coastal-models/atlas/models/lettuce-L0.glb?url';
import a_lettuce_L1 from '../../../experiments/coastal-models/atlas/models/lettuce-L1.glb?url';
import a_discs_L0 from '../../../experiments/coastal-models/atlas/models/discs-L0.glb?url';
import a_discs_L1 from '../../../experiments/coastal-models/atlas/models/discs-L1.glb?url';
import a_brain_L0 from '../../../experiments/coastal-models/atlas/models/brain-L0.glb?url';
import a_brain_L1 from '../../../experiments/coastal-models/atlas/models/brain-L1.glb?url';
import a_starpolyps_L0 from '../../../experiments/coastal-models/atlas/models/starpolyps-L0.glb?url';
import a_starpolyps_L1 from '../../../experiments/coastal-models/atlas/models/starpolyps-L1.glb?url';
import a_bubble_L0 from '../../../experiments/coastal-models/atlas/models/bubble-L0.glb?url';
import a_bubble_L1 from '../../../experiments/coastal-models/atlas/models/bubble-L1.glb?url';
import a_barrel_L0 from '../../../experiments/coastal-models/atlas/models/barrel-L0.glb?url';
import a_barrel_L1 from '../../../experiments/coastal-models/atlas/models/barrel-L1.glb?url';
import a_pipes_L0 from '../../../experiments/coastal-models/atlas/models/pipes-L0.glb?url';
import a_pipes_L1 from '../../../experiments/coastal-models/atlas/models/pipes-L1.glb?url';
import a_cup_L0 from '../../../experiments/coastal-models/atlas/models/cup-L0.glb?url';
import a_cup_L1 from '../../../experiments/coastal-models/atlas/models/cup-L1.glb?url';
import a_rose_L0 from '../../../experiments/coastal-models/atlas/models/rose-L0.glb?url';
import a_rose_L1 from '../../../experiments/coastal-models/atlas/models/rose-L1.glb?url';
import a_jade_L0 from '../../../experiments/coastal-models/atlas/models/jade-L0.glb?url';
import a_jade_L1 from '../../../experiments/coastal-models/atlas/models/jade-L1.glb?url';
import a_plume_L0 from '../../../experiments/coastal-models/atlas/models/plume-L0.glb?url';
import a_plume_L1 from '../../../experiments/coastal-models/atlas/models/plume-L1.glb?url';
import a_clam_L0 from '../../../experiments/coastal-models/atlas/models/clam-L0.glb?url';
import a_clam_L1 from '../../../experiments/coastal-models/atlas/models/clam-L1.glb?url';
import a_kelp_L0 from '../../../experiments/coastal-models/atlas/models/kelp-L0.glb?url';
import a_kelp_L1 from '../../../experiments/coastal-models/atlas/models/kelp-L1.glb?url';
import a_wakame_L0 from '../../../experiments/coastal-models/atlas/models/wakame-L0.glb?url';
import a_wakame_L1 from '../../../experiments/coastal-models/atlas/models/wakame-L1.glb?url';
import a_dulse_L0 from '../../../experiments/coastal-models/atlas/models/dulse-L0.glb?url';
import a_dulse_L1 from '../../../experiments/coastal-models/atlas/models/dulse-L1.glb?url';
import a_eelgrass_L0 from '../../../experiments/coastal-models/atlas/models/eelgrass-L0.glb?url';
import a_eelgrass_L1 from '../../../experiments/coastal-models/atlas/models/eelgrass-L1.glb?url';
import a_paddle_L0 from '../../../experiments/coastal-models/atlas/models/paddle-L0.glb?url';
import a_paddle_L1 from '../../../experiments/coastal-models/atlas/models/paddle-L1.glb?url';
import a_grapes_L0 from '../../../experiments/coastal-models/atlas/models/grapes-L0.glb?url';
import a_grapes_L1 from '../../../experiments/coastal-models/atlas/models/grapes-L1.glb?url';
import a_sargassum_L0 from '../../../experiments/coastal-models/atlas/models/sargassum-L0.glb?url';
import a_sargassum_L1 from '../../../experiments/coastal-models/atlas/models/sargassum-L1.glb?url';
import a_sea_lettuce_L0 from '../../../experiments/coastal-models/atlas/models/sea-lettuce-L0.glb?url';
import a_sea_lettuce_L1 from '../../../experiments/coastal-models/atlas/models/sea-lettuce-L1.glb?url';
import a_reef_shelf_L0 from '../../../experiments/coastal-models/atlas/models/reef-shelf-L0.glb?url';
import a_reef_shelf_L1 from '../../../experiments/coastal-models/atlas/models/reef-shelf-L1.glb?url';
import a_chimney_L0 from '../../../experiments/coastal-models/atlas/models/chimney-L0.glb?url';
import a_chimney_L1 from '../../../experiments/coastal-models/atlas/models/chimney-L1.glb?url';
import a_swim_through_L0 from '../../../experiments/coastal-models/atlas/models/swim-through-L0.glb?url';
import a_swim_through_L1 from '../../../experiments/coastal-models/atlas/models/swim-through-L1.glb?url';
import a_bommie_L0 from '../../../experiments/coastal-models/atlas/models/bommie-L0.glb?url';
import a_bommie_L1 from '../../../experiments/coastal-models/atlas/models/bommie-L1.glb?url';
import a_vent_L0 from '../../../experiments/coastal-models/atlas/models/vent-L0.glb?url';
import a_vent_L1 from '../../../experiments/coastal-models/atlas/models/vent-L1.glb?url';
import a_organ_L0 from '../../../experiments/coastal-models/atlas/models/organ-L0.glb?url';
import a_organ_L1 from '../../../experiments/coastal-models/atlas/models/organ-L1.glb?url';
import a_organ_L2 from '../../../experiments/coastal-models/atlas/models/organ-L2.glb?url';
import a_steps_L0 from '../../../experiments/coastal-models/atlas/models/steps-L0.glb?url';
import a_steps_L1 from '../../../experiments/coastal-models/atlas/models/steps-L1.glb?url';
import a_steps_L2 from '../../../experiments/coastal-models/atlas/models/steps-L2.glb?url';
import a_needle_L0 from '../../../experiments/coastal-models/atlas/models/needle-L0.glb?url';
import a_needle_L1 from '../../../experiments/coastal-models/atlas/models/needle-L1.glb?url';
import a_needle_L2 from '../../../experiments/coastal-models/atlas/models/needle-L2.glb?url';
import a_karst_L0 from '../../../experiments/coastal-models/atlas/models/karst-L0.glb?url';
import a_karst_L1 from '../../../experiments/coastal-models/atlas/models/karst-L1.glb?url';
import a_karst_L2 from '../../../experiments/coastal-models/atlas/models/karst-L2.glb?url';
import a_bluff_L0 from '../../../experiments/coastal-models/atlas/models/bluff-L0.glb?url';
import a_bluff_L1 from '../../../experiments/coastal-models/atlas/models/bluff-L1.glb?url';
import a_bluff_L2 from '../../../experiments/coastal-models/atlas/models/bluff-L2.glb?url';
import a_fin_L0 from '../../../experiments/coastal-models/atlas/models/fin-L0.glb?url';
import a_fin_L1 from '../../../experiments/coastal-models/atlas/models/fin-L1.glb?url';
import a_fin_L2 from '../../../experiments/coastal-models/atlas/models/fin-L2.glb?url';
import a_hoodoo_L0 from '../../../experiments/coastal-models/atlas/models/hoodoo-L0.glb?url';
import a_hoodoo_L1 from '../../../experiments/coastal-models/atlas/models/hoodoo-L1.glb?url';
import a_hoodoo_L2 from '../../../experiments/coastal-models/atlas/models/hoodoo-L2.glb?url';
import a_mushroom_L0 from '../../../experiments/coastal-models/atlas/models/mushroom-L0.glb?url';
import a_mushroom_L1 from '../../../experiments/coastal-models/atlas/models/mushroom-L1.glb?url';
import a_mushroom_L2 from '../../../experiments/coastal-models/atlas/models/mushroom-L2.glb?url';
import a_mesa_L0 from '../../../experiments/coastal-models/atlas/models/mesa-L0.glb?url';
import a_mesa_L1 from '../../../experiments/coastal-models/atlas/models/mesa-L1.glb?url';
import a_mesa_L2 from '../../../experiments/coastal-models/atlas/models/mesa-L2.glb?url';
import a_spire_L0 from '../../../experiments/coastal-models/atlas/models/spire-L0.glb?url';
import a_spire_L1 from '../../../experiments/coastal-models/atlas/models/spire-L1.glb?url';
import a_spire_L2 from '../../../experiments/coastal-models/atlas/models/spire-L2.glb?url';
import a_bridge_L0 from '../../../experiments/coastal-models/atlas/models/bridge-L0.glb?url';
import a_bridge_L1 from '../../../experiments/coastal-models/atlas/models/bridge-L1.glb?url';
import a_bridge_L2 from '../../../experiments/coastal-models/atlas/models/bridge-L2.glb?url';
import a_sea_arch_L0 from '../../../experiments/coastal-models/atlas/models/sea-arch-L0.glb?url';
import a_sea_arch_L1 from '../../../experiments/coastal-models/atlas/models/sea-arch-L1.glb?url';
import a_sea_arch_L2 from '../../../experiments/coastal-models/atlas/models/sea-arch-L2.glb?url';
import a_grotto_L0 from '../../../experiments/coastal-models/atlas/models/grotto-L0.glb?url';
import a_grotto_L1 from '../../../experiments/coastal-models/atlas/models/grotto-L1.glb?url';
import a_grotto_L2 from '../../../experiments/coastal-models/atlas/models/grotto-L2.glb?url';
import a_cavern_L0 from '../../../experiments/coastal-models/atlas/models/cavern-L0.glb?url';
import a_cavern_L1 from '../../../experiments/coastal-models/atlas/models/cavern-L1.glb?url';
import a_cavern_L2 from '../../../experiments/coastal-models/atlas/models/cavern-L2.glb?url';
import a_caldera_L0 from '../../../experiments/coastal-models/atlas/models/caldera-L0.glb?url';
import a_caldera_L1 from '../../../experiments/coastal-models/atlas/models/caldera-L1.glb?url';
import a_caldera_L2 from '../../../experiments/coastal-models/atlas/models/caldera-L2.glb?url';
import a_ambercap_L0 from '../../../experiments/coastal-models/atlas/models/ambercap-L0.glb?url';
import a_ambercap_L1 from '../../../experiments/coastal-models/atlas/models/ambercap-L1.glb?url';
import a_chanterelle_L0 from '../../../experiments/coastal-models/atlas/models/chanterelle-L0.glb?url';
import a_chanterelle_L1 from '../../../experiments/coastal-models/atlas/models/chanterelle-L1.glb?url';
import a_inkcap_L0 from '../../../experiments/coastal-models/atlas/models/inkcap-L0.glb?url';
import a_inkcap_L1 from '../../../experiments/coastal-models/atlas/models/inkcap-L1.glb?url';
import a_lilac_L0 from '../../../experiments/coastal-models/atlas/models/lilac-L0.glb?url';
import a_lilac_L1 from '../../../experiments/coastal-models/atlas/models/lilac-L1.glb?url';
import a_brackets_L0 from '../../../experiments/coastal-models/atlas/models/brackets-L0.glb?url';
import a_brackets_L1 from '../../../experiments/coastal-models/atlas/models/brackets-L1.glb?url';
import a_hollow_L0 from '../../../experiments/coastal-models/atlas/models/hollow-L0.glb?url';
import a_hollow_L1 from '../../../experiments/coastal-models/atlas/models/hollow-L1.glb?url';
import a_buttress_L0 from '../../../experiments/coastal-models/atlas/models/buttress-L0.glb?url';
import a_buttress_L1 from '../../../experiments/coastal-models/atlas/models/buttress-L1.glb?url';
import a_snag_L0 from '../../../experiments/coastal-models/atlas/models/snag-L0.glb?url';
import a_snag_L1 from '../../../experiments/coastal-models/atlas/models/snag-L1.glb?url';
import a_kindling_L0 from '../../../experiments/coastal-models/atlas/models/kindling-L0.glb?url';
import a_kindling_L1 from '../../../experiments/coastal-models/atlas/models/kindling-L1.glb?url';
import a_moss_bed_L0 from '../../../experiments/coastal-models/atlas/models/moss-bed-L0.glb?url';
import a_moss_bed_L1 from '../../../experiments/coastal-models/atlas/models/moss-bed-L1.glb?url';
import a_acorns_L0 from '../../../experiments/coastal-models/atlas/models/acorns-L0.glb?url';
import a_acorns_L1 from '../../../experiments/coastal-models/atlas/models/acorns-L1.glb?url';
import a_cones_L0 from '../../../experiments/coastal-models/atlas/models/cones-L0.glb?url';
import a_cones_L1 from '../../../experiments/coastal-models/atlas/models/cones-L1.glb?url';
import a_fiddlehead_L0 from '../../../experiments/coastal-models/atlas/models/fiddlehead-L0.glb?url';
import a_fiddlehead_L1 from '../../../experiments/coastal-models/atlas/models/fiddlehead-L1.glb?url';
import a_maidenhair_L0 from '../../../experiments/coastal-models/atlas/models/maidenhair-L0.glb?url';
import a_maidenhair_L1 from '../../../experiments/coastal-models/atlas/models/maidenhair-L1.glb?url';
import a_clover_L0 from '../../../experiments/coastal-models/atlas/models/clover-L0.glb?url';
import a_clover_L1 from '../../../experiments/coastal-models/atlas/models/clover-L1.glb?url';
import a_ivy_L0 from '../../../experiments/coastal-models/atlas/models/ivy-L0.glb?url';
import a_ivy_L1 from '../../../experiments/coastal-models/atlas/models/ivy-L1.glb?url';
import a_wisteria_L0 from '../../../experiments/coastal-models/atlas/models/wisteria-L0.glb?url';
import a_wisteria_L1 from '../../../experiments/coastal-models/atlas/models/wisteria-L1.glb?url';
import a_bamboo_L0 from '../../../experiments/coastal-models/atlas/models/bamboo-L0.glb?url';
import a_bamboo_L1 from '../../../experiments/coastal-models/atlas/models/bamboo-L1.glb?url';
import a_berries_L0 from '../../../experiments/coastal-models/atlas/models/berries-L0.glb?url';
import a_berries_L1 from '../../../experiments/coastal-models/atlas/models/berries-L1.glb?url';
import a_bells_L0 from '../../../experiments/coastal-models/atlas/models/bells-L0.glb?url';
import a_bells_L1 from '../../../experiments/coastal-models/atlas/models/bells-L1.glb?url';
import a_lily_L0 from '../../../experiments/coastal-models/atlas/models/lily-L0.glb?url';
import a_lily_L1 from '../../../experiments/coastal-models/atlas/models/lily-L1.glb?url';
import a_scallop_L0 from '../../../experiments/coastal-models/atlas/models/scallop-L0.glb?url';
import a_scallop_L1 from '../../../experiments/coastal-models/atlas/models/scallop-L1.glb?url';
import a_whelk_L0 from '../../../experiments/coastal-models/atlas/models/whelk-L0.glb?url';
import a_whelk_L1 from '../../../experiments/coastal-models/atlas/models/whelk-L1.glb?url';
import a_mussels_L0 from '../../../experiments/coastal-models/atlas/models/mussels-L0.glb?url';
import a_mussels_L1 from '../../../experiments/coastal-models/atlas/models/mussels-L1.glb?url';
import a_barnacles_L0 from '../../../experiments/coastal-models/atlas/models/barnacles-L0.glb?url';
import a_barnacles_L1 from '../../../experiments/coastal-models/atlas/models/barnacles-L1.glb?url';
import a_tidepool_L0 from '../../../experiments/coastal-models/atlas/models/tidepool-L0.glb?url';
import a_tidepool_L1 from '../../../experiments/coastal-models/atlas/models/tidepool-L1.glb?url';
import a_tide_reef_L0 from '../../../experiments/coastal-models/atlas/models/tide-reef-L0.glb?url';
import a_tide_reef_L1 from '../../../experiments/coastal-models/atlas/models/tide-reef-L1.glb?url';
import a_wrack_L0 from '../../../experiments/coastal-models/atlas/models/wrack-L0.glb?url';
import a_wrack_L1 from '../../../experiments/coastal-models/atlas/models/wrack-L1.glb?url';
import a_beach_rose_L0 from '../../../experiments/coastal-models/atlas/models/beach-rose-L0.glb?url';
import a_beach_rose_L1 from '../../../experiments/coastal-models/atlas/models/beach-rose-L1.glb?url';
import a_bindweed_L0 from '../../../experiments/coastal-models/atlas/models/bindweed-L0.glb?url';
import a_bindweed_L1 from '../../../experiments/coastal-models/atlas/models/bindweed-L1.glb?url';
import a_lilies_L0 from '../../../experiments/coastal-models/atlas/models/lilies-L0.glb?url';
import a_lilies_L1 from '../../../experiments/coastal-models/atlas/models/lilies-L1.glb?url';
import a_dune_grass_L0 from '../../../experiments/coastal-models/atlas/models/dune-grass-L0.glb?url';
import a_dune_grass_L1 from '../../../experiments/coastal-models/atlas/models/dune-grass-L1.glb?url';
import a_pandanus_L0 from '../../../experiments/coastal-models/atlas/models/pandanus-L0.glb?url';
import a_pandanus_L1 from '../../../experiments/coastal-models/atlas/models/pandanus-L1.glb?url';
import a_banyan_L0 from '../../../experiments/coastal-models/atlas/models/banyan-L0.glb?url';
import a_banyan_L1 from '../../../experiments/coastal-models/atlas/models/banyan-L1.glb?url';
import a_banyan_L2 from '../../../experiments/coastal-models/atlas/models/banyan-L2.glb?url';
import a_sakura_L0 from '../../../experiments/coastal-models/atlas/models/sakura-L0.glb?url';
import a_sakura_L1 from '../../../experiments/coastal-models/atlas/models/sakura-L1.glb?url';
import a_sakura_L2 from '../../../experiments/coastal-models/atlas/models/sakura-L2.glb?url';
import a_willow_L0 from '../../../experiments/coastal-models/atlas/models/willow-L0.glb?url';
import a_willow_L1 from '../../../experiments/coastal-models/atlas/models/willow-L1.glb?url';
import a_willow_L2 from '../../../experiments/coastal-models/atlas/models/willow-L2.glb?url';
import a_flame_L0 from '../../../experiments/coastal-models/atlas/models/flame-L0.glb?url';
import a_flame_L1 from '../../../experiments/coastal-models/atlas/models/flame-L1.glb?url';
import a_flame_L2 from '../../../experiments/coastal-models/atlas/models/flame-L2.glb?url';
import a_palm_L0 from '../../../experiments/coastal-models/atlas/models/palm-L0.glb?url';
import a_palm_L1 from '../../../experiments/coastal-models/atlas/models/palm-L1.glb?url';
import a_palm_L2 from '../../../experiments/coastal-models/atlas/models/palm-L2.glb?url';
import { PILOT_BY_KEY, pilotKey, type PilotAssetRecord } from './pilotCatalog.ts';

export type AtlasGroup = 'trees' | 'forest' | 'shore' | 'reef' | 'land';

export interface AtlasAssetRecord extends PilotAssetRecord {
  readonly label: string;
  readonly group: AtlasGroup;
  /** 原始模型水平最大包络半径（米），用于防穿插与净空归一化。 */
  readonly radius: number;
}

export interface AtlasSpeciesMeta {
  readonly id: string;
  readonly label: string;
  readonly group: AtlasGroup;
  readonly height: number;
  readonly radius: number;
  readonly maxLod: number;
}

export const ATLAS_EXTRA_ASSETS: readonly AtlasAssetRecord[] = [
  { id: 'pine-2', label: '海风黑松 02', group: 'trees', lod: 0, file: 'pine-2-L0.glb', height: 8.559, radius: 5.248, source: 'models', url: a_pine_2_L0 },
  { id: 'pine-2', label: '海风黑松 02', group: 'trees', lod: 1, file: 'pine-2-L1.glb', height: 8.559, radius: 5.022, source: 'models', url: a_pine_2_L1 },
  { id: 'pine-2', label: '海风黑松 02', group: 'trees', lod: 2, file: 'pine-2-L2.glb', height: 8.559, radius: 5.344, source: 'models', url: a_pine_2_L2 },
  { id: 'pine-3', label: '海风黑松 03', group: 'trees', lod: 0, file: 'pine-3-L0.glb', height: 8.568, radius: 6.688, source: 'models', url: a_pine_3_L0 },
  { id: 'pine-3', label: '海风黑松 03', group: 'trees', lod: 1, file: 'pine-3-L1.glb', height: 8.569, radius: 6.676, source: 'models', url: a_pine_3_L1 },
  { id: 'pine-3', label: '海风黑松 03', group: 'trees', lod: 2, file: 'pine-3-L2.glb', height: 8.568, radius: 6.69, source: 'models', url: a_pine_3_L2 },
  { id: 'bay-2', label: '香樟 02', group: 'trees', lod: 0, file: 'bay-2-L0.glb', height: 9.056, radius: 4.479, source: 'models', url: a_bay_2_L0 },
  { id: 'bay-2', label: '香樟 02', group: 'trees', lod: 1, file: 'bay-2-L1.glb', height: 9.059, radius: 4.326, source: 'models', url: a_bay_2_L1 },
  { id: 'bay-2', label: '香樟 02', group: 'trees', lod: 2, file: 'bay-2-L2.glb', height: 9.056, radius: 4.606, source: 'models', url: a_bay_2_L2 },
  { id: 'bay-3', label: '香樟 03', group: 'trees', lod: 0, file: 'bay-3-L0.glb', height: 9.052, radius: 4.38, source: 'models', url: a_bay_3_L0 },
  { id: 'bay-3', label: '香樟 03', group: 'trees', lod: 1, file: 'bay-3-L1.glb', height: 9.053, radius: 4.361, source: 'models', url: a_bay_3_L1 },
  { id: 'bay-3', label: '香樟 03', group: 'trees', lod: 2, file: 'bay-3-L2.glb', height: 9.052, radius: 4.527, source: 'models', url: a_bay_3_L2 },
  { id: 'birch-2', label: '银桦 02', group: 'trees', lod: 0, file: 'birch-2-L0.glb', height: 10.055, radius: 2.801, source: 'models', url: a_birch_2_L0 },
  { id: 'birch-2', label: '银桦 02', group: 'trees', lod: 1, file: 'birch-2-L1.glb', height: 10.056, radius: 2.764, source: 'models', url: a_birch_2_L1 },
  { id: 'birch-2', label: '银桦 02', group: 'trees', lod: 2, file: 'birch-2-L2.glb', height: 10.054, radius: 3.025, source: 'models', url: a_birch_2_L2 },
  { id: 'birch-3', label: '银桦 03', group: 'trees', lod: 0, file: 'birch-3-L0.glb', height: 10.054, radius: 2.596, source: 'models', url: a_birch_3_L0 },
  { id: 'birch-3', label: '银桦 03', group: 'trees', lod: 1, file: 'birch-3-L1.glb', height: 10.052, radius: 2.683, source: 'models', url: a_birch_3_L1 },
  { id: 'birch-3', label: '银桦 03', group: 'trees', lod: 2, file: 'birch-3-L2.glb', height: 10.051, radius: 2.703, source: 'models', url: a_birch_3_L2 },
  { id: 'fir-2', label: '冷杉 02', group: 'trees', lod: 0, file: 'fir-2-L0.glb', height: 11.056, radius: 2.099, source: 'models', url: a_fir_2_L0 },
  { id: 'fir-2', label: '冷杉 02', group: 'trees', lod: 1, file: 'fir-2-L1.glb', height: 11.056, radius: 2.099, source: 'models', url: a_fir_2_L1 },
  { id: 'fir-2', label: '冷杉 02', group: 'trees', lod: 2, file: 'fir-2-L2.glb', height: 11.056, radius: 2.081, source: 'models', url: a_fir_2_L2 },
  { id: 'fir-3', label: '冷杉 03', group: 'trees', lod: 0, file: 'fir-3-L0.glb', height: 11.056, radius: 3.077, source: 'models', url: a_fir_3_L0 },
  { id: 'fir-3', label: '冷杉 03', group: 'trees', lod: 1, file: 'fir-3-L1.glb', height: 11.053, radius: 3.077, source: 'models', url: a_fir_3_L1 },
  { id: 'fir-3', label: '冷杉 03', group: 'trees', lod: 2, file: 'fir-3-L2.glb', height: 11.053, radius: 3.05, source: 'models', url: a_fir_3_L2 },
  { id: 'cliff', label: '海蚀崖', group: 'shore', lod: 0, file: 'cliff-L0.glb', height: 5.236, radius: 3.199, source: 'models', url: a_cliff_L0 },
  { id: 'cliff', label: '海蚀崖', group: 'shore', lod: 1, file: 'cliff-L1.glb', height: 4.693, radius: 3.229, source: 'models', url: a_cliff_L1 },
  { id: 'drift', label: '潮汐漂木', group: 'shore', lod: 0, file: 'drift-L0.glb', height: 0.691, radius: 1.506, source: 'models', url: a_drift_L0 },
  { id: 'drift', label: '潮汐漂木', group: 'shore', lod: 1, file: 'drift-L1.glb', height: 0.645, radius: 1.506, source: 'models', url: a_drift_L1 },
  { id: 'gate', label: '岬角石门', group: 'shore', lod: 0, file: 'gate-L0.glb', height: 4.617, radius: 3.73, source: 'models', url: a_gate_L0 },
  { id: 'gate', label: '岬角石门', group: 'shore', lod: 1, file: 'gate-L1.glb', height: 4.488, radius: 3.612, source: 'models', url: a_gate_L1 },
  { id: 'staghorn', label: '晚霞鹿角珊瑚', group: 'reef', lod: 0, file: 'staghorn-L0.glb', height: 1.019, radius: 0.58, source: 'atlas', url: a_staghorn_L0 },
  { id: 'staghorn', label: '晚霞鹿角珊瑚', group: 'reef', lod: 1, file: 'staghorn-L1.glb', height: 1.019, radius: 0.58, source: 'atlas', url: a_staghorn_L1 },
  { id: 'pocillopora', label: '紫丁香丛枝珊瑚', group: 'reef', lod: 0, file: 'pocillopora-L0.glb', height: 0.521, radius: 0.375, source: 'atlas', url: a_pocillopora_L0 },
  { id: 'pocillopora', label: '紫丁香丛枝珊瑚', group: 'reef', lod: 1, file: 'pocillopora-L1.glb', height: 0.52, radius: 0.375, source: 'atlas', url: a_pocillopora_L1 },
  { id: 'seafan', label: '绯红网扇', group: 'reef', lod: 0, file: 'seafan-L0.glb', height: 1.208, radius: 0.956, source: 'atlas', url: a_seafan_L0 },
  { id: 'seafan', label: '绯红网扇', group: 'reef', lod: 1, file: 'seafan-L1.glb', height: 1.208, radius: 0.956, source: 'atlas', url: a_seafan_L1 },
  { id: 'goldwhip', label: '金丝柳珊瑚', group: 'reef', lod: 0, file: 'goldwhip-L0.glb', height: 1.522, radius: 1.133, source: 'atlas', url: a_goldwhip_L0 },
  { id: 'goldwhip', label: '金丝柳珊瑚', group: 'reef', lod: 1, file: 'goldwhip-L1.glb', height: 1.521, radius: 1.133, source: 'atlas', url: a_goldwhip_L1 },
  { id: 'table', label: '层台珊瑚', group: 'reef', lod: 0, file: 'table-L0.glb', height: 0.866, radius: 0.659, source: 'atlas', url: a_table_L0 },
  { id: 'table', label: '层台珊瑚', group: 'reef', lod: 1, file: 'table-L1.glb', height: 0.864, radius: 0.647, source: 'atlas', url: a_table_L1 },
  { id: 'lettuce', label: '翠青叶珊瑚', group: 'reef', lod: 0, file: 'lettuce-L0.glb', height: 0.574, radius: 0.651, source: 'atlas', url: a_lettuce_L0 },
  { id: 'lettuce', label: '翠青叶珊瑚', group: 'reef', lod: 1, file: 'lettuce-L1.glb', height: 0.579, radius: 0.645, source: 'atlas', url: a_lettuce_L1 },
  { id: 'discs', label: '月盘菇珊瑚', group: 'reef', lod: 0, file: 'discs-L0.glb', height: 0.148, radius: 0.477, source: 'atlas', url: a_discs_L0 },
  { id: 'discs', label: '月盘菇珊瑚', group: 'reef', lod: 1, file: 'discs-L1.glb', height: 0.148, radius: 0.458, source: 'atlas', url: a_discs_L1 },
  { id: 'brain', label: '迷纹脑珊瑚', group: 'reef', lod: 0, file: 'brain-L0.glb', height: 0.598, radius: 0.563, source: 'atlas', url: a_brain_L0 },
  { id: 'brain', label: '迷纹脑珊瑚', group: 'reef', lod: 1, file: 'brain-L1.glb', height: 0.599, radius: 0.563, source: 'atlas', url: a_brain_L1 },
  { id: 'starpolyps', label: '金心纽扣珊瑚', group: 'reef', lod: 0, file: 'starpolyps-L0.glb', height: 0.502, radius: 0.472, source: 'atlas', url: a_starpolyps_L0 },
  { id: 'starpolyps', label: '金心纽扣珊瑚', group: 'reef', lod: 1, file: 'starpolyps-L1.glb', height: 0.504, radius: 0.472, source: 'atlas', url: a_starpolyps_L1 },
  { id: 'bubble', label: '泡囊珊瑚', group: 'reef', lod: 0, file: 'bubble-L0.glb', height: 0.488, radius: 0.423, source: 'atlas', url: a_bubble_L0 },
  { id: 'bubble', label: '泡囊珊瑚', group: 'reef', lod: 1, file: 'bubble-L1.glb', height: 0.484, radius: 0.398, source: 'atlas', url: a_bubble_L1 },
  { id: 'barrel', label: '赤陶桶海绵', group: 'reef', lod: 0, file: 'barrel-L0.glb', height: 0.867, radius: 0.561, source: 'atlas', url: a_barrel_L0 },
  { id: 'barrel', label: '赤陶桶海绵', group: 'reef', lod: 1, file: 'barrel-L1.glb', height: 0.865, radius: 0.555, source: 'atlas', url: a_barrel_L1 },
  { id: 'pipes', label: '蓝管海绵', group: 'reef', lod: 0, file: 'pipes-L0.glb', height: 0.795, radius: 0.492, source: 'atlas', url: a_pipes_L0 },
  { id: 'pipes', label: '蓝管海绵', group: 'reef', lod: 1, file: 'pipes-L1.glb', height: 0.794, radius: 0.482, source: 'atlas', url: a_pipes_L1 },
  { id: 'cup', label: '金杯海绵', group: 'reef', lod: 0, file: 'cup-L0.glb', height: 0.411, radius: 0.507, source: 'atlas', url: a_cup_L0 },
  { id: 'cup', label: '金杯海绵', group: 'reef', lod: 1, file: 'cup-L1.glb', height: 0.411, radius: 0.502, source: 'atlas', url: a_cup_L1 },
  { id: 'rose', label: '玫瑰奶嘴海葵', group: 'reef', lod: 0, file: 'rose-L0.glb', height: 0.443, radius: 0.393, source: 'atlas', url: a_rose_L0 },
  { id: 'rose', label: '玫瑰奶嘴海葵', group: 'reef', lod: 1, file: 'rose-L1.glb', height: 0.443, radius: 0.393, source: 'atlas', url: a_rose_L1 },
  { id: 'jade', label: '翡翠长须海葵', group: 'reef', lod: 0, file: 'jade-L0.glb', height: 0.447, radius: 0.393, source: 'atlas', url: a_jade_L0 },
  { id: 'jade', label: '翡翠长须海葵', group: 'reef', lod: 1, file: 'jade-L1.glb', height: 0.447, radius: 0.393, source: 'atlas', url: a_jade_L1 },
  { id: 'plume', label: '日轮羽毛管虫', group: 'reef', lod: 0, file: 'plume-L0.glb', height: 0.716, radius: 0.374, source: 'atlas', url: a_plume_L0 },
  { id: 'plume', label: '日轮羽毛管虫', group: 'reef', lod: 1, file: 'plume-L1.glb', height: 0.666, radius: 0.348, source: 'atlas', url: a_plume_L1 },
  { id: 'clam', label: '星点砗磲', group: 'reef', lod: 0, file: 'clam-L0.glb', height: 0.456, radius: 0.415, source: 'atlas', url: a_clam_L0 },
  { id: 'clam', label: '星点砗磲', group: 'reef', lod: 1, file: 'clam-L1.glb', height: 0.456, radius: 0.415, source: 'atlas', url: a_clam_L1 },
  { id: 'kelp', label: '巨藻林柱', group: 'reef', lod: 0, file: 'kelp-L0.glb', height: 6.214, radius: 1.819, source: 'atlas', url: a_kelp_L0 },
  { id: 'kelp', label: '巨藻林柱', group: 'reef', lod: 1, file: 'kelp-L1.glb', height: 6.213, radius: 1.819, source: 'atlas', url: a_kelp_L1 },
  { id: 'wakame', label: '裙带藻', group: 'reef', lod: 0, file: 'wakame-L0.glb', height: 1.196, radius: 0.622, source: 'atlas', url: a_wakame_L0 },
  { id: 'wakame', label: '裙带藻', group: 'reef', lod: 1, file: 'wakame-L1.glb', height: 1.196, radius: 0.622, source: 'atlas', url: a_wakame_L1 },
  { id: 'dulse', label: '绯羽红藻', group: 'reef', lod: 0, file: 'dulse-L0.glb', height: 0.75, radius: 0.345, source: 'atlas', url: a_dulse_L0 },
  { id: 'dulse', label: '绯羽红藻', group: 'reef', lod: 1, file: 'dulse-L1.glb', height: 0.743, radius: 0.342, source: 'atlas', url: a_dulse_L1 },
  { id: 'eelgrass', label: '鳗草床', group: 'reef', lod: 0, file: 'eelgrass-L0.glb', height: 0.964, radius: 0.92, source: 'atlas', url: a_eelgrass_L0 },
  { id: 'eelgrass', label: '鳗草床', group: 'reef', lod: 1, file: 'eelgrass-L1.glb', height: 0.964, radius: 0.917, source: 'atlas', url: a_eelgrass_L1 },
  { id: 'paddle', label: '短叶海草坪', group: 'reef', lod: 0, file: 'paddle-L0.glb', height: 0.267, radius: 0.638, source: 'atlas', url: a_paddle_L0 },
  { id: 'paddle', label: '短叶海草坪', group: 'reef', lod: 1, file: 'paddle-L1.glb', height: 0.267, radius: 0.638, source: 'atlas', url: a_paddle_L1 },
  { id: 'grapes', label: '海葡萄', group: 'reef', lod: 0, file: 'grapes-L0.glb', height: 0.342, radius: 0.282, source: 'atlas', url: a_grapes_L0 },
  { id: 'grapes', label: '海葡萄', group: 'reef', lod: 1, file: 'grapes-L1.glb', height: 0.342, radius: 0.282, source: 'atlas', url: a_grapes_L1 },
  { id: 'sargassum', label: '褐色马尾藻', group: 'reef', lod: 0, file: 'sargassum-L0.glb', height: 0.89, radius: 0.431, source: 'atlas', url: a_sargassum_L0 },
  { id: 'sargassum', label: '褐色马尾藻', group: 'reef', lod: 1, file: 'sargassum-L1.glb', height: 0.891, radius: 0.431, source: 'atlas', url: a_sargassum_L1 },
  { id: 'sea-lettuce', label: '波边石莼', group: 'reef', lod: 0, file: 'sea-lettuce-L0.glb', height: 0.243, radius: 0.34, source: 'atlas', url: a_sea_lettuce_L0 },
  { id: 'sea-lettuce', label: '波边石莼', group: 'reef', lod: 1, file: 'sea-lettuce-L1.glb', height: 0.232, radius: 0.339, source: 'atlas', url: a_sea_lettuce_L1 },
  { id: 'reef-shelf', label: '钙质礁盘', group: 'reef', lod: 0, file: 'reef-shelf-L0.glb', height: 1.094, radius: 1.578, source: 'atlas', url: a_reef_shelf_L0 },
  { id: 'reef-shelf', label: '钙质礁盘', group: 'reef', lod: 1, file: 'reef-shelf-L1.glb', height: 1.069, radius: 1.546, source: 'atlas', url: a_reef_shelf_L1 },
  { id: 'chimney', label: '海底烟囱群', group: 'reef', lod: 0, file: 'chimney-L0.glb', height: 2.878, radius: 0.928, source: 'atlas', url: a_chimney_L0 },
  { id: 'chimney', label: '海底烟囱群', group: 'reef', lod: 1, file: 'chimney-L1.glb', height: 2.863, radius: 0.928, source: 'atlas', url: a_chimney_L1 },
  { id: 'swim-through', label: '礁洞', group: 'reef', lod: 0, file: 'swim-through-L0.glb', height: 3.948, radius: 2.969, source: 'atlas', url: a_swim_through_L0 },
  { id: 'swim-through', label: '礁洞', group: 'reef', lod: 1, file: 'swim-through-L1.glb', height: 3.831, radius: 3.015, source: 'atlas', url: a_swim_through_L1 },
  { id: 'bommie', label: '花园珊瑚丘', group: 'reef', lod: 0, file: 'bommie-L0.glb', height: 1.435, radius: 0.87, source: 'atlas', url: a_bommie_L0 },
  { id: 'bommie', label: '花园珊瑚丘', group: 'reef', lod: 1, file: 'bommie-L1.glb', height: 1.439, radius: 0.872, source: 'atlas', url: a_bommie_L1 },
  { id: 'vent', label: '黑岩热泉', group: 'reef', lod: 0, file: 'vent-L0.glb', height: 2.033, radius: 1.848, source: 'atlas', url: a_vent_L0 },
  { id: 'vent', label: '黑岩热泉', group: 'reef', lod: 1, file: 'vent-L1.glb', height: 2.033, radius: 1.766, source: 'atlas', url: a_vent_L1 },
  { id: 'organ', label: '风琴玄武岩', group: 'land', lod: 0, file: 'organ-L0.glb', height: 14.056, radius: 6.97, source: 'atlas', url: a_organ_L0 },
  { id: 'organ', label: '风琴玄武岩', group: 'land', lod: 1, file: 'organ-L1.glb', height: 14.056, radius: 6.97, source: 'atlas', url: a_organ_L1 },
  { id: 'organ', label: '风琴玄武岩', group: 'land', lod: 2, file: 'organ-L2.glb', height: 14.056, radius: 6.97, source: 'atlas', url: a_organ_L2 },
  { id: 'steps', label: '六角潮阶', group: 'land', lod: 0, file: 'steps-L0.glb', height: 8.628, radius: 10.239, source: 'atlas', url: a_steps_L0 },
  { id: 'steps', label: '六角潮阶', group: 'land', lod: 1, file: 'steps-L1.glb', height: 8.628, radius: 10.239, source: 'atlas', url: a_steps_L1 },
  { id: 'steps', label: '六角潮阶', group: 'land', lod: 2, file: 'steps-L2.glb', height: 8.628, radius: 10.239, source: 'atlas', url: a_steps_L2 },
  { id: 'needle', label: '望潮孤峰', group: 'land', lod: 0, file: 'needle-L0.glb', height: 49.272, radius: 10.38, source: 'atlas', url: a_needle_L0 },
  { id: 'needle', label: '望潮孤峰', group: 'land', lod: 1, file: 'needle-L1.glb', height: 49.107, radius: 10.409, source: 'atlas', url: a_needle_L1 },
  { id: 'needle', label: '望潮孤峰', group: 'land', lod: 2, file: 'needle-L2.glb', height: 49.367, radius: 9.929, source: 'atlas', url: a_needle_L2 },
  { id: 'karst', label: '青岚峰林', group: 'land', lod: 0, file: 'karst-L0.glb', height: 149.974, radius: 90.507, source: 'atlas', url: a_karst_L0 },
  { id: 'karst', label: '青岚峰林', group: 'land', lod: 1, file: 'karst-L1.glb', height: 149.436, radius: 89.722, source: 'atlas', url: a_karst_L1 },
  { id: 'karst', label: '青岚峰林', group: 'land', lod: 2, file: 'karst-L2.glb', height: 149.433, radius: 88.334, source: 'atlas', url: a_karst_L2 },
  { id: 'bluff', label: '白垩断崖', group: 'land', lod: 0, file: 'bluff-L0.glb', height: 35.147, radius: 50.143, source: 'atlas', url: a_bluff_L0 },
  { id: 'bluff', label: '白垩断崖', group: 'land', lod: 1, file: 'bluff-L1.glb', height: 35.129, radius: 49.015, source: 'atlas', url: a_bluff_L1 },
  { id: 'bluff', label: '白垩断崖', group: 'land', lod: 2, file: 'bluff-L2.glb', height: 35.085, radius: 47.9, source: 'atlas', url: a_bluff_L2 },
  { id: 'fin', label: '斜脊页岩', group: 'land', lod: 0, file: 'fin-L0.glb', height: 18.989, radius: 22.839, source: 'atlas', url: a_fin_L0 },
  { id: 'fin', label: '斜脊页岩', group: 'land', lod: 1, file: 'fin-L1.glb', height: 18.973, radius: 22.826, source: 'atlas', url: a_fin_L1 },
  { id: 'fin', label: '斜脊页岩', group: 'land', lod: 2, file: 'fin-L2.glb', height: 18.933, radius: 22.826, source: 'atlas', url: a_fin_L2 },
  { id: 'hoodoo', label: '风蚀石林', group: 'land', lod: 0, file: 'hoodoo-L0.glb', height: 20.183, radius: 19.711, source: 'atlas', url: a_hoodoo_L0 },
  { id: 'hoodoo', label: '风蚀石林', group: 'land', lod: 1, file: 'hoodoo-L1.glb', height: 20.138, radius: 19.053, source: 'atlas', url: a_hoodoo_L1 },
  { id: 'hoodoo', label: '风蚀石林', group: 'land', lod: 2, file: 'hoodoo-L2.glb', height: 20.083, radius: 18.942, source: 'atlas', url: a_hoodoo_L2 },
  { id: 'mushroom', label: '风帽石', group: 'land', lod: 0, file: 'mushroom-L0.glb', height: 10.839, radius: 6.246, source: 'atlas', url: a_mushroom_L0 },
  { id: 'mushroom', label: '风帽石', group: 'land', lod: 1, file: 'mushroom-L1.glb', height: 10.712, radius: 6.195, source: 'atlas', url: a_mushroom_L1 },
  { id: 'mushroom', label: '风帽石', group: 'land', lod: 2, file: 'mushroom-L2.glb', height: 10.782, radius: 6.013, source: 'atlas', url: a_mushroom_L2 },
  { id: 'mesa', label: '落日台地', group: 'land', lod: 0, file: 'mesa-L0.glb', height: 57.491, radius: 78.805, source: 'atlas', url: a_mesa_L0 },
  { id: 'mesa', label: '落日台地', group: 'land', lod: 1, file: 'mesa-L1.glb', height: 56.857, radius: 72.39, source: 'atlas', url: a_mesa_L1 },
  { id: 'mesa', label: '落日台地', group: 'land', lod: 2, file: 'mesa-L2.glb', height: 57.798, radius: 72.39, source: 'atlas', url: a_mesa_L2 },
  { id: 'spire', label: '双帆海蚀柱', group: 'land', lod: 0, file: 'spire-L0.glb', height: 41.505, radius: 13.771, source: 'atlas', url: a_spire_L0 },
  { id: 'spire', label: '双帆海蚀柱', group: 'land', lod: 1, file: 'spire-L1.glb', height: 41.153, radius: 13.772, source: 'atlas', url: a_spire_L1 },
  { id: 'spire', label: '双帆海蚀柱', group: 'land', lod: 2, file: 'spire-L2.glb', height: 41.134, radius: 13.277, source: 'atlas', url: a_spire_L2 },
  { id: 'bridge', label: '赤砂天然桥', group: 'land', lod: 0, file: 'bridge-L0.glb', height: 22.694, radius: 33.711, source: 'atlas', url: a_bridge_L0 },
  { id: 'bridge', label: '赤砂天然桥', group: 'land', lod: 1, file: 'bridge-L1.glb', height: 22.641, radius: 33.682, source: 'atlas', url: a_bridge_L1 },
  { id: 'bridge', label: '赤砂天然桥', group: 'land', lod: 2, file: 'bridge-L2.glb', height: 22.762, radius: 33.596, source: 'atlas', url: a_bridge_L2 },
  { id: 'sea-arch', label: '潮声穿海拱', group: 'land', lod: 0, file: 'sea-arch-L0.glb', height: 28.579, radius: 22.436, source: 'atlas', url: a_sea_arch_L0 },
  { id: 'sea-arch', label: '潮声穿海拱', group: 'land', lod: 1, file: 'sea-arch-L1.glb', height: 28.535, radius: 22.269, source: 'atlas', url: a_sea_arch_L1 },
  { id: 'sea-arch', label: '潮声穿海拱', group: 'land', lod: 2, file: 'sea-arch-L2.glb', height: 28.626, radius: 22.182, source: 'atlas', url: a_sea_arch_L2 },
  { id: 'grotto', label: '幽蓝海蚀窟', group: 'land', lod: 0, file: 'grotto-L0.glb', height: 17.559, radius: 22.92, source: 'atlas', url: a_grotto_L0 },
  { id: 'grotto', label: '幽蓝海蚀窟', group: 'land', lod: 1, file: 'grotto-L1.glb', height: 17.477, radius: 22.821, source: 'atlas', url: a_grotto_L1 },
  { id: 'grotto', label: '幽蓝海蚀窟', group: 'land', lod: 2, file: 'grotto-L2.glb', height: 17.584, radius: 22.551, source: 'atlas', url: a_grotto_L2 },
  { id: 'cavern', label: '钟乳石洞厅', group: 'land', lod: 0, file: 'cavern-L0.glb', height: 23.392, radius: 40.097, source: 'atlas', url: a_cavern_L0 },
  { id: 'cavern', label: '钟乳石洞厅', group: 'land', lod: 1, file: 'cavern-L1.glb', height: 23.221, radius: 38.94, source: 'atlas', url: a_cavern_L1 },
  { id: 'cavern', label: '钟乳石洞厅', group: 'land', lod: 2, file: 'cavern-L2.glb', height: 23.551, radius: 35.703, source: 'atlas', url: a_cavern_L2 },
  { id: 'caldera', label: '环形火山口', group: 'land', lod: 0, file: 'caldera-L0.glb', height: 47.492, radius: 99.587, source: 'atlas', url: a_caldera_L0 },
  { id: 'caldera', label: '环形火山口', group: 'land', lod: 1, file: 'caldera-L1.glb', height: 46.701, radius: 98.857, source: 'atlas', url: a_caldera_L1 },
  { id: 'caldera', label: '环形火山口', group: 'land', lod: 2, file: 'caldera-L2.glb', height: 46.518, radius: 97.542, source: 'atlas', url: a_caldera_L2 },
  { id: 'ambercap', label: '蜜色伞群', group: 'forest', lod: 0, file: 'ambercap-L0.glb', height: 0.107, radius: 0.173, source: 'atlas', url: a_ambercap_L0 },
  { id: 'ambercap', label: '蜜色伞群', group: 'forest', lod: 1, file: 'ambercap-L1.glb', height: 0.107, radius: 0.173, source: 'atlas', url: a_ambercap_L1 },
  { id: 'chanterelle', label: '鸡油菌丛', group: 'forest', lod: 0, file: 'chanterelle-L0.glb', height: 0.165, radius: 0.212, source: 'atlas', url: a_chanterelle_L0 },
  { id: 'chanterelle', label: '鸡油菌丛', group: 'forest', lod: 1, file: 'chanterelle-L1.glb', height: 0.165, radius: 0.211, source: 'atlas', url: a_chanterelle_L1 },
  { id: 'inkcap', label: '长裙墨伞', group: 'forest', lod: 0, file: 'inkcap-L0.glb', height: 0.194, radius: 0.104, source: 'atlas', url: a_inkcap_L0 },
  { id: 'inkcap', label: '长裙墨伞', group: 'forest', lod: 1, file: 'inkcap-L1.glb', height: 0.194, radius: 0.104, source: 'atlas', url: a_inkcap_L1 },
  { id: 'lilac', label: '紫罗兰菇', group: 'forest', lod: 0, file: 'lilac-L0.glb', height: 0.198, radius: 0.192, source: 'atlas', url: a_lilac_L0 },
  { id: 'lilac', label: '紫罗兰菇', group: 'forest', lod: 1, file: 'lilac-L1.glb', height: 0.197, radius: 0.192, source: 'atlas', url: a_lilac_L1 },
  { id: 'brackets', label: '层层云芝', group: 'forest', lod: 0, file: 'brackets-L0.glb', height: 1, radius: 0.483, source: 'atlas', url: a_brackets_L0 },
  { id: 'brackets', label: '层层云芝', group: 'forest', lod: 1, file: 'brackets-L1.glb', height: 1, radius: 0.483, source: 'atlas', url: a_brackets_L1 },
  { id: 'hollow', label: '苔衣空心树桩', group: 'forest', lod: 0, file: 'hollow-L0.glb', height: 1.035, radius: 1.369, source: 'atlas', url: a_hollow_L0 },
  { id: 'hollow', label: '苔衣空心树桩', group: 'forest', lod: 1, file: 'hollow-L1.glb', height: 1.038, radius: 1.369, source: 'atlas', url: a_hollow_L1 },
  { id: 'buttress', label: '板根群', group: 'forest', lod: 0, file: 'buttress-L0.glb', height: 1.468, radius: 2.814, source: 'atlas', url: a_buttress_L0 },
  { id: 'buttress', label: '板根群', group: 'forest', lod: 1, file: 'buttress-L1.glb', height: 1.468, radius: 2.813, source: 'atlas', url: a_buttress_L1 },
  { id: 'snag', label: '雷击枯树', group: 'forest', lod: 0, file: 'snag-L0.glb', height: 7.165, radius: 2.046, source: 'atlas', url: a_snag_L0 },
  { id: 'snag', label: '雷击枯树', group: 'forest', lod: 1, file: 'snag-L1.glb', height: 7.165, radius: 2.048, source: 'atlas', url: a_snag_L1 },
  { id: 'kindling', label: '风折枯枝', group: 'forest', lod: 0, file: 'kindling-L0.glb', height: 0.158, radius: 0.61, source: 'atlas', url: a_kindling_L0 },
  { id: 'kindling', label: '风折枯枝', group: 'forest', lod: 1, file: 'kindling-L1.glb', height: 0.156, radius: 0.61, source: 'atlas', url: a_kindling_L1 },
  { id: 'moss-bed', label: '星芒苔原', group: 'forest', lod: 0, file: 'moss-bed-L0.glb', height: 0.229, radius: 0.501, source: 'atlas', url: a_moss_bed_L0 },
  { id: 'moss-bed', label: '星芒苔原', group: 'forest', lod: 1, file: 'moss-bed-L1.glb', height: 0.186, radius: 0.481, source: 'atlas', url: a_moss_bed_L1 },
  { id: 'acorns', label: '橡实与壳斗', group: 'forest', lod: 0, file: 'acorns-L0.glb', height: 0.043, radius: 0.075, source: 'atlas', url: a_acorns_L0 },
  { id: 'acorns', label: '橡实与壳斗', group: 'forest', lod: 1, file: 'acorns-L1.glb', height: 0.043, radius: 0.072, source: 'atlas', url: a_acorns_L1 },
  { id: 'cones', label: '松果', group: 'forest', lod: 0, file: 'cones-L0.glb', height: 0.123, radius: 0.096, source: 'atlas', url: a_cones_L0 },
  { id: 'cones', label: '松果', group: 'forest', lod: 1, file: 'cones-L1.glb', height: 0.121, radius: 0.096, source: 'atlas', url: a_cones_L1 },
  { id: 'fiddlehead', label: '蜷叶蕨芽', group: 'forest', lod: 0, file: 'fiddlehead-L0.glb', height: 0.786, radius: 0.371, source: 'atlas', url: a_fiddlehead_L0 },
  { id: 'fiddlehead', label: '蜷叶蕨芽', group: 'forest', lod: 1, file: 'fiddlehead-L1.glb', height: 0.787, radius: 0.372, source: 'atlas', url: a_fiddlehead_L1 },
  { id: 'maidenhair', label: '铁线蕨', group: 'forest', lod: 0, file: 'maidenhair-L0.glb', height: 0.383, radius: 0.687, source: 'atlas', url: a_maidenhair_L0 },
  { id: 'maidenhair', label: '铁线蕨', group: 'forest', lod: 1, file: 'maidenhair-L1.glb', height: 0.382, radius: 0.687, source: 'atlas', url: a_maidenhair_L1 },
  { id: 'clover', label: '林间酢浆草', group: 'forest', lod: 0, file: 'clover-L0.glb', height: 0.229, radius: 0.318, source: 'atlas', url: a_clover_L0 },
  { id: 'clover', label: '林间酢浆草', group: 'forest', lod: 1, file: 'clover-L1.glb', height: 0.229, radius: 0.317, source: 'atlas', url: a_clover_L1 },
  { id: 'ivy', label: '抱树常春藤', group: 'forest', lod: 0, file: 'ivy-L0.glb', height: 2.293, radius: 0.426, source: 'atlas', url: a_ivy_L0 },
  { id: 'ivy', label: '抱树常春藤', group: 'forest', lod: 1, file: 'ivy-L1.glb', height: 2.294, radius: 0.426, source: 'atlas', url: a_ivy_L1 },
  { id: 'wisteria', label: '藤萝花帘', group: 'forest', lod: 0, file: 'wisteria-L0.glb', height: 1.794, radius: 0.935, source: 'atlas', url: a_wisteria_L0 },
  { id: 'wisteria', label: '藤萝花帘', group: 'forest', lod: 1, file: 'wisteria-L1.glb', height: 1.796, radius: 0.935, source: 'atlas', url: a_wisteria_L1 },
  { id: 'bamboo', label: '竹影小径', group: 'forest', lod: 0, file: 'bamboo-L0.glb', height: 7.657, radius: 2.559, source: 'atlas', url: a_bamboo_L0 },
  { id: 'bamboo', label: '竹影小径', group: 'forest', lod: 1, file: 'bamboo-L1.glb', height: 7.628, radius: 2.426, source: 'atlas', url: a_bamboo_L1 },
  { id: 'berries', label: '野莓丛', group: 'forest', lod: 0, file: 'berries-L0.glb', height: 0.889, radius: 0.713, source: 'atlas', url: a_berries_L0 },
  { id: 'berries', label: '野莓丛', group: 'forest', lod: 1, file: 'berries-L1.glb', height: 0.884, radius: 0.713, source: 'atlas', url: a_berries_L1 },
  { id: 'bells', label: '蓝铃花径', group: 'forest', lod: 0, file: 'bells-L0.glb', height: 0.569, radius: 0.393, source: 'atlas', url: a_bells_L0 },
  { id: 'bells', label: '蓝铃花径', group: 'forest', lod: 1, file: 'bells-L1.glb', height: 0.569, radius: 0.393, source: 'atlas', url: a_bells_L1 },
  { id: 'lily', label: '橙星卷丹', group: 'forest', lod: 0, file: 'lily-L0.glb', height: 0.978, radius: 0.58, source: 'atlas', url: a_lily_L0 },
  { id: 'lily', label: '橙星卷丹', group: 'forest', lod: 1, file: 'lily-L1.glb', height: 0.978, radius: 0.58, source: 'atlas', url: a_lily_L1 },
  { id: 'scallop', label: '霞纹扇贝', group: 'shore', lod: 0, file: 'scallop-L0.glb', height: 0.07, radius: 0.123, source: 'atlas', url: a_scallop_L0 },
  { id: 'scallop', label: '霞纹扇贝', group: 'shore', lod: 1, file: 'scallop-L1.glb', height: 0.068, radius: 0.123, source: 'atlas', url: a_scallop_L1 },
  { id: 'whelk', label: '蜜糖螺壳', group: 'shore', lod: 0, file: 'whelk-L0.glb', height: 0.167, radius: 0.107, source: 'atlas', url: a_whelk_L0 },
  { id: 'whelk', label: '蜜糖螺壳', group: 'shore', lod: 1, file: 'whelk-L1.glb', height: 0.167, radius: 0.107, source: 'atlas', url: a_whelk_L1 },
  { id: 'mussels', label: '贻贝礁', group: 'shore', lod: 0, file: 'mussels-L0.glb', height: 0.411, radius: 0.465, source: 'atlas', url: a_mussels_L0 },
  { id: 'mussels', label: '贻贝礁', group: 'shore', lod: 1, file: 'mussels-L1.glb', height: 0.407, radius: 0.428, source: 'atlas', url: a_mussels_L1 },
  { id: 'barnacles', label: '藤壶群落', group: 'shore', lod: 0, file: 'barnacles-L0.glb', height: 0.066, radius: 0.335, source: 'atlas', url: a_barnacles_L0 },
  { id: 'barnacles', label: '藤壶群落', group: 'shore', lod: 1, file: 'barnacles-L1.glb', height: 0.066, radius: 0.335, source: 'atlas', url: a_barnacles_L1 },
  { id: 'tidepool', label: '月牙潮池', group: 'shore', lod: 0, file: 'tidepool-L0.glb', height: 0.827, radius: 2.117, source: 'atlas', url: a_tidepool_L0 },
  { id: 'tidepool', label: '月牙潮池', group: 'shore', lod: 1, file: 'tidepool-L1.glb', height: 0.792, radius: 2.107, source: 'atlas', url: a_tidepool_L1 },
  { id: 'tide-reef', label: '碎浪礁群', group: 'shore', lod: 0, file: 'tide-reef-L0.glb', height: 1.268, radius: 2.148, source: 'atlas', url: a_tide_reef_L0 },
  { id: 'tide-reef', label: '碎浪礁群', group: 'shore', lod: 1, file: 'tide-reef-L1.glb', height: 1.254, radius: 2.126, source: 'atlas', url: a_tide_reef_L1 },
  { id: 'wrack', label: '海漂木与藻带', group: 'shore', lod: 0, file: 'wrack-L0.glb', height: 0.197, radius: 1.144, source: 'atlas', url: a_wrack_L0 },
  { id: 'wrack', label: '海漂木与藻带', group: 'shore', lod: 1, file: 'wrack-L1.glb', height: 0.196, radius: 1.144, source: 'atlas', url: a_wrack_L1 },
  { id: 'beach-rose', label: '滨海玫瑰', group: 'shore', lod: 0, file: 'beach-rose-L0.glb', height: 1.029, radius: 0.938, source: 'atlas', url: a_beach_rose_L0 },
  { id: 'beach-rose', label: '滨海玫瑰', group: 'shore', lod: 1, file: 'beach-rose-L1.glb', height: 1.028, radius: 0.938, source: 'atlas', url: a_beach_rose_L1 },
  { id: 'bindweed', label: '滨旋花', group: 'shore', lod: 0, file: 'bindweed-L0.glb', height: 0.157, radius: 0.519, source: 'atlas', url: a_bindweed_L0 },
  { id: 'bindweed', label: '滨旋花', group: 'shore', lod: 1, file: 'bindweed-L1.glb', height: 0.157, radius: 0.519, source: 'atlas', url: a_bindweed_L1 },
  { id: 'lilies', label: '白花海水仙', group: 'shore', lod: 0, file: 'lilies-L0.glb', height: 0.673, radius: 0.506, source: 'atlas', url: a_lilies_L0 },
  { id: 'lilies', label: '白花海水仙', group: 'shore', lod: 1, file: 'lilies-L1.glb', height: 0.671, radius: 0.506, source: 'atlas', url: a_lilies_L1 },
  { id: 'dune-grass', label: '银穗滨麦', group: 'shore', lod: 0, file: 'dune-grass-L0.glb', height: 1.316, radius: 0.635, source: 'atlas', url: a_dune_grass_L0 },
  { id: 'dune-grass', label: '银穗滨麦', group: 'shore', lod: 1, file: 'dune-grass-L1.glb', height: 1.307, radius: 0.635, source: 'atlas', url: a_dune_grass_L1 },
  { id: 'pandanus', label: '露兜灌丛', group: 'shore', lod: 0, file: 'pandanus-L0.glb', height: 1.52, radius: 1.18, source: 'atlas', url: a_pandanus_L0 },
  { id: 'pandanus', label: '露兜灌丛', group: 'shore', lod: 1, file: 'pandanus-L1.glb', height: 1.5, radius: 1.18, source: 'atlas', url: a_pandanus_L1 },
  { id: 'banyan', label: '千根古榕', group: 'trees', lod: 0, file: 'banyan-L0.glb', height: 19.439, radius: 11.735, source: 'atlas', url: a_banyan_L0 },
  { id: 'banyan', label: '千根古榕', group: 'trees', lod: 1, file: 'banyan-L1.glb', height: 19.439, radius: 10.862, source: 'atlas', url: a_banyan_L1 },
  { id: 'banyan', label: '千根古榕', group: 'trees', lod: 2, file: 'banyan-L2.glb', height: 19.442, radius: 10.862, source: 'atlas', url: a_banyan_L2 },
  { id: 'sakura', label: '薄红山樱', group: 'trees', lod: 0, file: 'sakura-L0.glb', height: 7.084, radius: 6.079, source: 'atlas', url: a_sakura_L0 },
  { id: 'sakura', label: '薄红山樱', group: 'trees', lod: 1, file: 'sakura-L1.glb', height: 7.083, radius: 6.117, source: 'atlas', url: a_sakura_L1 },
  { id: 'sakura', label: '薄红山樱', group: 'trees', lod: 2, file: 'sakura-L2.glb', height: 7.084, radius: 5.691, source: 'atlas', url: a_sakura_L2 },
  { id: 'willow', label: '垂丝柳', group: 'trees', lod: 0, file: 'willow-L0.glb', height: 9.081, radius: 5.811, source: 'atlas', url: a_willow_L0 },
  { id: 'willow', label: '垂丝柳', group: 'trees', lod: 1, file: 'willow-L1.glb', height: 9.08, radius: 5.492, source: 'atlas', url: a_willow_L1 },
  { id: 'willow', label: '垂丝柳', group: 'trees', lod: 2, file: 'willow-L2.glb', height: 9.08, radius: 5.388, source: 'atlas', url: a_willow_L2 },
  { id: 'flame', label: '凤凰木', group: 'trees', lod: 0, file: 'flame-L0.glb', height: 8.92, radius: 8.753, source: 'atlas', url: a_flame_L0 },
  { id: 'flame', label: '凤凰木', group: 'trees', lod: 1, file: 'flame-L1.glb', height: 8.919, radius: 8.753, source: 'atlas', url: a_flame_L1 },
  { id: 'flame', label: '凤凰木', group: 'trees', lod: 2, file: 'flame-L2.glb', height: 8.92, radius: 7.711, source: 'atlas', url: a_flame_L2 },
  { id: 'palm', label: '弯月椰树', group: 'trees', lod: 0, file: 'palm-L0.glb', height: 12.564, radius: 4.813, source: 'atlas', url: a_palm_L0 },
  { id: 'palm', label: '弯月椰树', group: 'trees', lod: 1, file: 'palm-L1.glb', height: 12.564, radius: 4.735, source: 'atlas', url: a_palm_L1 },
  { id: 'palm', label: '弯月椰树', group: 'trees', lod: 2, file: 'palm-L2.glb', height: 12.564, radius: 4.679, source: 'atlas', url: a_palm_L2 },
];

export const ATLAS_EXTRA_BY_KEY: ReadonlyMap<string, AtlasAssetRecord> = new Map(
  ATLAS_EXTRA_ASSETS.map((r) => [pilotKey(r.id, r.lod), r]),
);

/** 合并 ECO-01 冻结目录（42）+ 全量扩展图鉴目录（216）= 258 条静态生态/地貌记录。 */
export const ALL_ECOLOGY_BY_KEY: ReadonlyMap<string, PilotAssetRecord> = new Map<string, PilotAssetRecord>([
  ...PILOT_BY_KEY.entries(),
  ...ATLAS_EXTRA_BY_KEY.entries(),
]);

export const ATLAS_SPECIES_META: readonly AtlasSpeciesMeta[] = [
  { id: 'pine-2', label: '海风黑松 02', group: 'trees', height: 8.559, radius: 5.248, maxLod: 2 },
  { id: 'pine-3', label: '海风黑松 03', group: 'trees', height: 8.568, radius: 6.688, maxLod: 2 },
  { id: 'bay-2', label: '香樟 02', group: 'trees', height: 9.056, radius: 4.479, maxLod: 2 },
  { id: 'bay-3', label: '香樟 03', group: 'trees', height: 9.052, radius: 4.38, maxLod: 2 },
  { id: 'birch-2', label: '银桦 02', group: 'trees', height: 10.055, radius: 2.801, maxLod: 2 },
  { id: 'birch-3', label: '银桦 03', group: 'trees', height: 10.054, radius: 2.596, maxLod: 2 },
  { id: 'fir-2', label: '冷杉 02', group: 'trees', height: 11.056, radius: 2.099, maxLod: 2 },
  { id: 'fir-3', label: '冷杉 03', group: 'trees', height: 11.056, radius: 3.077, maxLod: 2 },
  { id: 'cliff', label: '海蚀崖', group: 'shore', height: 5.236, radius: 3.199, maxLod: 1 },
  { id: 'drift', label: '潮汐漂木', group: 'shore', height: 0.691, radius: 1.506, maxLod: 1 },
  { id: 'gate', label: '岬角石门', group: 'shore', height: 4.617, radius: 3.73, maxLod: 1 },
  { id: 'staghorn', label: '晚霞鹿角珊瑚', group: 'reef', height: 1.019, radius: 0.58, maxLod: 1 },
  { id: 'pocillopora', label: '紫丁香丛枝珊瑚', group: 'reef', height: 0.521, radius: 0.375, maxLod: 1 },
  { id: 'seafan', label: '绯红网扇', group: 'reef', height: 1.208, radius: 0.956, maxLod: 1 },
  { id: 'goldwhip', label: '金丝柳珊瑚', group: 'reef', height: 1.522, radius: 1.133, maxLod: 1 },
  { id: 'table', label: '层台珊瑚', group: 'reef', height: 0.866, radius: 0.659, maxLod: 1 },
  { id: 'lettuce', label: '翠青叶珊瑚', group: 'reef', height: 0.574, radius: 0.651, maxLod: 1 },
  { id: 'discs', label: '月盘菇珊瑚', group: 'reef', height: 0.148, radius: 0.477, maxLod: 1 },
  { id: 'brain', label: '迷纹脑珊瑚', group: 'reef', height: 0.598, radius: 0.563, maxLod: 1 },
  { id: 'starpolyps', label: '金心纽扣珊瑚', group: 'reef', height: 0.502, radius: 0.472, maxLod: 1 },
  { id: 'bubble', label: '泡囊珊瑚', group: 'reef', height: 0.488, radius: 0.423, maxLod: 1 },
  { id: 'barrel', label: '赤陶桶海绵', group: 'reef', height: 0.867, radius: 0.561, maxLod: 1 },
  { id: 'pipes', label: '蓝管海绵', group: 'reef', height: 0.795, radius: 0.492, maxLod: 1 },
  { id: 'cup', label: '金杯海绵', group: 'reef', height: 0.411, radius: 0.507, maxLod: 1 },
  { id: 'rose', label: '玫瑰奶嘴海葵', group: 'reef', height: 0.443, radius: 0.393, maxLod: 1 },
  { id: 'jade', label: '翡翠长须海葵', group: 'reef', height: 0.447, radius: 0.393, maxLod: 1 },
  { id: 'plume', label: '日轮羽毛管虫', group: 'reef', height: 0.716, radius: 0.374, maxLod: 1 },
  { id: 'clam', label: '星点砗磲', group: 'reef', height: 0.456, radius: 0.415, maxLod: 1 },
  { id: 'kelp', label: '巨藻林柱', group: 'reef', height: 6.214, radius: 1.819, maxLod: 1 },
  { id: 'wakame', label: '裙带藻', group: 'reef', height: 1.196, radius: 0.622, maxLod: 1 },
  { id: 'dulse', label: '绯羽红藻', group: 'reef', height: 0.75, radius: 0.345, maxLod: 1 },
  { id: 'eelgrass', label: '鳗草床', group: 'reef', height: 0.964, radius: 0.92, maxLod: 1 },
  { id: 'paddle', label: '短叶海草坪', group: 'reef', height: 0.267, radius: 0.638, maxLod: 1 },
  { id: 'grapes', label: '海葡萄', group: 'reef', height: 0.342, radius: 0.282, maxLod: 1 },
  { id: 'sargassum', label: '褐色马尾藻', group: 'reef', height: 0.89, radius: 0.431, maxLod: 1 },
  { id: 'sea-lettuce', label: '波边石莼', group: 'reef', height: 0.243, radius: 0.34, maxLod: 1 },
  { id: 'reef-shelf', label: '钙质礁盘', group: 'reef', height: 1.094, radius: 1.578, maxLod: 1 },
  { id: 'chimney', label: '海底烟囱群', group: 'reef', height: 2.878, radius: 0.928, maxLod: 1 },
  { id: 'swim-through', label: '礁洞', group: 'reef', height: 3.948, radius: 2.969, maxLod: 1 },
  { id: 'bommie', label: '花园珊瑚丘', group: 'reef', height: 1.435, radius: 0.87, maxLod: 1 },
  { id: 'vent', label: '黑岩热泉', group: 'reef', height: 2.033, radius: 1.848, maxLod: 1 },
  { id: 'organ', label: '风琴玄武岩', group: 'land', height: 14.056, radius: 6.97, maxLod: 2 },
  { id: 'steps', label: '六角潮阶', group: 'land', height: 8.628, radius: 10.239, maxLod: 2 },
  { id: 'needle', label: '望潮孤峰', group: 'land', height: 49.272, radius: 10.38, maxLod: 2 },
  { id: 'karst', label: '青岚峰林', group: 'land', height: 149.974, radius: 90.507, maxLod: 2 },
  { id: 'bluff', label: '白垩断崖', group: 'land', height: 35.147, radius: 50.143, maxLod: 2 },
  { id: 'fin', label: '斜脊页岩', group: 'land', height: 18.989, radius: 22.839, maxLod: 2 },
  { id: 'hoodoo', label: '风蚀石林', group: 'land', height: 20.183, radius: 19.711, maxLod: 2 },
  { id: 'mushroom', label: '风帽石', group: 'land', height: 10.839, radius: 6.246, maxLod: 2 },
  { id: 'mesa', label: '落日台地', group: 'land', height: 57.491, radius: 78.805, maxLod: 2 },
  { id: 'spire', label: '双帆海蚀柱', group: 'land', height: 41.505, radius: 13.771, maxLod: 2 },
  { id: 'bridge', label: '赤砂天然桥', group: 'land', height: 22.694, radius: 33.711, maxLod: 2 },
  { id: 'sea-arch', label: '潮声穿海拱', group: 'land', height: 28.579, radius: 22.436, maxLod: 2 },
  { id: 'grotto', label: '幽蓝海蚀窟', group: 'land', height: 17.559, radius: 22.92, maxLod: 2 },
  { id: 'cavern', label: '钟乳石洞厅', group: 'land', height: 23.392, radius: 40.097, maxLod: 2 },
  { id: 'caldera', label: '环形火山口', group: 'land', height: 47.492, radius: 99.587, maxLod: 2 },
  { id: 'ambercap', label: '蜜色伞群', group: 'forest', height: 0.107, radius: 0.173, maxLod: 1 },
  { id: 'chanterelle', label: '鸡油菌丛', group: 'forest', height: 0.165, radius: 0.212, maxLod: 1 },
  { id: 'inkcap', label: '长裙墨伞', group: 'forest', height: 0.194, radius: 0.104, maxLod: 1 },
  { id: 'lilac', label: '紫罗兰菇', group: 'forest', height: 0.198, radius: 0.192, maxLod: 1 },
  { id: 'brackets', label: '层层云芝', group: 'forest', height: 1, radius: 0.483, maxLod: 1 },
  { id: 'hollow', label: '苔衣空心树桩', group: 'forest', height: 1.035, radius: 1.369, maxLod: 1 },
  { id: 'buttress', label: '板根群', group: 'forest', height: 1.468, radius: 2.814, maxLod: 1 },
  { id: 'snag', label: '雷击枯树', group: 'forest', height: 7.165, radius: 2.046, maxLod: 1 },
  { id: 'kindling', label: '风折枯枝', group: 'forest', height: 0.158, radius: 0.61, maxLod: 1 },
  { id: 'moss-bed', label: '星芒苔原', group: 'forest', height: 0.229, radius: 0.501, maxLod: 1 },
  { id: 'acorns', label: '橡实与壳斗', group: 'forest', height: 0.043, radius: 0.075, maxLod: 1 },
  { id: 'cones', label: '松果', group: 'forest', height: 0.123, radius: 0.096, maxLod: 1 },
  { id: 'fiddlehead', label: '蜷叶蕨芽', group: 'forest', height: 0.786, radius: 0.371, maxLod: 1 },
  { id: 'maidenhair', label: '铁线蕨', group: 'forest', height: 0.383, radius: 0.687, maxLod: 1 },
  { id: 'clover', label: '林间酢浆草', group: 'forest', height: 0.229, radius: 0.318, maxLod: 1 },
  { id: 'ivy', label: '抱树常春藤', group: 'forest', height: 2.293, radius: 0.426, maxLod: 1 },
  { id: 'wisteria', label: '藤萝花帘', group: 'forest', height: 1.794, radius: 0.935, maxLod: 1 },
  { id: 'bamboo', label: '竹影小径', group: 'forest', height: 7.657, radius: 2.559, maxLod: 1 },
  { id: 'berries', label: '野莓丛', group: 'forest', height: 0.889, radius: 0.713, maxLod: 1 },
  { id: 'bells', label: '蓝铃花径', group: 'forest', height: 0.569, radius: 0.393, maxLod: 1 },
  { id: 'lily', label: '橙星卷丹', group: 'forest', height: 0.978, radius: 0.58, maxLod: 1 },
  { id: 'scallop', label: '霞纹扇贝', group: 'shore', height: 0.07, radius: 0.123, maxLod: 1 },
  { id: 'whelk', label: '蜜糖螺壳', group: 'shore', height: 0.167, radius: 0.107, maxLod: 1 },
  { id: 'mussels', label: '贻贝礁', group: 'shore', height: 0.411, radius: 0.465, maxLod: 1 },
  { id: 'barnacles', label: '藤壶群落', group: 'shore', height: 0.066, radius: 0.335, maxLod: 1 },
  { id: 'tidepool', label: '月牙潮池', group: 'shore', height: 0.827, radius: 2.117, maxLod: 1 },
  { id: 'tide-reef', label: '碎浪礁群', group: 'shore', height: 1.268, radius: 2.148, maxLod: 1 },
  { id: 'wrack', label: '海漂木与藻带', group: 'shore', height: 0.197, radius: 1.144, maxLod: 1 },
  { id: 'beach-rose', label: '滨海玫瑰', group: 'shore', height: 1.029, radius: 0.938, maxLod: 1 },
  { id: 'bindweed', label: '滨旋花', group: 'shore', height: 0.157, radius: 0.519, maxLod: 1 },
  { id: 'lilies', label: '白花海水仙', group: 'shore', height: 0.673, radius: 0.506, maxLod: 1 },
  { id: 'dune-grass', label: '银穗滨麦', group: 'shore', height: 1.316, radius: 0.635, maxLod: 1 },
  { id: 'pandanus', label: '露兜灌丛', group: 'shore', height: 1.52, radius: 1.18, maxLod: 1 },
  { id: 'banyan', label: '千根古榕', group: 'trees', height: 19.439, radius: 11.735, maxLod: 2 },
  { id: 'sakura', label: '薄红山樱', group: 'trees', height: 7.084, radius: 6.079, maxLod: 2 },
  { id: 'willow', label: '垂丝柳', group: 'trees', height: 9.081, radius: 5.811, maxLod: 2 },
  { id: 'flame', label: '凤凰木', group: 'trees', height: 8.92, radius: 8.753, maxLod: 2 },
  { id: 'palm', label: '弯月椰树', group: 'trees', height: 12.564, radius: 4.813, maxLod: 2 },
];

export const ATLAS_SPECIES_BY_ID: ReadonlyMap<string, AtlasSpeciesMeta> = new Map(
  ATLAS_SPECIES_META.map((s) => [s.id, s]),
);
