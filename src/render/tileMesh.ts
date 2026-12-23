/**
 * 瓦片 GPU 资源。
 *
 * 精度策略（AGENTS.md §4）：
 *  - 顶点缓冲存「相对瓦片中心」的 float32 坐标；
 *  - 瓦片中心以双精度保存在 CPU 侧；
 *  - 每帧把「瓦片中心 − 相机位置」在双精度下算好，再作为 mesh.position 交给 GPU。
 * GPU 全程只看到量级 ≈ 相机到瓦片距离的小数字，float32 的相对误差恒为 ~6e-8。
 */

import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3 } from 'three/webgpu';
import type { Material } from 'three/webgpu';
import type { Vec3 } from '../core/vec3.ts';
import type { TileMeshData } from '../planet/terrain.ts';

export class TileGpuResource {
  readonly key: string;
  readonly level: number;
  /** 瓦片中心，行星固定系，双精度。 */
  readonly center: Vec3;
  readonly byteLength: number;
  readonly mesh: Mesh;
  /** 水面网格（该瓦片无水下部分时为 null）。 */
  waterMesh: Mesh | null = null;
  private readonly geometry: BufferGeometry;
  private readonly waterGeometry: BufferGeometry | null;

  constructor(data: TileMeshData, level: number, material: Material) {
    this.key = data.key;
    this.level = level;
    this.center = data.center;
    this.byteLength = data.byteLength;

    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(data.positions, 3));
    g.setAttribute('normal', new BufferAttribute(data.normals, 3));
    // 烘焙细节属性（ADR-012）：CPU 端 double 精度算出，shader 只做插值。
    g.setAttribute('detail', new BufferAttribute(data.details, 1));
    g.setAttribute('elevation', new BufferAttribute(data.elevations, 1));
    g.setAttribute('slope', new BufferAttribute(data.slopes, 1));
    // 气候属性（M2.1）：生物群系着色需要逐顶点的温度与湿度。
    g.setAttribute('temperature', new BufferAttribute(data.temperatures, 1));
    g.setAttribute('moisture', new BufferAttribute(data.moistures, 1));
    g.setIndex(new BufferAttribute(data.indices, 1));

    // 包围球在「相对瓦片中心」的局部坐标里算，mesh.position 负责平移
    const sphere = new Sphere(new Vector3(0, 0, 0), 0);
    let r2 = 0;
    for (let i = 0; i < data.positions.length; i += 3) {
      const x = data.positions[i]!;
      const y = data.positions[i + 1]!;
      const z = data.positions[i + 2]!;
      const d = x * x + y * y + z * z;
      if (d > r2) r2 = d;
    }
    sphere.radius = Math.sqrt(r2);
    g.boundingSphere = sphere;

    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.matrixAutoUpdate = true;
    this.mesh.visible = false;
    // 阴影（M2.4）：瓦片既是投影体也是接收体。
    // 不标记的话渲染器不会把它写进阴影贴图，也不会采样阴影贴图。
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // 裙边是遮缝的双面墙。让它参加深度贴图会在自身和相邻地形上投出规则暗线。
    // Three 在 shadow pass 同步调用这对钩子，正常颜色 pass 仍绘制全部索引。
    if (data.gridIndexCount < data.indices.length) {
      this.mesh.onBeforeShadow = () => g.setDrawRange(0, data.gridIndexCount);
      this.mesh.onAfterShadow = () => g.setDrawRange(0, data.indices.length);
    }

    if (data.water !== null) {
      const wg = new BufferGeometry();
      wg.setAttribute('position', new BufferAttribute(data.water.positions, 3));
      wg.setAttribute('waterDepth', new BufferAttribute(data.water.depths, 1));
      wg.setIndex(new BufferAttribute(data.water.indices, 1));
      const sphere = new Sphere(new Vector3(0, 0, 0), 0);
      let wr2 = 0;
      for (let i = 0; i < data.water.positions.length; i += 3) {
        const x = data.water.positions[i]!;
        const y = data.water.positions[i + 1]!;
        const z = data.water.positions[i + 2]!;
        const d = x * x + y * y + z * z;
        if (d > wr2) wr2 = d;
      }
      sphere.radius = Math.sqrt(wr2);
      wg.boundingSphere = sphere;
      this.waterGeometry = wg;
      this.waterMesh = new Mesh(wg, material);
      this.waterMesh.matrixAutoUpdate = true;
      this.waterMesh.visible = false;
    } else {
      this.waterGeometry = null;
    }
  }

  setMaterial(material: Material): void {
    this.mesh.material = material;
  }

  /**
   * 水面网格（M2.2）。
   * 海平面球面，与地形共用同一张参数网格，因此岸线与地形严格对齐。
   */
  setWaterMesh(mesh: Mesh | null): void {
    this.waterMesh = mesh;
  }

  /** 把瓦片摆到「相对相机的位置」上。camera 为行星固定系双精度坐标。 */
  placeRelativeTo(camera: Vec3): void {
    this.mesh.position.set(
      this.center[0] - camera[0],
      this.center[1] - camera[1],
      this.center[2] - camera[2],
    );
    // 两个 Mesh 是场景中的同级节点，海面缓冲与地形共享同一个 double 中心。
    this.waterMesh?.position.copy(this.mesh.position);
  }

  dispose(): void {
    this.geometry.dispose();
    this.waterGeometry?.dispose();
  }
}
