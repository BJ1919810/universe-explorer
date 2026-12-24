/** One immutable terrain generation per body. The app can warm up one hidden replacement. */

import type { Mesh, Scene, WebGPURenderer } from 'three/webgpu';
import type { Vec3 } from '../core/vec3.ts';
import type { TileMeshData } from '../planet/terrain.ts';
import { createTerrainSource, type TerrainDescriptor, type RuntimeTerrainSource } from '../planet/source.ts';
import { TileManager, type TileManagerStats } from '../streaming/tileManager.ts';
import type { BodyDefinition } from '../universe/bodies.ts';
import { deriveSeed } from '../universe/bodies.ts';
import { createAtmosphereNodes, createSkyMesh, disposeSkyMesh, type AtmosphereNodes } from './atmosphere.ts';
import { TerrainMaterials } from './terrainMaterial.ts';
import { TileGpuResource } from './tileMesh.ts';

export interface BodyRuntimeOptions {
  /** Only for a synchronous sector switch, never a concurrently warming DEM. */
  readonly retiring?: BodyRuntime | undefined;
  readonly descriptor: TerrainDescriptor;
  readonly gridSize: number;
  readonly maxLevel: number;
  readonly splitThresholdPx: number;
  readonly workerCount: number;
  readonly maxConcurrentRequests: number;
  readonly maxQueuedRequests: number;
  readonly maxCacheBytes: number;
  readonly maxCacheEntries: number;
  readonly skirt: boolean;
}

/** 与 M1 默认值一致的兜底大气参数（气态天体或缺失时使用）。 */
const FALLBACK_ATMOSPHERE = {
  height: 100_000,
  scaleHeight: 8_500,
  rayleigh: [5.8e-6, 13.5e-6, 33.1e-6] as const,
  sunIntensity: 3.4,
};

export class BodyRuntime {
  readonly body: BodyDefinition;
  readonly terrain: RuntimeTerrainSource;
  readonly descriptor: TerrainDescriptor;
  readonly materials: TerrainMaterials;
  readonly atmosphere: AtmosphereNodes;
  readonly sky: Mesh;
  private readonly airMaterial: Mesh['material'];
  readonly tiles: TileManager;
  /** GPU 瓦片表：key → 资源。 */
  readonly gpuTiles = new Map<string, TileGpuResource>();
  private readonly drawn: TileGpuResource[] = [];
  private readonly scene: Scene;
  private gpuBytesValue = 0;
  private ownsVisuals = true;

  constructor(
    body: BodyDefinition,
    scene: Scene,
    _renderer: WebGPURenderer,
    options: BodyRuntimeOptions,
  ) {
    this.body = body;
    this.scene = scene;
    const params = body.terrain;
    if (params === null) {
      throw new Error(`body ${body.id} has no terrain; it must not have a BodyRuntime`);
    }
    this.descriptor = options.descriptor;
    if (this.descriptor.bodyId !== body.id || this.descriptor.params.bodyRadius !== body.radius)
      throw new Error('terrain belongs to another body');
    this.terrain = createTerrainSource(this.descriptor);
    const atmo = body.atmosphere ?? FALLBACK_ATMOSPHERE;
    const old=options.retiring;
    // Temperate worlds (both spherical and oblate) share one unified TSL node
    // graph parameterized by renderGroup uniforms. Reuse the compiled WebGPU
    // pipelines across sphere↔oblate handoffs (e.g. 0001 → Earth).
    const isOldTemperate = old && (old.body.surfaceStyle ?? 'temperate') === 'temperate';
    const isNewTemperate = (body.surfaceStyle ?? 'temperate') === 'temperate';
    if(old && old.ownsVisuals && old.scene===scene && body.atmosphere && old.body.atmosphere &&
      isOldTemperate && isNewTemperate &&
      old.body.atmosphere.height===body.atmosphere.height &&
      old.terrain.seaLevel===this.terrain.seaLevel) {
      old.setSubmerged(false);
      old.ownsVisuals=false;
      this.materials=old.materials;
      this.materials.bodyRadius.value=body.radius;
      this.atmosphere=old.atmosphere;
      this.atmosphere.planetRadius.value=body.radius;
      this.atmosphere.atmosphereRadius.value=body.radius+atmo.height;
      this.atmosphere.scaleHeight.value=atmo.scaleHeight;
      this.atmosphere.rayleigh.value.set(atmo.rayleigh[0],atmo.rayleigh[1],atmo.rayleigh[2]);
      this.atmosphere.sunIntensity.value=atmo.sunIntensity;
      this.atmosphere.setShape(this.terrain.shape,atmo.height,true);
      this.sky=old.sky;
    } else {
      const isTemperateAtmo = !body.surfaceStyle || body.surfaceStyle === 'temperate';
      const hasAlienCloudAtmo = !!body.atmosphere && (
        body.surfaceStyle === 'volcanic' || body.surfaceStyle === 'martian' || body.surfaceStyle === 'ice'
      );
      this.atmosphere = createAtmosphereNodes({
        height: atmo.height,
        scaleHeight: atmo.scaleHeight,
        rayleigh: [atmo.rayleigh[0], atmo.rayleigh[1], atmo.rayleigh[2]],
        sunIntensity: atmo.sunIntensity,
      }, this.terrain.shape, isTemperateAtmo || hasAlienCloudAtmo);
      this.materials = new TerrainMaterials(body.atmosphere ? this.atmosphere : undefined, body.radius, this.terrain.seaLevel, body.surfaceStyle);
      if (this.materials.ocean) scene.add(this.materials.ocean.habitat.group, this.materials.ocean.particles);
      const auroraMode = body.surfaceStyle === 'ice' ? 'ice' : isTemperateAtmo && body.atmosphere ? 'polar' : 'none';
      this.sky = createSkyMesh(this.atmosphere, body.radius, atmo.height, auroraMode);
      scene.add(this.sky);
    }
    this.atmosphere.clouds.spinAxis.value.set(...this.spinAxis);
    this.atmosphere.sunIntensity.value = atmo.sunIntensity;
    this.airMaterial = this.sky.material;
    this.sky.visible = false;
    this.sky.renderOrder = 10;

    this.tiles = new TileManager({
      terrain: this.terrain,
      descriptor: this.descriptor,
      lod: {
        maxLevel: options.maxLevel,
        splitThresholdPx: options.splitThresholdPx,
        mergeRatio: 0.5,
        maxLeaves: 700,
        bodyRadius: body.radius,
        gridSize: options.gridSize,
      },
      gridSize: options.gridSize,
      skirt: options.skirt,
      workerCount: options.workerCount,
      maxConcurrentRequests: options.maxConcurrentRequests,
      maxQueuedRequests: options.maxQueuedRequests,
      maxCacheBytes: options.maxCacheBytes,
      maxCacheEntries: options.maxCacheEntries,
      onReady: (key, data) => this.onTileReady(key, data),
      onEvict: (key) => this.onTileEvicted(key),
    });
  }

