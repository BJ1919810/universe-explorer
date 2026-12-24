/**
 * 将经典 Three.js Material（或材质数组）安全升级为 TSL MeshStandardNodeMaterial。
 *
 * 注意：仅在调用方需要注入 setupLighting / setupLightingModel 等节点钩子时使用。
 * 返回的 `owned` 列表仅包含本次新建的节点材质；调用方释放时只调用 `mat.dispose()`，
 * 绝不销毁仍由源 GLTF / AssetStore 持有的纹理贴图。
 */

import {
  MeshStandardNodeMaterial,
  type Material,
  type MeshStandardMaterial,
} from 'three/webgpu';

export interface ConvertedMaterial {
  readonly material: MeshStandardNodeMaterial;
  readonly owned: boolean;
}

export interface ConvertedMaterialSlot {
  readonly material: MeshStandardNodeMaterial | MeshStandardNodeMaterial[];
  readonly owned: MeshStandardNodeMaterial[];
}

export function convertToStandardNodeMaterial(source: Material): ConvertedMaterial {
  if (source instanceof MeshStandardNodeMaterial) {
    return { material: source, owned: false };
  }
  const src = source as Partial<MeshStandardMaterial> & Material;
  const mat = new MeshStandardNodeMaterial();
  mat.name = src.name ?? '';
  if (src.color) mat.color.copy(src.color);
  if (src.emissive) mat.emissive.copy(src.emissive);
  if (src.emissiveIntensity !== undefined) mat.emissiveIntensity = src.emissiveIntensity;
  if (src.roughness !== undefined) mat.roughness = src.roughness;
  if (src.metalness !== undefined) mat.metalness = src.metalness;
  if (src.opacity !== undefined) mat.opacity = src.opacity;
  if (src.transparent !== undefined) mat.transparent = src.transparent;
  if (src.alphaTest !== undefined) mat.alphaTest = src.alphaTest;
  if (src.depthWrite !== undefined) mat.depthWrite = src.depthWrite;
  if (src.side !== undefined) mat.side = src.side;
  if (src.vertexColors !== undefined) mat.vertexColors = src.vertexColors;
  if (src.map) mat.map = src.map;
  if (src.normalMap) mat.normalMap = src.normalMap;
  if (src.roughnessMap) mat.roughnessMap = src.roughnessMap;
  if (src.metalnessMap) mat.metalnessMap = src.metalnessMap;
  if (src.emissiveMap) mat.emissiveMap = src.emissiveMap;
  if (src.alphaMap) mat.alphaMap = src.alphaMap;
  return { material: mat, owned: true };
}

export function convertMaterialSlot(slot: Material | Material[]): ConvertedMaterialSlot {
  const owned: MeshStandardNodeMaterial[] = [];
  if (Array.isArray(slot)) {
    const cache = new Map<Material, MeshStandardNodeMaterial>();
    const out = slot.map((item) => {
      const cached = cache.get(item);
      if (cached) return cached;
      const converted = convertToStandardNodeMaterial(item);
      cache.set(item, converted.material);
      if (converted.owned) owned.push(converted.material);
      return converted.material;
    });
    return { material: out, owned };
  }
  const converted = convertToStandardNodeMaterial(slot);
  if (converted.owned) owned.push(converted.material);
  return { material: converted.material, owned };
}
