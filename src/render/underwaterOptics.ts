/**
 * 统一水下光学融景模块（Underwater Optics）。
 *
 * 根治水下高模（CoralReefLayer 30 款珊瑚礁、MarineLifeLayer 7 款海洋生物）
 * 在水下沿用空气直晒光照导致“对比度过高、色彩刺眼、像贴纸一样格格不入”的问题：
 *   - 潜入水下（submerged = 1）：
 *       1. Beer-Lambert 水体红/绿/蓝光谱衰减（红光优先衰减，色彩自然融进清透青绿海水）；
 *       2. 柔化光比 + 青碧水体环境回光，消除过硬黑影与刺眼高光；
 *       3. 投射动态水波焦散光斑到珊瑚礁、海龟与鲸鱼背脊；
 *       4. 按视线距离平滑混入与 ocean.ts 同源的青碧水体散射雾 haze（近清远朦）；
 *   - 水面之上（submerged = 0）：
 *       对水下浅滩珊瑚礁（shallowAtten = true）施加柔和浅水青碧色温吸收，透过水面自然协调。
 *
 * 全程使用 three/tsl 节点（WebGPU WGSL + WebGL2 GLSL 双端兼容），零纹理开销。
 */

import {
  MeshStandardNodeMaterial,
  Vector3,
  type Material,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
} from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  renderGroup,
  sin,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { Vec3 } from '../core/vec3.ts';

type V = Node<'vec3'>;

export interface UnderwaterAttachOptions {
  /** 是否在非潜入（水上俯瞰浅滩）时保留浅水青绿吸收。 */
  readonly shallowAtten?: boolean;
  /** 是否为半透明/自发光海洋生物（如月光水母），保留部分自发光不被完全压暗。 */
  readonly bioluminescent?: boolean;
}

export class UnderwaterOptics {
  readonly submerged = uniform(0).setGroup(renderGroup);
  readonly eyeDepth = uniform(0).setGroup(renderGroup);
  readonly day = uniform(1).setGroup(renderGroup);
  readonly time = uniform(0).setGroup(renderGroup);
  readonly up = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  readonly sunDir = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  readonly forward = uniform(new Vector3(0, 0, -1)).setGroup(renderGroup);
  readonly cameraPhase = uniform(new Vector3(0, 0, 0)).setGroup(renderGroup);

  update(
    isSubmerged: boolean,
    eyeDepthMeters: number,
    upDir: Vec3,
    sunDirection: Vec3,
    timeSec: number,
    forwardDir?: Vec3,
    cameraPos?: Vec3,
  ): void {
    this.submerged.value = isSubmerged ? 1 : 0;
    this.eyeDepth.value = Math.max(0, eyeDepthMeters);
    this.up.value.set(upDir[0], upDir[1], upDir[2]);
    this.sunDir.value.set(sunDirection[0], sunDirection[1], sunDirection[2]);
    if (forwardDir) this.forward.value.set(forwardDir[0], forwardDir[1], forwardDir[2]);
    if (cameraPos) {
      // Float64 周期取模后锚定焦散到世界坐标，避免游泳平移时焦散随镜头漂移
      const period = Math.PI * 20;
      const wrap = (v: number) => (((v * 0.85) % period) + period) % period;
      this.cameraPhase.value.set(wrap(cameraPos[0]), wrap(cameraPos[1]), wrap(cameraPos[2]));
    }
    this.time.value = timeSec;
    const mu = upDir[0] * sunDirection[0] + upDir[1] * sunDirection[1] + upDir[2] * sunDirection[2];
    const t = Math.max(0, Math.min(1, (mu + 0.12) / 0.33));
    this.day.value = t * t * (3 - 2 * t);
  }