  get gpuBytes(): number {
    return this.gpuBytesValue;
  }

  stats(): TileManagerStats {
    return this.tiles.stats();
  }

  whenReady(): Promise<void> {
    return this.tiles.whenReady();
  }

  /** 设置为活动天体时的可见性。 */
  setActive(active: boolean): void {
    if (!active) this.tiles.suspend();
    this.sky.visible = active;
    if (!active && this.materials.ocean) {
      this.materials.ocean.habitat.group.visible = false;
      this.materials.ocean.particles.visible = false;
    }
    if (!active) this.hideTiles();
  }

  private hideTiles(): void {
    for (const res of this.drawn) {
      res.mesh.visible = false;
      if (res.waterMesh) res.waterMesh.visible = false;
    }
    this.drawn.length = 0;
  }

  /** New tiles start hidden. Only touch the old and new visible sets,
   * independent of the number of cached parents and off-screen leaves. */
  placeTiles(camera: Vec3, showTerrain: boolean, showWater: boolean): void {
    this.hideTiles();
    if (!showTerrain) return;
    for (const key of this.tiles.renderKeys()) {
      const res = this.gpuTiles.get(key);
      if (!res) continue;
      res.mesh.visible = true;
      if (res.waterMesh) res.waterMesh.visible = showWater;
      res.placeRelativeTo(camera);
      this.drawn.push(res);
    }
  }

  setSubmerged(submerged: boolean): void {
    const { ocean } = this.materials;
    if (!ocean) return;
    ocean.particles.visible = submerged;
    if (this.materials.submerged === submerged) return;
    this.materials.submerged = submerged;
    this.sky.material = submerged ? ocean.ceiling : this.airMaterial;
    for (const res of this.gpuTiles.values()) res.setMaterial(this.materials.forLevel(res.level));
  }

  get spinAxis(): [number, number, number] {
    const s = this.terrain.climate.params.spinAxis;
    return [s[0], s[1], s[2]];
  }

  /** 瓦片生成器种子（诊断用）。 */
  get seed(): number {
    return deriveSeed(this.body.id, 'terrain');
  }

  dispose(): void {
    this.hideTiles();
    this.tiles.dispose();
    this.gpuBytesValue = 0;
    if(!this.ownsVisuals)return;
    this.ownsVisuals=false;
    this.scene.remove(this.sky);
    if (this.materials.ocean) this.scene.remove(this.materials.ocean.habitat.group, this.materials.ocean.particles);
    this.materials.dispose();
    this.atmosphere.clouds.dispose();
    this.sky.material = this.airMaterial;
    disposeSkyMesh(this.sky);
  }

  private onTileReady(key: string, data: TileMeshData): void {
    const existing = this.gpuTiles.get(key);
    if (existing !== undefined) {
      this.gpuBytesValue -= existing.byteLength;
      this.scene.remove(existing.mesh);
      if (existing.waterMesh !== null) this.scene.remove(existing.waterMesh);
      existing.dispose();
      this.gpuTiles.delete(key);
    }
    const level = Number(key.split('/')[1] ?? 0);
    const res = new TileGpuResource(data, level, this.materials.forLevel(level));
    if (res.waterMesh !== null) {
      res.waterMesh.material = this.materials.waterMaterial;
      res.waterMesh.renderOrder = 12;
      this.scene.add(res.waterMesh);
    }
    this.gpuTiles.set(key, res);
    this.gpuBytesValue += res.byteLength;
    this.scene.add(res.mesh);
  }

  private onTileEvicted(key: string): void {
    const res = this.gpuTiles.get(key);
    if (res === undefined) return;
    this.gpuBytesValue -= res.byteLength;
    this.scene.remove(res.mesh);
    if (res.waterMesh !== null) this.scene.remove(res.waterMesh);
    res.dispose();
    this.gpuTiles.delete(key);
  }
}
