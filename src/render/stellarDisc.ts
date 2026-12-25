import { setSkyDepth } from './skyDepth.ts';
import { AdditiveBlending, BackSide, Color, Mesh, MeshBasicNodeMaterial, SphereGeometry, Vector3 } from 'three/webgpu';
import {
  abs, cameraProjectionMatrix, dot, exp, float, length, max, mix,
  modelViewMatrix, modelWorldMatrixInverse, mx_noise_float, normalize, normalView,
  positionGeometry, positionLocal, positionViewDirection, smoothstep, uniform, vec3, vec4,
} from 'three/tsl';
import { deriveSeed, type BodyDefinition } from '../universe/bodies.ts';

interface SharedStellarGeometries {
  readonly small: SphereGeometry;
  readonly large: SphereGeometry;
  readonly glow: SphereGeometry;
  refs: number;
}

let sharedGeometries: SharedStellarGeometries | null = null;

function acquireSharedGeometries(): SharedStellarGeometries {
  if (sharedGeometries === null) {
    sharedGeometries = {
      small: new SphereGeometry(1, 32, 20),
      large: new SphereGeometry(1, 192, 128),
      glow: new SphereGeometry(2.45, 72, 48),
      refs: 0,
    };
  }
  sharedGeometries.refs++;
  return sharedGeometries;
}

function releaseSharedGeometries(geoms: SharedStellarGeometries): void {
  geoms.refs = Math.max(0, geoms.refs - 1);
  if (geoms.refs === 0 && sharedGeometries === geoms) {
    geoms.small.dispose();
    geoms.large.dispose();
    geoms.glow.dispose();
    sharedGeometries = null;
  }
}

export function stellarDiscSharedRefCount(): number {
  return sharedGeometries?.refs ?? 0;
}

const stellarSeed = (body: BodyDefinition): number => (deriveSeed(body.id, 'photosphere') % 4096) / 73;
const stellarTintHex = (body: BodyDefinition): number =>
  body.stellar?.tint ?? (body.id === 'sol:sun' ? 0xffe4bf : 0xffc286);

/** The opaque surface alone defines the angular radius and depth. All fields
 * use body coordinates, including when the parent switches reference frames. */
export class StellarDisc extends Mesh<SphereGeometry, MeshBasicNodeMaterial> {
  private readonly sharedGeoms: SharedStellarGeometries;
  private readonly small: SphereGeometry;
  private readonly large: SphereGeometry;
  private readonly glow: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  private readonly drift = uniform(new Vector3());
  private readonly resolved = uniform(0);
  /** 整盘统一的细节分辨率权重（由屏幕像素直径驱动），彻底消除 fwidth(p) 导致的“中间高模、外圈低模”硬切圆环。 */
  private readonly detailLevel = uniform(0);
  /** Uniform-driven per-star parameters so all stars share one compiled WGSL/GLSL pipeline. */
  private readonly seedNode = uniform(0);
  private readonly tintNode = uniform(new Color(0xffc286));
  private released = false;

