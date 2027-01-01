/**
 * 地表材质（TSL 节点材质）与水面材质。
 *
 * 约束：WebGPURenderer 不编译 GLSL 字符串，自定义着色一律用 TSL，
 * 这样同一份节点图可以同时产出 WGSL（WebGPU）与 GLSL（WebGL2 回退）。
 *
 * M1.5：shaded 模式接入大气空气透视。
 *   final = surfaceRadiance · T(distance) + inscatter(distance)
 * 宜居世界由 applyViewPath 合成完整出射光，含镜面分量。
 * 其他材质保留旧的 albedo 透射与 emissive 合成。
 *
 * M2.1：反照率改为「气候驱动的生物群系分层」，不再只按高程分带：
 *   - 逐顶点温度/湿度（由 TerrainSource.sampleClimate 产出）决定基础色相；
 *   - 高程只在带内做微调（雪线、裸岩），避免山地被整片刷成一种颜色；
 *   - 坡度仍参与压暗，但幅度收敛（M2.0 复核发现过强压暗会让陡坡塌成死黑）。
 *
 * 体积水下着色与海面材质由 ocean.ts 共同管理。
 */

import { Data3DTexture, LinearFilter, MeshStandardNodeMaterial, RepeatWrapping, Vector3, type Material } from 'three/webgpu';
import {
  attribute,
  clamp,
  color,
  dot,
  exp,
  float,
  length,
  mix,
  abs,
  mx_noise_float,
  normalWorld,
  normalize,
  pow,
  sin,
  positionWorld,
  smoothstep,
  renderGroup, uniform,
  texture,
  texture3D,
  transformNormalToView,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { mulberry32 } from '../core/hash.ts';
import { applyViewPath, directGain, filterSun } from './daylight.ts';
import { attachStylizedLighting } from './stylizedLighting.ts';
import { createOcean } from './ocean.ts';
import { woodlandColor, woodlandFloorDetail, woodlandMap } from './woodland.ts';
import type { AtmosphereNodes } from './atmosphere.ts';
import { CLIMATE_THRESHOLDS } from '../planet/climate.ts';
import type { SurfaceStyle } from '../universe/bodies.ts';
import type { PilotDensityField } from './ecology/pilotDensity.ts';
import type { PlanetshineState } from './planetshine.ts';

export type DebugMode = 'shaded' | 'lod' | 'normals' | 'albedo' | 'light';

const LOD_PALETTE = [
  0x4e79a7, 0xf28e2b, 0xe15759, 0x76b7b2, 0x59a14f, 0xedc948, 0xb07aa1, 0xff9da7, 0x9c755f,
  0xbab0ac, 0x1f77b4, 0xff7f0e, 0x2ca02c, 0xd62728, 0x9467bd, 0x8c564b, 0x17becf, 0xbcbd22,
  0x7f7f7f, 0x393b79,
];

/** 生物群系基础色（sRGB 十六进制）。 */
const BIOME_COLORS = {
  sand: 0xd8c48a,
  dryGrass: 0xb2a05a,
  grass: 0x6d8a4a,
  forest: 0x3f6338,
  boreal: 0x3c5a4c,
  // 苔原：原值 0x7d8468 在低日照下会读成暗蓝灰，提亮并去蓝（V11 实测）
  tundra: 0x8f9578,
  rock: 0x7b7468,
  snow: 0xeef3f7,
  seabed: 0x3a4a52,
} as const;

/**
 * 生物群系分层着色。
 *
 * 温度 0..1（冷→热），湿度 0..1（干→湿）。
 * 分层用 smoothstep 混合而不是硬切换，这样相邻群系之间是渐变而非锯齿。
 */
export const biomeAlbedo = (seaLevel = 0) => {
  const temp = attribute('temperature', 'float');
  const moist = attribute('moisture', 'float');
  const elev = attribute('elevation', 'float').sub(seaLevel);
  const slope = attribute('slope', 'float');

  // 阈值直接取自 climate.ts 的分类阈值，保证「着色」与「HUD 显示的群系名」
  // 说的是同一件事（M2 复核发现两者一度不一致：HUD 说苔原、画面却是绿色）。
  const T = CLIMATE_THRESHOLDS;

  // 干旱区：荒漠 → 稀树草原 → 温带草原
  const arid = mix(
    color(BIOME_COLORS.sand),
    color(BIOME_COLORS.dryGrass),
    smoothstep(float(T.desertMoisture), float(T.desertMoisture + 0.14), moist),
  );
  const grassland = mix(
    arid,
    color(BIOME_COLORS.grass),
    smoothstep(float(T.desertMoisture + 0.1), float(T.steppeMoisture), moist),
  );
  // 湿润区：温带草原 → 温带森林 → 寒温带针叶林（温度越低越偏冷色）
  const forest = mix(
    color(BIOME_COLORS.forest),
    color(BIOME_COLORS.boreal),
    float(1).sub(smoothstep(float(T.tundraTemperature), float(T.borealTemperature), temp)),
  );
  const vegetated = mix(
    grassland,
    forest,
    smoothstep(float(T.steppeMoisture), float(T.steppeMoisture + 0.12), moist),
  );
  // 寒冷区：苔原 → 寒温带（按湿度阈值混合，避免误用温度阈值）
  const cold = mix(
    color(BIOME_COLORS.tundra),
    color(BIOME_COLORS.boreal),
    smoothstep(float(T.steppeMoisture - 0.10), float(T.steppeMoisture + 0.08), moist),
  );
  let base = mix(
    vegetated,
    cold,
    float(1).sub(smoothstep(float(T.tundraTemperature - 0.06), float(T.tundraTemperature + 0.04), temp)),
  );

  // 海拔修正：裸岩带与雪线覆盖植被色（引用 CLIMATE_THRESHOLDS 单一来源）
  const rocky = smoothstep(float(T.alpineAltitude - 800), float(T.alpineAltitude + 200), elev);
  base = mix(base, color(BIOME_COLORS.rock), rocky);
  const snowy = smoothstep(float(T.snowAltitude - 400), float(T.snowAltitude + 400), elev);
  base = mix(base, color(BIOME_COLORS.snow), snowy);
  // 极冷区覆雪：阈值与 climate.ts 的分类一致（temp < snowTemperature 即为冰雪），
  // 否则会出现「HUD 显示冰雪、画面却是绿色」的不一致。
  const polar = float(1).sub(smoothstep(float(T.snowTemperature - 0.04), float(T.snowTemperature + 0.02), temp));
  base = mix(base, color(BIOME_COLORS.snow), polar);

  // 海平面以下：海床（透过水体看到的底色）
  const seabed = mix(
    color(BIOME_COLORS.seabed),
    // 原 0x22333c 过于饱和的深蓝：远处海床在地平线上读成一道硬蓝线，不像海。
    color(0x415d63),
    smoothstep(float(0), float(300), float(0).sub(elev)),
  );
  // 注意：这里原先是**递减边界**的 smoothstep(0 → −60)，WebGL2 下行为未定义。
  // 统一改成「递增边界 + 显式取反」：elev 从 0 降到 −60 时权重从 0 升到 1。
  base = mix(base, seabed, float(1).sub(smoothstep(float(-60), float(0), elev)));

  // 陡坡露岩：坡度大时按坡向剥掉植被
  const bare = smoothstep(float(0.45), float(0.75), slope);
  base = mix(base, color(BIOME_COLORS.rock), bare);

  // 坡度压暗：保留层次但不压成死黑（M2.0 / WP4 收敛，陡崖交给冷蓝影色而非乘性压黑）
  const shade = clamp(float(1).sub(slope.mul(0.95)), 0.68, 1);
  // 轻微去饱和：地表反照率在本作的光照强度下容易过艳，
  // 与真实行星表面（沙、苔、森林）相比需要更灰一些。
  const lum = dot(base, vec3(0.2126, 0.7152, 0.0722));
  const desat = mix(base, vec3(lum, lum, lum), 0.22);
  return desat.mul(shade);
};

export class TerrainMaterials {
  private readonly shaded: MeshStandardNodeMaterial;
  private readonly normals: MeshStandardNodeMaterial;
  private readonly byLevel = new Map<number, MeshStandardNodeMaterial>();
  private mode: DebugMode = 'shaded';
  /**
   * 大气空气透视强度（0 = 完全关闭，1 = 完整）。
   * 用 uniform 而不是重建材质：重建材质会改变节点图，
   * 对照实验就变成了「换了一套渲染」，失去可比性。
   */
  private readonly atmosphereStrength = uniform(1).setGroup(renderGroup);
  /**
   * 相机在**天体固定系**中的位置（每帧更新）。
   * 瓦片几何是「相对瓦片中心」的，`positionWorld` 因此随相机移动；
   * 地表细节噪声必须建立在与相机无关的绝对位置上，否则纹理随相机游动。
   * 绝对位置 = normalize(positionWorld + 相机位置) × (天体半径 + 高程)。
   */
  private readonly cameraFixed = uniform(new Vector3()).setGroup(renderGroup);
  /** 相机坐标在 float64 下对微细节周期（19.2 m）取模后的局部偏移，彻底规避 ADR-012 FP32 块斑。 */
  private readonly cameraMod = uniform(new Vector3()).setGroup(renderGroup);
  private readonly rockMod = uniform(new Vector3()).setGroup(renderGroup);
  private readonly timeSec = uniform(0).setGroup(renderGroup);
  private readonly planetshineDir = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  private readonly planetshineColor = uniform(new Vector3(0.42, 0.72, 1.0)).setGroup(renderGroup);
  private readonly planetshineStrength = uniform(0).setGroup(renderGroup);
  private readonly lunarSunDir = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
  private readonly microTex: Data3DTexture;
  /** Keep the same shader when switching between spherical temperate worlds. */
  readonly bodyRadius = uniform(0).setGroup(renderGroup);
  private readonly seaLevel: number;
  /**
   * 细节分量开关（P0 对照实验用）。
   * none / coarse / fine / ripple / full —— 把方块伪影归因到具体分量，
   * 而不是靠猜测断定根因。
   */
  /**
   * 细节分量开关。**默认 none**：
   * 实测在行星级绝对坐标上做米级噪声一定会留下与坐标格点对齐的块斑
   * （ADR-012 记录：不仅 fine 波长，coarse 的 6 m 波长在近均匀雪面上同样可见），
   * 而它对观感的净收益远小于伪影的破坏。要恢复细节必须走 ADR-012 第 2 条：
   * 逐顶点烘焙或基于稳定 UV 的可平铺纹理。
   */
  public static detailMode: 'none' | 'coarse' | 'fine' | 'ripple' | 'full' = 'none';
  private readonly albedoOnly: MeshStandardNodeMaterial;
  private readonly lightOnly: MeshStandardNodeMaterial;
  /**
   * 水面材质（M2.2 / M3-A）。
   * 放在这里而不是由调用方单独创建：水面材质的菲涅尔与太阳高光依赖同一个大气节点，
   * 按天体各建一套时，让「地形材质」与「水面材质」成对出现可以避免两者用了
   * 不同天体的太阳方向。
   */
  readonly waterMaterial: MeshStandardNodeMaterial;
  readonly ocean?: ReturnType<typeof createOcean>;
  submerged = false;

  private readonly style: SurfaceStyle;
  private readonly woodland?:ReturnType<typeof woodlandMap>;
  private readonly atmosphere?: AtmosphereNodes;
  private pilotDensity: PilotDensityField | null = null;
  private pilotShaded: MeshStandardNodeMaterial | null = null;

  constructor(atmosphere?: AtmosphereNodes, bodyRadius = 6_371_000, seaLevel = 0, style: SurfaceStyle = 'temperate') {
    this.bodyRadius.value = bodyRadius;
    this.style = style;
    this.atmosphere = atmosphere;
    this.microTex = createMicroDetailTexture();
    if(style==='temperate') this.woodland=woodlandMap();
    this.seaLevel = seaLevel;
    this.shaded = this.makeShaded(atmosphere);
    this.normals = this.makeNormals();
    this.albedoOnly = this.makeAlbedoOnly();
    this.lightOnly = this.makeLightOnly();
    if (atmosphere && style === 'temperate') this.ocean = createOcean(atmosphere, this.atmosphereStrength, seaLevel);
    this.waterMaterial = this.ocean?.water ?? makeFallbackWaterMaterial();
  }

  /** 关闭大气空气透视，用于定位「画面发白/发光带」是否来自大气项。 */
  setAtmosphereEnabled(enabled: boolean): void {
    this.atmosphereStrength.value = enabled ? 1 : 0;
  }

  setMode(mode: DebugMode): void {
    this.mode = mode;
  }

  getMode(): DebugMode {
    return this.mode;
  }

  /** 标准非试点着色材质（供 WebGPU 巡航途中异步预热，避免离开试点星球抵达新星球时冷编译）。 */
  get standardShaded(): Material {
    return this.shaded;
  }

  /** 按调试模式与 LOD 层级取材质。 */
  forLevel(level: number): Material {
    if (this.mode === 'normals') return this.normals;
    if (this.mode === 'albedo') return this.albedoOnly;
    if (this.mode === 'light') return this.lightOnly;
    if (this.mode === 'lod') {
      let m = this.byLevel.get(level);
      if (m === undefined) {
        m = new MeshStandardNodeMaterial();
        m.colorNode = color(LOD_PALETTE[level % LOD_PALETTE.length]!);
        m.roughnessNode = float(0.95);
        m.metalnessNode = float(0);
        this.byLevel.set(level, m);
      }
      return m;
    }
    if (this.submerged && this.ocean) return this.ocean.bottom;
    if (this.pilotDensity !== null && this.pilotShaded !== null) return this.pilotShaded;
    return this.shaded;
  }

  /**
   * ECO-01B-R2：只在试点开启时为当前天体创建带密度着色的材质变体；
   * 关闭/离开试点后销毁该变体，默认材质与资源完全不变。
   */
  setPilotDensity(field: PilotDensityField | null): void {
    if (this.pilotDensity === field) return;
    this.pilotDensity = field;
    this.pilotShaded?.dispose();
    this.pilotShaded = field === null ? null : this.makeShaded(this.atmosphere, field);
  }

  dispose(): void {
    this.pilotShaded?.dispose();
    this.pilotShaded = null;
    this.woodland?.dispose();
    this.microTex.dispose();
    this.shaded.dispose();
    this.normals.dispose();
    this.albedoOnly.dispose();
    this.lightOnly.dispose();
    if (this.ocean) this.ocean.dispose();
    else this.waterMaterial.dispose();
    for (const m of this.byLevel.values()) m.dispose();
    this.byLevel.clear();
  }

  /** 主材质：生物群系分层 + 大气空气透视。 */
  /**
   * 程序化地表细节增益（BUG-012）。
   *
   * 只调制反照率：在群系基色上叠一层**绝对位置**驱动的多尺度噪声。
   * 不同群系给不同幅度 —— 雪/沙细节弱（风成、冰晶细密），
   * 岩/草细节强（碎屑、草丛），这是「四种材质在近景可辨」的主要来源。
   *
   * 尺度：约 4.5 m 的斑块 + 约 0.6 m 的颗粒。1.7 m 眼高下两者都能看出。
   * 若直接用 positionWorld 会随相机移动（瓦片几何是中心相对的），所以先换回绝对位置。
   */
  private surfaceDetailGain() {
    const temp = attribute('temperature', 'float');
    const moist = attribute('moisture', 'float');
    const slope = attribute('slope', 'float');
    const elev = attribute('elevation', 'float');
    const dir = normalize(positionWorld.add(this.cameraFixed));
    // 噪声坐标**只能用 dir**，不能叠加 elevation（BUG-012 方块伪影的真正根因）：
    // elevation 是逐顶点属性，在每个三角形内部只是线性插值，
    // 它的梯度在三角形边界处不连续；把它带进噪声坐标，等于让噪声在每条边处错位，
    // 在接近均匀的亮面上（雪、沙）就显现成一块块与剖分对齐的方斑。
    // 用参考球面上的点采样即可：米级噪声对 3 km 起伏造成的水平偏移可以忽略。
    void elev;
    const absPos = dir.mul(this.bodyRadius);
    // 两个尺度的噪声：约 6 m 的斑块、约 0.4 m 的颗粒。
    const coarse = mx_noise_float(absPos.mul(0.16));
    // fine 的频率受 FP32 精度约束：绝对坐标 ≈6.4e6 m 处的间距约 0.5 m。
    // 原先取 2.30（波长 ≈0.43 m）小于一个间距 → 噪声输入被量化到 0.5 m 格点上，
    // 在均匀表面显现为方块（P0 实验已确认：仅开 fine 就复现，仅开 coarse 不复现）。
    // 取 0.45（波长 ≈2.2 m）约等于 4.4 个间距，量化误差落到不可见。
    const fine = mx_noise_float(absPos.mul(0.45));
    const mode = TerrainMaterials.detailMode;
    // 烘焙细节（`detail` 顶点属性）始终可用：它在 CPU 用 double 精度算出，
    // 不受绝对坐标 FP32 精度限制。`?detail=` 仍只控制片元噪声（诊断用）。
    const baked = attribute('detail', 'float');
    if (mode === 'none') {
      // 默认路径：只用烘焙细节，幅度按群系区分（沙/草强，雪弱，岩最强）。
      const bTemp = attribute('temperature', 'float');
      const bMoist = attribute('moisture', 'float');
      const bSlope = attribute('slope', 'float');
      const Tb = CLIMATE_THRESHOLDS;
      const bDry = float(1).sub(smoothstep(Tb.desertMoisture, Tb.steppeMoisture, bMoist));
      const bCold = float(1).sub(smoothstep(Tb.snowTemperature, Tb.tundraTemperature + 0.06, bTemp));
      const bRock = smoothstep(0.30, 0.58, bSlope);
      const bAmp = float(0.10)
        .add(bDry.mul(0.07))
        .add(bRock.mul(0.12))
        .sub(bCold.mul(0.055));
      // 岩石的**独立语言**：不只是幅度更大，而是多一层「裂隙压暗」——
      // 用 1−|baked| 在噪声过零处形成细暗线，模拟破碎岩面的缝隙。
      // 草地/沙地不做这一层，这是它们与岩石在近景可区分的关键。
      // Zero-mean crevice shading so coarse LOD tiles (baked = 0) never jump 20% darker.
      const creviceFade = smoothstep(0.005, 0.06, abs(baked));
      const crevice = float(1).sub(abs(baked)).mul(bRock).mul(creviceFade);
      return float(1).add(baked.mul(bAmp)).sub(crevice.mul(0.18));
    }
    const pattern =
      mode === 'coarse'
        ? coarse
        : mode === 'fine'
          ? fine
          : mode === 'ripple'
            ? float(0)
            : coarse.mul(0.58).add(fine.mul(0.42));

    // 风纹：沙地与雪脊共用的方向性纹理。
    // 相位扰动直接复用已算出的 coarse 噪声 —— 原先为扰动单独求一次噪声，
    // 把 V05/V10 的 GPU 帧时间从 1.65 ms 推到 7.77 ms；复用后回到 2 次求值。
    const ripple = sin(absPos.x.mul(1.15).add(absPos.z.mul(0.62)).add(coarse.mul(7.0)));

    // 群系权重（与 climate.ts 的分类阈值同源，见 biomeAlbedo）
    const T = CLIMATE_THRESHOLDS;
    // smoothstep 只接受递增边界；需要「越低越强」时显式写 1 − smoothstep。
    const dryness = float(1).sub(smoothstep(T.desertMoisture, T.steppeMoisture, moist));
    const flatness = float(1).sub(smoothstep(0.20, 0.42, slope));
    const sand = dryness.mul(flatness);
    const cold = float(1).sub(smoothstep(T.snowTemperature, T.tundraTemperature + 0.06, temp));
    // 雪山的「分层结构」不能只有雪：陡面必须露出裸岩。
    // 这样山体在任何光照下都能读出脊线与岩壁，而不是一整片白。
    const steepExposure = smoothstep(0.16, 0.42, slope).mul(cold);
    const rock = smoothstep(0.28, 0.56, slope).max(steepExposure);
    const grass = clamp(float(1).sub(sand).sub(cold).sub(rock), 0, 1);
    const wsum = sand.add(cold).add(rock).add(grass).max(1e-3);

    // 每种材质一个**独立语言**：不只是幅度不同，纹理结构与色相都不同。
    //   沙：风纹主导 + 暖调
    //   草：中频斑块 + 双色轻微偏移
    //   雪：几乎无颗粒 + 冷调 + 凹陷压暗
    //   岩：高频颗粒强 + 深色裂隙
    const rippleTerm = mode === 'ripple' || mode === 'full' ? ripple : float(0);
    const sandGain = rippleTerm.mul(0.42).add(pattern.mul(0.58)).mul(0.16).add(1);
    const grassGain = pattern.mul(0.20).add(1);
    const hollow = float(1).sub(smoothstep(0.02, 0.25, slope));
    // 雪面语言（BUG-012 第二轮）：不能只有极弱的整体调制。
    //   - 雪脊：低频风纹（sastrugi），幅度小但方向一致；
    //   - 微晶：高频颗粒，只在近处可见；
    //   - 凹陷：坡向低处压暗（雪坑的蓝影靠 tint 里的冷色补）。
    const snowGain = pattern.mul(0.13)
      .add(ripple.mul(0.055))
      .add(fine.mul(0.05))
      .add(1)
      .sub(hollow.mul(0.09));
    const rockGain = pattern.mul(0.30).add(fine.mul(0.10)).add(1);
    const gain = sandGain.mul(sand)
      .add(grassGain.mul(grass))
      .add(snowGain.mul(cold))
      .add(rockGain.mul(rock))
      .div(wsum);

    // 色相语言：沙偏暖、雪偏冷（蓝）、岩压暗、草保持中性。
    const tint = vec3(1, 1, 1)
      .add(vec3(0.070, 0.030, -0.045).mul(sand))
      .add(vec3(-0.030, -0.005, 0.080).mul(cold))
      .add(vec3(-0.010, -0.010, -0.020).mul(rock));
    return tint.mul(gain);
  }

  /** 与 CPU 植被完全相同的 128×128 密度纹理，按行星固定方向投影到试点切平面。 */
  private pilotDensityAlbedo(albedo: any, field: PilotDensityField): any {
    const dir = normalize(positionWorld.add(this.cameraFixed));
    // 投影/UV 只在 pilotDensity.uvNodes 里写一次：CPU 采样与这里取的是同一组 t1/t2。
    const { u, v, uv } = field.uvNodes(dir);
    const sample = texture(field.texture, uv);
    const distance = length(vec2(u, v));
    // Wave 2：密度场覆盖半径 86 m；染色在 54→86 m 平滑退回，与新旧植被过渡带同步。
    const mask = float(1).sub(smoothstep(field.maskStart, field.radius, distance));
    let tint = albedo;
    tint = mix(tint, tint.mul(vec3(0.84, 1.05, 0.72)), sample.r.mul(0.45));
    tint = mix(tint, tint.mul(vec3(1.08, 1.03, 0.86)), sample.g.mul(0.4));
    // Wave 1：林下腐殖/落叶——偏暖褐绿调制并轻叠暖底色，降低林内单调纯绿底感。
    tint = mix(tint, tint.mul(vec3(0.80, 0.74, 0.58)), sample.a.mul(0.60));
    tint = tint.add(vec3(0.030, 0.020, 0.008).mul(sample.a.mul(0.45)));
    // Wave 1：小径/裸土改为保留地表高频细节的乘性土色调制（先乘土色，再轻叠加暖色），
    // 不再用常量 0x6f5a3d 直接抹平 62% 的细节；顺序放在最后，避免林下腐殖把土路染绿。
    // R2.1 像素判据仍成立：裸土 R/B 更高、G 更低。
    tint = mix(tint, tint.mul(vec3(1.16, 0.56, 0.40)), sample.b.mul(0.95));
    tint = tint.add(vec3(0.035, 0.010, 0.004).mul(sample.b));
    return mix(albedo, tint, mask);
  }

  /** 每帧更新相机在天体固定系中的位置（同时在 float64 下折返微细节周期，保证 10 微米级地表锚定）。 */
  setCameraFixedPosition(p: readonly [number, number, number]): void {
    this.cameraFixed.value.set(p[0], p[1], p[2]);
    const period = 19.2;
    const wrap = (v: number) => ((v % period) + period) % period;
    this.cameraMod.value.set(wrap(p[0]), wrap(p[1]), wrap(p[2]));
    this.rockMod.value.set(p[0] % 8192, p[1] % 8192, p[2] % 8192);
  }

  /** 每帧同步连续时间（用于火山熔岩呼吸脉动与冰面动态反光）。 */
  setTime(seconds: number): void {
    this.timeSec.value = seconds;
  }

  /** 每帧更新无大气卫星的母星反照（地照/土照）与局部太阳方向。 */
  setPlanetshine(state: PlanetshineState): void {
    this.planetshineDir.value.set(state.direction[0], state.direction[1], state.direction[2]);
    this.planetshineColor.value.set(state.color[0], state.color[1], state.color[2]);
    this.planetshineStrength.value = state.strength;
    this.lunarSunDir.value.set(state.sunDirection[0], state.sunDirection[1], state.sunDirection[2]);
  }

  private baseColor() {
    if (this.woodland) {
      const p=normalize(positionWorld.add(this.cameraFixed)).mul(this.bodyRadius);
      return woodlandColor(this.woodland,p,biomeAlbedo(this.seaLevel),
        attribute('elevation','float').sub(this.seaLevel),attribute('temperature','float'),
        attribute('moisture','float'),attribute('slope','float'));
    }
    const elevation=attribute('elevation','float');
    const slope=attribute('slope','float');
    if(this.style==='ice'){
      const exposed=smoothstep(0.09,0.37,slope);
      const frost=smoothstep(-850,680,elevation).mul(float(1).sub(exposed.mul(0.82)));
      const dir=normalize(positionWorld.add(this.cameraFixed));
      const warp=mx_noise_float(dir.mul(18));
      const fault=abs(mx_noise_float(dir.mul(8).add(warp.mul(0.38))));
      const broken=mx_noise_float(dir.mul(4.4)).add(warp.mul(0.5));
      const crack=mix(float(1),smoothstep(0.006,0.06,fault),smoothstep(-0.56,0.32,broken).mul(0.82));
      const veins=abs(mx_noise_float(dir.mul(this.bodyRadius.div(170)).add(warp)));
      const near=float(1).sub(smoothstep(2500,12000,length(positionWorld)));
      const fine=abs(mx_noise_float(dir.mul(this.bodyRadius.div(14))));
      const grain=mix(float(1),smoothstep(0.003,0.075,veins).mul(0.7).add(smoothstep(0.002,0.075,fine).mul(0.3)),near.mul(0.66));
      const ice=mix(color(0x075179),color(0x95d7fc),frost.mul(0.88).add(0.09));
      return mix(color(0x165788),ice,crack.mul(grain));
    }
    if(this.style==='volcanic'){
      const dir=normalize(positionWorld.add(this.cameraFixed));
      const crest=smoothstep(-1400,2200,elevation);
      const crust=mix(color(0x141114),color(0x362b2c),crest);
      const scorched=mix(crust,color(0x4f2c1f),smoothstep(0.22,0.62,slope).mul(0.55));
      const n=mx_noise_float(dir.mul(42));
      return scorched.mul(n.mul(0.22).add(0.92));
    }
    if(this.style==='basalt'){
      const crest=smoothstep(-1700,2100,elevation);
      const ash=mix(color(0x1f212c),color(0x867077),crest);
      return mix(ash,color(0xc38a58),smoothstep(0.2,0.6,slope).mul(0.6));
    }
    if (this.style === 'lunar') {
      // WP5 霜月双海拔：近地深靛暗岩山脊 + 平滑冷青灰月壤；高空/轨道柔润霜白雕琢陨坑。
      const high = smoothstep(float(-2400), float(3800), elevation);
      const alt = length(this.cameraFixed).sub(this.bodyRadius);
      const highOrbit = smoothstep(10000, 26000, alt);
      const nearRegolith = mix(vec3(0.016, 0.030, 0.052), vec3(0.052, 0.078, 0.104), high);
      const nearCliff = vec3(0.006, 0.014, 0.036);
      const near = mix(nearRegolith, nearCliff, smoothstep(0.14, 0.44, slope));
      const farFrost = mix(vec3(0.52, 0.62, 0.74), vec3(0.80, 0.88, 0.96), high);
      const farCliff = mix(vec3(0.28, 0.36, 0.50), vec3(0.42, 0.52, 0.66), high);
      const far = mix(farFrost, farCliff, smoothstep(0.30, 0.62, slope));
      return mix(near, far, highOrbit);
    }
    const high = smoothstep(float(-2400),float(3800),attribute('elevation','float'));
    return mix(vec3(0.24,0.07,0.035),vec3(0.62,0.29,0.14),high);
  }

  /**
   * 相机相对周期 3D 纹理微细节（ADR-012 合规：float64 周期折返 + 可平铺 3D 纹理，零 FP32 块斑）。
   * 在 0–38 m 近景提供亚米级草绒 / 沙纹 / 红岩风蚀 / 玄武岩颗粒微法线与轻微反照率起伏。
   */
  private nearMicroDetail() {
    const dist = length(positionWorld);
    const fade = float(1).sub(smoothstep(10, 42, dist));
    const p = positionWorld.add(this.cameraMod);
    const coarse = texture3D(this.microTex, p.div(19.2), 0).xyz.sub(0.5);
    const fine = texture3D(this.microTex, p.div(2.4), 0).xyz.sub(0.5);
    const bumpStrength =
      this.style === 'volcanic'
        ? float(0.28)
        : this.style === 'lunar'
          ? float(0.20)
          : this.style === 'martian'
            ? float(0.24)
            : this.style === 'ice'
              ? float(0.16)
              : float(0.18);
    const perturb = coarse.mul(0.45).add(fine.mul(0.85)).mul(bumpStrength).mul(fade);
    const perturbedNormal = normalize(normalize(normalWorld).add(perturb));
    const grainAmp = this.style === 'lunar' ? float(0.11) : this.style === 'temperate' ? float(0.14) : float(0.18);
    const grainGain = float(1).add(coarse.x.mul(0.55).add(fine.y.mul(0.65)).mul(grainAmp).mul(fade));
    return { normal: transformNormalToView(perturbedNormal), world: perturbedNormal, gain: grainGain, fade };
  }

  /** Crushed stone, fracture seams and wind-free dust. All four periods
   * divide 8192 exactly so moving the camera across the wrap cannot slide
   * these features over the geometry. Coarse strata survive into mid-range. */
  private brokenStone() {
    const p = positionWorld.add(this.rockMod);
    const dist = length(positionWorld);
    const broad = texture3D(this.microTex, p.div(8192), 0).xyz.sub(0.5);
    const mid = texture3D(this.microTex, p.add(broad.mul(94)).div(1024), 0).xyz.sub(0.5);
    const grit = texture3D(this.microTex, p.add(mid.mul(7)).div(128), 0).xyz.sub(0.5);
    const close = float(1).sub(smoothstep(380, 2900, dist));
    const middle = float(1).sub(smoothstep(3500, 19500, dist));
    const noise = broad.mul(0.73).add(mid.mul(middle)).add(grit.mul(close).mul(0.78));
    const chips = texture3D(this.microTex, p.add(grit.mul(1.15)).div(16), 0).xyz.sub(0.5);
    const fine = float(1).sub(smoothstep(90, 410, dist));
    const chip = chips.mul(fine);
    const fault = smoothstep(0.07, 0.39, noise.x.add(chip.x.mul(0.68)));
    const bed = smoothstep(-0.42, 0.38, noise.y).mul(0.34).add(0.88);
    const dark = fault.mul(smoothstep(-0.18, 0.20, noise.z)).mul(0.25).add(chip.x.mul(0.16));
    const gain = mix(float(1), bed.sub(dark), float(1).sub(smoothstep(16000, 60000, dist)));
    const relief = noise.mul(0.52).add(chip.mul(0.60)).mul(middle.mul(0.24).add(0.063)).mul(float(1).sub(smoothstep(12000, 42000, dist)));
    return { gain, relief };
  }

  private makeShaded(atmosphere?: AtmosphereNodes, density: PilotDensityField | null = null): MeshStandardNodeMaterial {
    const m = new MeshStandardNodeMaterial();
    const micro = this.nearMicroDetail();
    const albedoBase = this.baseColor();
    let albedo = density === null
      ? albedoBase.mul(this.surfaceDetailGain()).mul(micro.gain)
      : this.pilotDensityAlbedo(albedoBase.mul(this.surfaceDetailGain()), density).mul(mix(float(1), micro.gain, float(0.45)));
    m.normalNode = micro.normal;
    if (this.style === 'lunar' || this.style === 'martian' || this.style === 'ice' || this.style === 'basalt') {
      const stone = this.brokenStone();
      // WP5：近地霜月收敛 brokenStone 过密碎颗粒，保留平滑冷青灰月壤与雕琢岩脊
      const lunarSmooth = this.style === 'lunar'
        ? float(1).sub(smoothstep(10000, 26000, length(this.cameraFixed).sub(this.bodyRadius))).mul(0.80)
        : float(0);
      albedo = albedo.mul(mix(stone.gain, float(1), lunarSmooth));
      m.normalNode = transformNormalToView(normalize(micro.world.add(stone.relief.mul(float(1).sub(lunarSmooth.mul(0.70))))));
    }
    if (atmosphere !== undefined) {
      const d = normalize(positionWorld);
      const shape = atmosphere.shape;
      const altitude = shape?.kind === 'oblate'
        ? length(atmosphere.cameraPlanetPos.mul(vec3(1, shape.a / shape.b, 1))).sub(atmosphere.planetRadius)
        : length(atmosphere.cameraPlanetPos).sub(atmosphere.planetRadius);
      // 高空深海海底被上方海面完全遮蔽：平滑过渡跳过海底重复云层光追
      const skipDeepSeaClouds =
        this.style === 'temperate'
          ? smoothstep(3500, 4800, altitude).mul(float(1).sub(smoothstep(float(this.seaLevel - 60), float(this.seaLevel - 15), attribute('elevation', 'float'))))
          : undefined;
      const air=atmosphere.transport(d,length(positionWorld),this.atmosphereStrength,true,skipDeepSeaClouds);
      // The hemispheric fill is intentionally playable at ground level. At
      // orbital distances attenuate it per fragment on the dark hemisphere.
      const up=normalize(positionWorld.add(atmosphere.cameraPlanetPos));
      const mu=dot(up,atmosphere.sunDirection);
      const orbit=smoothstep(18000,95000,altitude);
      const fill=mix(float(1),smoothstep(-0.28,0.42,mu).mul(0.89).add(0.11),orbit.mul(this.atmosphereStrength));
      if (this.style === 'temperate') {
        // 近地温带动漫唯美提纯（轨道自动平滑归零恢复真实物理色；仅在 ECO-01B 试点 54-86 m 半径内保持原样不破判据）
        const nearAnime = float(1).sub(smoothstep(10_000, 65_000, altitude));
        const animeWeight = density === null
          ? nearAnime
          : (() => {
              const pUv = density.uvNodes(up);
              const pilotMask = float(1).sub(smoothstep(density.maskStart, density.radius, length(vec2(pUv.u, pUv.v))));
              return nearAnime.mul(float(1).sub(pilotMask));
            })();
        const elev = attribute('elevation', 'float').sub(this.seaLevel);
        const lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        // WP4：近地收敛全局去饱和，提纯明快翠绿/暖阳嫩黄绿大色面，陡坡转冷青蓝雕琢崖影
        const vibrant = mix(vec3(lum, lum, lum), albedo, float(1.36));
        const shallowSandMask = float(1).sub(smoothstep(float(-14), float(-0.2), elev))
          .mul(smoothstep(float(-28), float(-6), elev));
        let animeCol = mix(vibrant.mul(vec3(1.00, 1.08, 0.94)), color(0xd2c494), shallowSandMask.mul(0.65));
        const cliffSlope = smoothstep(float(0.42), float(0.72), attribute('slope', 'float'));
        animeCol = mix(animeCol.mul(vec3(1.05, 1.10, 0.86)), animeCol.mul(vec3(0.74, 0.86, 1.08)), cliffSlope.mul(0.78));

        // ── 林缘地表层次（仅近景陆地 + 试点外生效，零影响 V01/Beach/V10/V12/ECO-01B） ──
        if (this.woodland) {
          const dist = length(positionWorld);
          const nearFloor = float(1).sub(smoothstep(55, 220, dist));
          const aboveSeaFloor = smoothstep(float(1.8), float(7.5), elev);
          const floorWeight = animeWeight.mul(nearFloor).mul(aboveSeaFloor);
          const worldPt = normalize(positionWorld.add(this.cameraFixed)).mul(this.bodyRadius);
          const wf = woodlandFloorDetail(
            this.woodland,
            worldPt,
            elev,
            attribute('temperature', 'float'),
            attribute('moisture', 'float'),
            attribute('slope', 'float'),
          );
          const suitFloor = wf.suitability.mul(floorWeight);
          const mp = positionWorld.add(this.cameraMod);
          const patchCoarse = texture3D(this.microTex, mp.div(19.2), 0).xyz.sub(0.5);
          const patchMid = texture3D(this.microTex, mp.div(4.8), 0).xyz.sub(0.5);
          const patchFine = texture3D(this.microTex, mp.div(2.4), 0).xyz.sub(0.5);
          const microGrain = clamp(float(1).add(patchMid.x.mul(0.28)).add(patchFine.y.mul(0.22)), 0.78, 1.24);

          // 1) 阳光林窗/草甸暖意起伏，打破均匀绿地毯
          const meadowTone = mix(
            animeCol.mul(vec3(0.92, 1.01, 0.90)),
            animeCol.mul(vec3(1.12, 1.07, 0.80)),
            clamp(patchCoarse.y.mul(0.9).add(0.45).add(wf.glade.mul(0.38)), 0, 1),
          );
          animeCol = mix(animeCol, meadowTone, suitFloor.mul(float(1).sub(wf.canopy)).mul(0.75));

          // 2) 林冠下的冷翠荫影（踏入树林即有清晰的明暗与冷暖对比）
          const canopyShade = animeCol.mul(vec3(0.68, 0.78, 0.66));
          animeCol = mix(animeCol, canopyShade, suitFloor.mul(wf.canopy).mul(0.62));

          // 3) 暖琥珀松针落叶腐殖层（紧收至林冠内部，避免中景平原出现棕色斑块）
          const litterCol = color(0x745030).mul(microGrain);
          const litterMask = suitFloor.mul(wf.litter).mul(smoothstep(float(0.32), float(0.72), wf.canopy)).mul(0.54);
          animeCol = mix(animeCol, litterCol, litterMask);

          // 4) 林缘根系裸土与微陡土坡
          const bankSlope = smoothstep(float(0.18), float(0.44), attribute('slope', 'float'));
          const soilMask = clamp(wf.soil.add(bankSlope.mul(0.30)), 0, 1).mul(suitFloor).mul(0.36);
          const soilCol = color(0x886c4e).mul(microGrain);
          animeCol = mix(animeCol, soilCol, soilMask);

          // 5) 土壤与落叶区加强微观起伏法线，让低角度晨夕日光（V04/V09）扫出肌理
          const tactileMask = clamp(litterMask.add(soilMask), 0, 1);
          const extraBump = patchMid.mul(0.55).add(patchFine.mul(0.9)).mul(tactileMask.mul(0.18)).mul(micro.fade);
          m.normalNode = transformNormalToView(normalize(micro.world.add(extraBump)));
          m.roughnessNode = mix(
            mix(float(0.87), float(0.78), suitFloor.mul(wf.canopy).mul(0.55)),
            float(0.95),
            tactileMask,
          );
        }

        albedo = mix(albedo, animeCol, animeWeight);
        const beam=directGain(mu,atmosphere.rayleigh.mul(atmosphere.scaleHeight));
        const nightLightPass = float(1).sub(smoothstep(-0.18, -0.05, mu))
          .mul(float(1).sub(smoothstep(4500, 16000, altitude)));
        attachStylizedLighting(m, 'terrain');
        filterSun(m, mix(vec3(1), beam, this.atmosphereStrength).mul(air.sunVisibility).max(vec3(nightLightPass)));
        // Removed uncorrelated orbital microTex forest/landTone modulation so continents
        // derive solely from ClimateField + woodlandMap + real terrain elevation at all altitudes.
        m.colorNode = albedo.mul(fill);
        applyViewPath(m,air.transmission,air.radiance);
      } else if (this.style === 'volcanic') {
        // 宏观板块大裂谷 + 近中景局部活跃裂隙带：保留 80%+ 深邃暗黑玄武岩焦壳，
        // 仅沿低洼构造缝透出锐利炽热熔金→深红岩浆脉与柔和余烬晕，层次通透不过曝。
        const dir = normalize(positionWorld.add(this.cameraFixed));
        const elev = attribute('elevation', 'float');
        const slope = attribute('slope', 'float');
        const warp = mx_noise_float(dir.mul(14));
        const riftA = abs(mx_noise_float(dir.mul(22).add(warp.mul(0.9))));
        const riftB = abs(mx_noise_float(dir.mul(78).add(warp.mul(1.4))));
        const macroCrack = float(1).sub(smoothstep(0.010, 0.075, riftA)).mul(0.65)
          .add(float(1).sub(smoothstep(0.008, 0.048, riftB)).mul(0.35));
        const basin = float(1).sub(smoothstep(-1600, 450, elev));

        // 近中景局部熔岩脉络（带宏观活跃区门控，避免铺满全屏发白）
        const absPos = dir.mul(this.bodyRadius);
        const nearWeight = float(1).sub(smoothstep(180, 1800, length(positionWorld)));
        const activeZone = smoothstep(0.14, 0.56, mx_noise_float(absPos.mul(0.0075)));
        const localWarp = mx_noise_float(absPos.mul(0.018));
        const localRiftA = abs(mx_noise_float(absPos.mul(0.032).add(localWarp.mul(0.75))));
        const localRiftB = abs(mx_noise_float(absPos.mul(0.078).sub(localWarp.mul(0.55))));
        const crackCore = float(1).sub(smoothstep(0.004, 0.028, localRiftA)).mul(0.95)
          .add(float(1).sub(smoothstep(0.003, 0.020, localRiftB)).mul(0.45));
        const crackRim = float(1).sub(smoothstep(0.018, 0.085, localRiftA)).mul(0.32);
        const flatPool = float(1).sub(smoothstep(0.22, 0.62, slope));
        const nearLava = crackCore.mul(activeZone).mul(flatPool.mul(0.75).add(0.25)).mul(nearWeight);
        const nearHalo = crackRim.mul(activeZone).mul(flatPool).mul(nearWeight);

        const pulse = sin(this.timeSec.mul(1.25).add(localWarp.mul(4.5))).mul(0.14).add(0.94);
        const lavaMask = macroCrack.mul(basin.mul(0.75).add(0.22)).add(nearLava).clamp(0, 1);
        const core = smoothstep(0.42, 0.92, lavaMask);
        const lavaGlow = mix(vec3(1.15, 0.14, 0.015), vec3(2.15, 0.92, 0.14), core)
          .mul(lavaMask)
          .add(vec3(0.55, 0.08, 0.012).mul(nearHalo))
          .mul(pulse);
        m.colorNode = albedo.mul(air.transmission).mul(fill);
        m.emissiveNode = air.radiance.add(lavaGlow.mul(air.transmission));
        m.roughnessNode = mix(float(0.86), float(0.38), lavaMask);
        m.metalnessNode = float(0);
        return m;
      } else if (this.style === 'ice') {
        // 极地冰原星：冰面菲涅尔天光/极光镜面反光 + 浅层幽蓝次表面透光 + 动态粗糙度
        const slope = attribute('slope', 'float');
        const iceSmooth = float(1).sub(smoothstep(0.08, 0.44, slope));
        const viewDir = normalize(positionWorld.negate());
        const ndotv = clamp(dot(viewDir, normalize(normalWorld)), 0, 1);
        const fresnel = pow(float(1).sub(ndotv), float(3.2));
        const auroraTint = mix(vec3(0.18, 0.72, 0.68), vec3(0.42, 0.76, 1.05), smoothstep(-0.08, 0.40, mu));
        const iceReflect = auroraTint.mul(fresnel).mul(iceSmooth).mul(0.55);
        const subSurface = vec3(0.03, 0.14, 0.24).mul(iceSmooth).mul(0.28);
        m.colorNode = albedo.mul(air.transmission).mul(fill);
        m.emissiveNode = air.radiance.add(iceReflect.add(subSurface).mul(air.transmission));
        m.roughnessNode = mix(float(0.56), float(0.14), iceSmooth);
        m.metalnessNode = float(0.06);
        return m;
      } else {
        m.colorNode = albedo.mul(air.transmission).mul(fill);
        m.emissiveNode = air.radiance;
      }
    } else if (this.style === 'ice') {
      const slope = attribute('slope', 'float');
      const iceSmooth = float(1).sub(smoothstep(0.08, 0.44, slope));
      const viewDir = normalize(positionWorld.negate());
      const ndotv = clamp(dot(viewDir, normalize(normalWorld)), 0, 1);
      const fresnel = pow(float(1).sub(ndotv), float(3.4));
      m.colorNode = albedo;
      m.emissiveNode = vec3(0.28, 0.62, 0.92).mul(fresnel).mul(iceSmooth).mul(0.32);
      m.roughnessNode = mix(float(0.54), float(0.16), iceSmooth);
      m.metalnessNode = float(0.05);
      return m;
    } else if (this.style === 'lunar') {
      const altitude = length(this.cameraFixed).sub(this.bodyRadius);
      const nearSurface = float(1).sub(smoothstep(10_000, 26_000, altitude));
      const nearDust = float(1).sub(smoothstep(1_800, 18_000, altitude));
      const valley = float(1).sub(smoothstep(-1400, 1800, attribute('elevation', 'float')));

      // Area-light planetshine bounce
      const N = normalize(normalWorld);
      const pWrap = clamp(dot(N, this.planetshineDir).mul(0.62).add(0.38), 0, 1);
      const earthshine = albedo.mul(this.planetshineColor).mul(vec3(0.46, 0.58, 0.86))
        .mul(pWrap).mul(this.planetshineStrength).mul(0.36);
      const penumbra = float(1).sub(smoothstep(-0.06, 0.35, dot(N, this.lunarSunDir)));
      const bounce = vec3(0.003, 0.008, 0.026).mul(penumbra).mul(nearSurface);

      // WP5：亮银青脊线边缘光（Rim），近地强化、高空平滑收敛
      const viewDir = normalize(positionWorld.negate());
      const ndotv = clamp(dot(viewDir, N), 0, 1);
      const fresnel = pow(float(1).sub(ndotv), float(3.2));
      const sunRim = smoothstep(-0.25, 0.55, dot(N, this.lunarSunDir));
      const parentRim = smoothstep(-0.20, 0.65, dot(N, this.planetshineDir)).mul(this.planetshineStrength);
      const rimMask = sunRim.mul(0.45).add(parentRim.mul(0.80)).clamp(0, 1);
      const rimTint = mix(vec3(0.72, 0.92, 1.18), this.planetshineColor.mul(1.30).min(vec3(1.20)), this.planetshineStrength);
      const rimGlow = rimTint.mul(fresnel).mul(rimMask).mul(0.20).mul(nearSurface);

      // 柔和湛蓝低空谷雾：集中于低洼谷地，随高度衰减
      const dist = length(positionWorld);
      const dustFactor = float(1).sub(exp(dist.mul(-0.00062))).mul(0.48).mul(nearDust)
        .mul(valley.mul(0.72).add(0.28));
      const towardParent = pow(clamp(dot(normalize(positionWorld), this.planetshineDir), 0, 1), float(2.8));
      const dustColor = mix(
        vec3(0.004, 0.022, 0.075),
        this.planetshineColor.mul(vec3(0.016, 0.048, 0.14)),
        this.planetshineStrength,
      ).add(this.planetshineColor.mul(towardParent).mul(this.planetshineStrength).mul(0.022));

      m.colorNode = albedo.mul(float(1).sub(dustFactor)).mul(vec3(0.88, 1.01, 1.14));
      m.emissiveNode = earthshine.add(bounce).add(rimGlow).mul(float(1).sub(dustFactor)).add(dustColor.mul(dustFactor));
      // 高空霜白陨坑叠加淡淡青蓝天际边缘（由大气/巨星晕与 rim 共同构成）
      m.roughnessNode = mix(float(0.94), float(0.78), float(1).sub(nearSurface));
      m.metalnessNode = float(0);
      return m;
    } else {
      m.colorNode = albedo;
    }
    m.roughnessNode = float(this.style === 'volcanic' ? 0.86 : 0.92);
    m.metalnessNode = float(0);
    return m;
  }

  /** 纯反照率（无光照、无大气）：判断「地表是否本来就该是黑的」。 */
  private makeAlbedoOnly(): MeshStandardNodeMaterial {
    const m = new MeshStandardNodeMaterial();
    m.colorNode = color(0, 0, 0);
    m.emissiveNode = this.baseColor();
    m.roughnessNode = float(1);
    m.metalnessNode = float(0);
    return m;
  }

  /** 仅光照（无大气空气透视）：判断「大气项是否吃掉了一切」。 */
  private makeLightOnly(): MeshStandardNodeMaterial {
    const m = new MeshStandardNodeMaterial();
    m.colorNode = this.baseColor();
    m.roughnessNode = float(0.92);
    m.metalnessNode = float(0);
    return m;
  }

  private makeNormals(): MeshStandardNodeMaterial {
    const m = new MeshStandardNodeMaterial();
    m.colorNode = attribute('normal', 'vec3').mul(0.5).add(0.5);
    m.roughnessNode = float(1);
    m.metalnessNode = float(0);
    return m;
  }
}

/** 可平铺 32³ 3D 随机微细节纹理（128 KB），配合 float64 周期折返消除近景光滑塑料感且零块斑。 */
const createMicroDetailTexture = (): Data3DTexture => {
  const N = 32;
  const data = new Uint8Array(N * N * N * 4);
  const rand = mulberry32(0x7e2a19d);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rand() * 256);
  const tex = new Data3DTexture(data, N, N, N);
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

/** 没有大气节点时的水面兜底（纯深蓝，不参与光照计算）。 */
const makeFallbackWaterMaterial = (): MeshStandardNodeMaterial => {
  const m = new MeshStandardNodeMaterial();
  m.colorNode = color(0x123246);
  m.roughnessNode = float(0.2);
  m.metalnessNode = float(0);
  m.transparent = true;
  m.opacityNode = float(0.85);
  m.depthWrite = false;
  return m;
};
