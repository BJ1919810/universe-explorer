/**
 * 加载失败/关闭试验时的程序化替身。
 *
 * 与旧程序化植被同样的原则：一个替身类型共享一份几何与材质，
 * 用 InstancedMesh 一次绘制；失败路径有界，不会为每株创建 Mesh。
 * 顶点色渐变让替身在截图中可辨认为「程序化」，但仍有植被/岩石轮廓。
 */
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  MeshStandardNodeMaterial,
  Object3D,
  type Group,
} from 'three/webgpu';
import type { Placement } from './pilotPlacements.ts';

export type FallbackKind = 'flower' | 'tree' | 'rock';

interface FallbackTemplate {
  readonly geometry: BufferGeometry;
  readonly material: MeshStandardNodeMaterial;
  /** 模型最低点到原点的距离，用于贴地。 */
  readonly baseOffset: number;
}

const COLORS: Record<FallbackKind, { bottom: number; top: number }> = {
  flower: { bottom: 0x5e7a44, top: 0xece7d2 },
  tree: { bottom: 0x3c5436, top: 0x5f7f52 },
  rock: { bottom: 0x776f5e, top: 0xa39a84 },
};

const makeTemplate = (kind: FallbackKind): FallbackTemplate => {
  const geometry =
    kind === 'flower' ? new ConeGeometry(0.16, 0.55, 5, 1, true)
      : kind === 'tree' ? new ConeGeometry(1.35, 8.2, 7, 1, false)
        : new DodecahedronGeometry(0.75, 0);
  if (kind === 'flower') geometry.translate(0, 0.275, 0);
  if (kind === 'tree') geometry.translate(0, 4.1, 0);
  if (kind === 'rock') geometry.translate(0, 0.55, 0);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const bounds = geometry.boundingBox;
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const bottom = new Color(COLORS[kind].bottom);
  const top = new Color(COLORS[kind].top);
  const tint = new Color();
  const minY = bounds?.min.y ?? 0;
  const maxY = bounds?.max.y ?? 1;
  const span = Math.max(1e-4, maxY - minY);
  for (let i = 0; i < position.count; i++) {
    const t = Math.max(0, Math.min(1, (position.getY(i) - minY) / span));
    tint.copy(bottom).lerp(top, t);
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));

  const material = new MeshStandardNodeMaterial();
  material.name = 'fallback-' + kind;
  material.vertexColors = true;
  material.roughness = 0.92;
  material.metalness = 0;
  if (kind === 'flower') material.side = DoubleSide;
  return {
    geometry,
    material,
    baseOffset: -minY,
  };
};

const templates: Partial<Record<FallbackKind, FallbackTemplate>> = {};

/** 生成一个实例化替身批次；实例缓冲由调用方 dispose()。 */
export const createFallbackBatch = (
  kind: FallbackKind,
  placements: readonly Placement[],
  groundHeight: (x: number, z: number) => number,
  root: Group,
): InstancedMesh => {
  const template = (templates[kind] ??= makeTemplate(kind));
  const mesh = new InstancedMesh(template.geometry, template.material, Math.max(1, placements.length));
  mesh.name = 'fallback:' + kind;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const dummy = new Object3D();
  placements.forEach((placement, index) => {
    dummy.position.set(
      placement.x,
      groundHeight(placement.x, placement.z) + template.baseOffset * placement.scale,
      placement.z,
    );
    dummy.rotation.set(0, placement.yaw, 0);
    dummy.scale.setScalar(placement.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.count = placements.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  root.add(mesh);
  return mesh;
};

/** 释放模块级共享模板；原型销毁时调用一次。 */
export const disposeFallbackTemplates = (): void => {
  for (const kind of Object.keys(templates) as FallbackKind[]) {
    const template = templates[kind];
    if (template === undefined) continue;
    template.geometry.dispose();
    template.material.dispose();
    delete templates[kind];
  }
};