  constructor(body: BodyDefinition, reversedDepth = true) {
    const geoms = acquireSharedGeometries();
    const m = new MeshBasicNodeMaterial();
    super(geoms.small, m);
    this.sharedGeoms = geoms;
    this.small = geoms.small;
    this.large = geoms.large;
    this.glow = new Mesh(geoms.glow, new MeshBasicNodeMaterial());
    this.frustumCulled = false;
    this.configure(body);

    const seed = this.seedNode;
    const tintRgb = this.tintNode.rgb;
    const p = normalize(positionLocal);
    const mu = dot(normalView, positionViewDirection).clamp(0, 1);

    // 整盘一致的多尺度对流光球（超米粒、对流涡旋、精细米粒与活动区黑子）
    // 仅在极窄临边（mu < 0.14）轻微柔和以防掠射闪烁，保证从盘心到边缘视觉精度完全统一。
    const grazingAA = smoothstep(0.02, 0.14, mu);
    const field = p.mul(5.4).add(seed);
    const flow = mx_noise_float(field.add(this.drift.mul(0.24)));
    const activity = mx_noise_float(field.mul(2.3).add(flow.mul(0.85)));
    const eddies = mx_noise_float(p.mul(36).add(flow.mul(2.8)).add(this.drift.mul(0.9)));
    const granules = mx_noise_float(p.mul(120).add(eddies.mul(1.6)).add(this.drift));
    const fine = mx_noise_float(p.mul(260).add(this.drift.mul(1.8)));

    const midDetail = eddies.mul(0.32).add(flow.mul(0.18));
    const fineGrain = mix(granules, fine, 0.42).mul(this.detailLevel).mul(grazingAA);

    // 黑子群仅由中尺度磁活动驱动（不与高频米粒耦合），确保整盘各处黑子分布自然、无径向消失断层
    const spotField = activity.add(eddies.mul(0.26));
    const penumbra = smoothstep(0.54, 0.68, spotField).mul(0.42);
    const umbra = smoothstep(0.67, 0.76, spotField).mul(0.46);
    const dark = penumbra.add(umbra).clamp(0, 0.86);

    // 亮斑（光斑/耀斑亮脊）：环绕黑子活动区的炽热磁脊
    const faculae = float(1).sub(abs(activity.sub(0.36)).mul(3.4).clamp(0, 1)).pow(3.2).mul(0.36);
    const heat = float(1.0).add(midDetail).add(fineGrain.mul(0.42)).add(faculae).max(0.25);

    // 物理 Eddington 临边昏暗：I(mu) = 0.34 + 0.66 * mu^0.62，连续平滑过渡，彻底消除“白心+黄环”断层
    const limbDarkening = mu.max(0.0001).pow(0.62).mul(0.66).add(0.34);
    const radiance = heat.mul(float(1).sub(dark)).mul(limbDarkening);

    // 连续黑体色温梯度：中心炽白微暖 → 中段金橙光球 → 临边深橙红色球层
    const chromoRim = tintRgb.mul(vec3(1.18, 0.44, 0.14));
    const midAmber = tintRgb.mul(vec3(1.06, 0.86, 0.58));
    const coreWhite = mix(tintRgb, vec3(1.05, 1.02, 0.96), 0.72);
    const radialHue = mix(
      chromoRim,
      mix(midAmber, coreWhite, smoothstep(0.22, 0.88, mu)),
      smoothstep(0.0, 0.32, mu),
    );
    const surfaceColor = radialHue.mul(radiance).mul(1.85);
    m.colorNode = mix(tintRgb.mul(5.2), surfaceColor, this.resolved);

    // 外层透明背面球壳承载：内色球层、卷曲磁力日珥环与精细羽状日冕流
    const shell = this.glow.material;
    // 反向深度（near→1，far→0）：把越界背面球壳钉回远平面内侧极小正深度，既不被 far 裁切，又保持在光球之后。
    const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionGeometry, 1)));
    shell.vertexNode = reversedDepth
      ? vec4(clip.x, clip.y, max(clip.z, clip.w.mul(1e-7)), clip.w)
      : vec4(clip.x, clip.y, clip.z.min(clip.w.mul(0.999999)), clip.w);
    setSkyDepth(shell, reversedDepth);

    const eye = modelWorldMatrixInverse.mul(vec4(0, 0, 0, 1)).xyz;
    const ray = normalize(positionLocal.sub(eye));
    const along = dot(eye, ray);
    const nearest = eye.sub(ray.mul(along.min(0)));
    const height = length(nearest).sub(1).max(0);
    const limb = normalize(nearest);

    // 真实日全食/太空摄影参考：细密羽状磁力冕流 + 贴边日珥弧 + 柔和宽广的外日冕薄纱
    const stream = mx_noise_float(limb.mul(12).add(seed).add(height.mul(1.6)).add(this.drift.mul(0.65)));
    const plumes = mx_noise_float(limb.mul(38).add(stream.mul(1.9)).add(height.mul(4.2)).sub(this.drift.mul(0.95)));
    const fineRays = mx_noise_float(limb.mul(96).add(plumes.mul(1.4)).add(height.mul(7.5)));

    const ridge = float(1).sub(abs(plumes).clamp(0, 1)).pow(3.6);
    const prominence = ridge
      .mul(smoothstep(0.08, 0.56, stream.add(0.32)))
      .mul(exp(height.mul(-15.0)))
      .mul(1.15);

    const feather = stream.mul(0.52).add(plumes.mul(0.28)).add(fineRays.mul(0.20)).add(0.62).max(0);
    const innerChromo = exp(height.mul(-95)).mul(0.92);
    const midCorona = exp(height.mul(-18)).mul(feather).mul(0.56);
    const outerVeil = exp(height.mul(-3.6)).mul(feather.mul(0.5).add(0.5)).mul(0.18);
    const edgeFade = float(1).sub(smoothstep(0.92, 1.42, height));

    const coronaTint = mix(
      tintRgb.mul(vec3(1.24, 0.56, 0.22)),
      mix(tintRgb, vec3(0.96, 0.94, 0.92), 0.52),
      smoothstep(0.03, 0.45, height),
    );
    const plasmaGlow = coronaTint
      .mul(innerChromo.add(midCorona).add(outerVeil).add(prominence))
      .mul(edgeFade);

    // 克制的视图空间横向光学光晕
    const centerView = modelViewMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const nearView = modelViewMatrix.mul(vec4(nearest, 1)).xyz;
    const dv = nearView.sub(centerView);
    const ax = abs(dv.x);
    const ay = abs(dv.y);
    // 细锐克制的横向光学星芒（参考 06）
    const anamorphic = exp(ay.mul(ay).mul(-140))
      .mul(exp(ax.mul(-2.2)))
      .mul(0.11)
      .mul(edgeFade);
    const flareTint = mix(tintRgb, vec3(0.76, 0.88, 1.0), 0.36);

    const outward = float(1).sub(smoothstep(0, 0.45, along));
    shell.colorNode = plasmaGlow.add(flareTint.mul(anamorphic)).mul(this.resolved).mul(outward);
    shell.side = BackSide;
    shell.transparent = true;
    shell.blending = AdditiveBlending;
    shell.depthWrite = false;
    this.glow.frustumCulled = false;
    this.glow.renderOrder = -8;
    this.glow.visible = false;
    this.add(this.glow);
  }

  /** Re-parameterize an existing StellarDisc for another star without recreating GPU pipelines. */
  configure(body: BodyDefinition): void {
    this.scale.setScalar(body.radius);
    this.seedNode.value = stellarSeed(body);
    this.tintNode.value.setHex(stellarTintHex(body));
  }

  updateDisc(pixels: number, time: number) {
    // 轨道视距（10–38 px）平滑展开光球与日冕；细节精度由整盘视直径统一驱动（28–160 px），绝不出现中心/外环割裂。
    const t = Math.max(0, Math.min(1, (pixels - 10) / 28));
    this.resolved.value = t * t * (3 - 2 * t);
    const d = Math.max(0, Math.min(1, (pixels - 28) / 132));
    this.detailLevel.value = d * d * (3 - 2 * d);
    this.glow.visible = t > 0;
    this.geometry = t > 0 ? this.large : this.small;
    this.drift.value.set(Math.sin(time * 0.032), Math.cos(time * 0.032), Math.sin(time * 0.019));
  }

  releaseResources() {
    if (this.released) return;
    this.released = true;
    this.material.dispose();
    this.glow.material.dispose();
    releaseSharedGeometries(this.sharedGeoms);
  }
}
