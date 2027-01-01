/**
 * WP1 · 轻量选择性后处理与风格化胶片输出（纯 TSL 节点图，零手写 GLSL）。
 *
 * 设计要点：
 * - Three.js r187 已将 PostProcessing 更名为 RenderPipeline（同一实现）。
 * - 场景先渲染至 HalfFloat HDR 目标，Bloom 仅拾取 luminance > threshold 的
 *   云缘银边 / 大气弧 / 太阳与水面 glint；随后在同一个输出节点内完成风格化
 *   胶片曲线与清透冷影微调，替代纯 ACES 的发黄去饱和。
 * - 深空亮度掩码保证 lum < 0.008 的暗部严格归零，V01 保持墨黑零油膜。
 * - 启用后处理时 RenderPipeline 接管输出色彩变换（outputColorTransform=false），
 *   绝不叠加 renderer.toneMapping，杜绝双重 tone mapping。
 * - WebGL2 若不支持 HDR 渲染目标或编译失败，显式旁路直出并记录原因，不黑屏。
 */
import {
  NoToneMapping,
  RenderPipeline as PostProcessing,
  SRGBColorSpace,
  type PerspectiveCamera,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  max,
  min,
  mix,
  pass,
  renderOutput,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type UniformNode from 'three/src/nodes/core/UniformNode.js';

export interface PostProcessConfig {
  readonly threshold: number;
  readonly strength: number;
  readonly radius: number;
  readonly exposure: number;
  readonly vibrance: number;
  readonly shadowLift: readonly [number, number, number];
}

export const DEFAULT_POST_CONFIG: PostProcessConfig = {
  threshold: 1.24,
  strength: 0.16,
  radius: 0.56,
  exposure: 1.18,
  vibrance: 0.05,
  shadowLift: [0.005, 0.010, 0.020],
};

export interface PostProcessStats {
  readonly enabled: boolean;
  readonly active: boolean;
  readonly backend: 'webgpu' | 'webgl2';
  readonly reason: string;
  readonly config: PostProcessConfig;
  readonly disposed: boolean;
  readonly renderCount: number;
}

/** Quality tier / URL 开关联动：low 档或 ?post=0 严格旁路。 */
export function shouldEnablePost(options: {
  readonly requested: boolean;
  readonly quality: 'low' | 'medium' | 'high';
  readonly backend: 'webgpu' | 'webgl2';
}): boolean {
  if (!options.requested) return false;
  if (options.quality === 'low') return false;
  return options.backend === 'webgpu' || options.backend === 'webgl2';
}

/** Bloom 输入亮度软限幅：<= 1.2 原样保留，> 1.2 C1 平滑渐近至 2.4，防强太阳/冰面溢出成白雾团。 */
export function softCapBloomLum(lum: number): number {
  if (!Number.isFinite(lum) || lum <= 0) return 0;
  if (lum <= 1.2) return lum;
  const e = lum - 1.2;
  return 1.2 + (e / (e + 1.2)) * 1.2;
}

/** 深空亮度掩码：lum < 0.008 严格归零，0.008–0.016 平滑过渡（无硬边）。 */
export function deepSpaceMask(lum: number): number {
  if (!Number.isFinite(lum) || lum < 0.008) return 0;
  const t = Math.max(0, Math.min(1, (lum - 0.008) / 0.008));
  return t * t * (3 - 2 * t);
}

export class PostProcessPipeline {
  private readonly renderer: WebGPURenderer;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  private readonly backend: 'webgpu' | 'webgl2';
  private readonly config: PostProcessConfig;
  private readonly pipeline?: PostProcessing;
  private readonly scenePass?: ReturnType<typeof pass>;
  private readonly bloomNode?: ReturnType<typeof bloom>;
  private readonly exposureU: UniformNode<'float'>;
  private requested = true;
  private bypassReason = '';
  private disposed = false;
  private renderCount = 0;

  constructor(
    renderer: WebGPURenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    backend: 'webgpu' | 'webgl2',
    config: Partial<PostProcessConfig> = {},
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.backend = backend;
    this.config = { ...DEFAULT_POST_CONFIG, ...config };
    const exposure = uniform(this.config.exposure);
    this.exposureU = exposure;

    try {
      const pipeline = new PostProcessing(renderer);
      // 输出色彩变换由下方 renderOutput 节点显式控制，避免双重 tone mapping。
      pipeline.outputColorTransform = false;
      const scenePass = pass(scene, camera);
      const sceneColor = scenePass.getTextureNode('output');
      const scRgb = sceneColor.rgb;
      const scLum = dot(scRgb, vec3(0.2126, 0.7152, 0.0722));
      const excess = max(scLum.sub(1.2), 0);
      const cappedLum = min(scLum, float(1.2)).add(excess.div(excess.add(1.2)).mul(1.2));
      const lumScale = scLum.greaterThan(0.0001).select(cappedLum.div(scLum), float(1));
      const bloomSource = vec4(scRgb.mul(lumScale), sceneColor.a);
      const bloomNode = bloom(
        bloomSource,
        this.config.strength,
        this.config.radius,
        this.config.threshold,
      );
      const hdr = sceneColor.rgb.add(bloomNode.rgb);
      const x = hdr.mul(exposure);
      // ACES 高光肩部 + 更保色的 Reinhard 混合，避免高饱和天蓝/嫩绿被 ACES 去饱和发黄。
      const aces = clamp(
        x.mul(x.mul(2.51).add(0.03)).div(x.mul(x.mul(2.43).add(0.59)).add(0.14)),
        0,
        1,
      );
      const reinhard = x.div(x.add(1));
      const base = mix(aces, reinhard, float(0.22));
      const lum = dot(base, vec3(0.2126, 0.7152, 0.0722));
      const mid = smoothstep(0.05, 0.36, lum).mul(float(1).sub(smoothstep(0.68, 0.96, lum)));
      const graded0 = mix(vec3(lum), base, float(1).add(mid.mul(this.config.vibrance)));
      // 风格化胶片高光去红偏：暖金橘维持通透，但约束暮光高饱和红主导（VA-4 < 0.03）
      const warmExcess = smoothstep(0.08, 0.44, graded0.r.sub(max(graded0.g, graded0.b)))
        .mul(smoothstep(0.14, 0.62, lum));
      const graded = graded0.mul(vec3(
        float(1).sub(warmExcess.mul(0.34)),
        float(1).add(warmExcess.mul(0.08)),
        float(1).add(warmExcess.mul(0.10)),
      ));
      // 非深空暗部微冷抬升：基于 HDR 亮度，深空 lum < 0.008 严格不抬黑。
      const lumHdr = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
      const spaceMask = smoothstep(0.008, 0.016, lumHdr);
      const shadow = float(1).sub(smoothstep(0.014, 0.22, lum));
      const lift = vec3(...this.config.shadowLift).mul(shadow).mul(spaceMask);
      const output = renderOutput(vec4(clamp(graded.add(lift), 0, 1), sceneColor.a), NoToneMapping, SRGBColorSpace);
      output.premultipliedAlpha = false;
      pipeline.outputNode = output;
      this.pipeline = pipeline;
      this.scenePass = scenePass;
      this.bloomNode = bloomNode;
    } catch (err) {
      this.bypassReason = `PostProcessing 初始化失败，已旁路直出: ${String(err)}`;
      console.warn(this.bypassReason);
    }
  }

  setEnabled(enabled: boolean): void {
    this.requested = enabled;
  }

  setExposureScale(scale: number): void {
    if (this.disposed) return;
    const clamped = Number.isFinite(scale) ? Math.max(0.5, Math.min(2.0, scale)) : 1;
    this.exposureU.value = this.config.exposure * clamped;
  }

  setSize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.scenePass?.setSize(w, h);
    // BloomNode 在首次 updateBefore 后才建立模糊材质，之后由 RenderPipeline
    // 按 drawingBufferSize 自动同步；此处不得提前调用 bloom.setSize()。
    if (this.renderCount > 0) this.bloomNode?.setSize(w, h);
  }

  /** 渲染一帧；不可用时自动旁路 renderer.render，绝不抛出或黑屏。 */
  render(): void {
    if (this.disposed) return;
    this.renderCount++;
    if (!this.requested || !this.pipeline || this.bypassReason) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    try {
      this.pipeline.render();
    } catch (err) {
      this.bypassReason = `后处理渲染失败，已降级直出: ${String(err)}`;
      console.warn(this.bypassReason);
      this.renderer.render(this.scene, this.camera);
    }
  }

  stats(): PostProcessStats {
    return {
      enabled: this.requested,
      active: this.requested && this.pipeline !== undefined && this.bypassReason === '' && !this.disposed,
      backend: this.backend,
      reason: this.bypassReason,
      config: this.config,
      disposed: this.disposed,
      renderCount: this.renderCount,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bloomNode?.dispose();
    this.scenePass?.dispose();
    this.pipeline?.dispose();
  }
}