  /** 将统一水下光谱衰减、焦散与水体散射雾注入标准节点材质的出射光阶段。 */
  attach(material: MeshStandardNodeMaterial, opts: UnderwaterAttachOptions = {}): void {
    const shallowAtten = opts.shallowAtten === true;
    const bio = opts.bioluminescent === true;
    const prevSetup = material.setupLighting.bind(material);

    material.setupLighting = (builder) => {
      const lit = prevSetup(builder) as V;
      const dist = length(positionWorld);
      const ray = normalize(positionWorld);

      // 与 ocean.ts 完全对齐的水体散射雾底色与 Beer-Lambert 吸收系数
      const scatterBase = vec3(0.004, 0.126, 0.175)
        .mul(this.day.mul(0.97).add(0.03))
        .mul(exp(this.eyeDepth.mul(-0.036)));
      const light = max(smoothstep(14, 50, this.eyeDepth), float(1).sub(this.day));
      const cone = smoothstep(0.52, 0.98, dot(ray, this.forward));
      const lampPower = light.mul(cone.mul(0.9).add(0.1));
      const haze = scatterBase.mul(dot(ray, this.up).mul(0.48).add(0.96))
        .add(vec3(0.003, 0.026, 0.042).mul(lampPower));

      // 局部水深与 Beer-Lambert 光谱吸收（与 ocean.ts 同步，消除珊瑚/鱼群与海床亮度割裂）
      const localDepth = max(float(0), this.eyeDepth.sub(dot(positionWorld, this.up)));
      const depthAbsorb = exp(vec3(-0.19, -0.062, -0.041).mul(localDepth.min(35)));
      const viewT = exp(vec3(-0.19, -0.062, -0.041).mul(dist));

      // 柔和动态焦散波纹投射到朝向水面的珊瑚/鱼背上（锚定世界坐标相位）
      const upFace = clamp(dot(normalize(normalWorld), this.up), 0, 1);
      const p = positionWorld.mul(0.85).add(this.cameraPhase);
      const tSlow = this.time.mul(0.9);
      const cWaveA = sin(p.x.mul(1.7).add(p.z.mul(1.2)).add(tSlow))
        .add(sin(p.z.mul(1.9).sub(p.x.mul(0.9)).sub(tSlow.mul(0.8))));
      const cWaveB = sin(p.x.mul(2.8).sub(p.z.mul(2.1)).add(tSlow.mul(1.3)));
      const causticMask = float(1).sub(smoothstep(0.04, 0.55, abs(cWaveA.mul(0.65).add(cWaveB.mul(0.35)))))
        .mul(upFace)
        .mul(exp(localDepth.mul(-0.08)))
        .mul(float(1).sub(smoothstep(10, 28, dist)))
        .mul(this.day);

      // 柔化水下光比：自动潜水探照灯补光保证深海/夜间珊瑚与鱼群同海床协调可见
      const diveLift = vec3(0.022, 0.075, 0.095).mul(lampPower).mul(exp(dist.mul(-0.08)));
      const softLit = lit
        .mul(bio ? float(0.88) : float(0.72))
        .mul(depthAbsorb)
        .add(scatterBase.mul(bio ? float(0.30) : float(0.36)))
        .add(diveLift)
        .mul(causticMask.mul(0.48).add(0.92));

      // 潜入水下：随视线距离平滑融入青碧水下散射雾
      const underwaterColor = mix(haze, softLit, viewT);

      if (shallowAtten) {
        // 水面之上俯瞰浅滩珊瑚：略降红通道与过强对比，与翡翠海水浑然一体
        const aboveShallow = lit.mul(vec3(0.76, 0.90, 0.92)).add(vec3(0.015, 0.055, 0.06).mul(this.day));
        return mix(aboveShallow, underwaterColor, this.submerged);
      }

      return mix(lit, underwaterColor, this.submerged);
    };
  }
}

/**
 * 将 GLTFLoader 解析出的骨骼生物 MeshStandardMaterial 安全升级为保留全部属性与骨骼支持
 * 的 MeshStandardNodeMaterial，并绑定统一水下光学节点。
 */
export function applyUnderwaterToSkinnedRoot(
  root: Object3D,
  optics: UnderwaterOptics,
  bioluminescent = false,
): MeshStandardNodeMaterial[] {
  const converted = new Map<Material, MeshStandardNodeMaterial>();
  const created: MeshStandardNodeMaterial[] = [];
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const convertOne = (mat: Material): Material => {
      const existing = converted.get(mat);
      if (existing) return existing;
      if (mat instanceof MeshStandardNodeMaterial) {
        optics.attach(mat, { bioluminescent });
        converted.set(mat, mat);
        return mat;
      }
      const src = mat as MeshStandardMaterial;
      const nodeMat = new MeshStandardNodeMaterial();
      nodeMat.name = src.name;
      if (src.color) nodeMat.color.copy(src.color);
      if (src.emissive) nodeMat.emissive.copy(src.emissive);
      nodeMat.emissiveIntensity = src.emissiveIntensity ?? 1;
      nodeMat.roughness = src.roughness ?? 0.82;
      nodeMat.metalness = src.metalness ?? 0;
      nodeMat.opacity = src.opacity;
      nodeMat.transparent = src.transparent;
      nodeMat.alphaTest = src.alphaTest;
      nodeMat.depthWrite = src.depthWrite;
      nodeMat.side = src.side;
      nodeMat.vertexColors = src.vertexColors;
      if (src.map) nodeMat.map = src.map;
      if (src.normalMap) nodeMat.normalMap = src.normalMap;
      if (src.roughnessMap) nodeMat.roughnessMap = src.roughnessMap;
      if (src.emissiveMap) nodeMat.emissiveMap = src.emissiveMap;
      optics.attach(nodeMat, { bioluminescent });
      converted.set(mat, nodeMat);
      created.push(nodeMat);
      return nodeMat;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertOne);
    } else {
      mesh.material = convertOne(mesh.material);
    }
  });
  return created;
}
