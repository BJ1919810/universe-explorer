import { setSkyDepth } from './skyDepth.ts';
import {
  AdditiveBlending, Color, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3,
} from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, exp, float, length, max, modelViewMatrix,
  positionGeometry, smoothstep, uniform, uv, vec4, viewportSize,
} from 'three/tsl';
import { LY, SKY_RANGE, type StellarNeighborhood } from '../universe/sector.ts';
import type { StarField } from './stars.ts';
import type { Vec3 } from '../core/vec3.ts';
import { galacticPosition } from '../universe/galaxy.ts';
import { galaxyAt, inDisk } from '../universe/group.ts';
import { createReflectionNebula } from './reflectionNebula.ts';
import { createClusterSky } from './clusterSky.ts';

/** 确定性 0..1 哈希，用于给旋臂星协分配 H-II 玫瑰/紫罗兰星云与蓝白星团色温。 */
const unitHash = (i: number, x: number, y: number, z: number): number => {
  const s = Math.sin(i * 12.9898 + x * 0.0017 + y * 0.0031 + z * 0.0023) * 43758.5453;
  return s - Math.floor(s);
};

/** Sparse, unresolved stellar associations. Split coordinates into integral
 * 1024 ly tiles and offsets so distant frame changes do not jitter the sky. */
function createDisk(region: StellarNeighborhood, plane: PlaneGeometry, reversedDepth: boolean) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('uv', plane.getAttribute('uv'));
  geometry.setIndex(plane.getIndex());
  const count = region.atlas.length;
  const attr = (name: string) => {
    const a = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute(name, a);
    return a;
  };
  const block = attr('sectorBlock'), offset = attr('sectorOffset'), color = attr('sectorTint');
  geometry.instanceCount = count;
  region.atlas.forEach((star, i) => {
    const [x, y, z] = galacticPosition(star);
    const bx = Math.floor(x / 1024), by = Math.floor(y / 1024), bz = Math.floor(z / 1024);
    block.setXYZ(i, bx, by, bz);
    offset.setXYZ(i, x - 1024 * bx, y - 1024 * by, z - 1024 * bz);
    const host = galaxyAt([x, y, z])!;
    const [u, , v] = inDisk(host, [x, y, z]);
    const warmth = Math.max(0, 1 - Math.hypot(u, v) / (16000 * host.scale));
    const light = 0.5 + 0.58 * (star.kelvin / 5800) ** 3;
    const h = unitHash(i, x, y, z);

    if (warmth < 0.42 && h < 0.11) {
      // 旋臂 H-II 玫瑰品红发射星云囊
      color.setXYZ(i, 1.48 * light, 0.36 * light, 0.94 * light);
    } else if (warmth < 0.48 && h < 0.17) {
      // 蓝紫反射星云与年轻电离区
      color.setXYZ(i, 0.72 * light, 0.52 * light, 1.46 * light);
    } else {
      // 暖金银心 → 电光蓝白旋臂过渡
      const r = (0.62 + 0.86 * warmth) * light;
      const g = (0.82 + 0.18 * warmth) * light;
      const b = (1.18 - 0.62 * warmth) * light;
      color.setXYZ(i, r, g, b);
    }
  });
  const sector = uniform(new Vector3()), local = uniform(new Vector3()), contrast = uniform(1);
  const surfaceGlow = uniform(0);
  const delta = attribute('sectorBlock', 'vec3').sub(sector).mul(1024)
    .add(attribute('sectorOffset', 'vec3').sub(local));
  const dist = length(delta);
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(delta.div(max(0.01, dist)), 1)));
  const material = new MeshBasicNodeMaterial();
  const distant = smoothstep(45000, 165000, dist);
  // Crisp star-scale quads instead of oversized blurry association discs (matches clusterSky.ts).
  const size = viewportSize.y.mul(0.0068).add(2.0).mul(float(1).sub(distant.mul(0.50)));
  material.vertexNode = clip.add(vec4(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(material, reversedDepth);
  const r2 = length(uv().sub(0.5)).mul(2).pow(2);
  // Sharp stellar pinpoint core + tight halo; minimal distant haze so spiral galaxies stay structured, never sticker-blurry.
  const core = exp(r2.mul(-260)).mul(float(0.42).add(surfaceGlow.mul(0.04)));
  const tightHalo = exp(r2.mul(-20)).mul(0.012);
  const haze = exp(r2.mul(-8.5)).mul(0.0045).mul(distant);
  const flux = float(1.75).div(float(1).add(dist.div(28000).pow(2)));
  const raw = attribute('sectorTint', 'vec3').mul(core.add(tightHalo).mul(flux).add(haze.div(float(1).add(dist.div(420000).pow(2))))).mul(contrast).mul(smoothstep(SKY_RANGE, 115, dist));
  // Inline HDR shoulder prevents white cotton-ball clipping at dense galactic cores.
  material.colorNode = raw.div(raw.mul(0.45).add(1));
  material.transparent = true;
  material.blending = AdditiveBlending;
  material.depthWrite = false;
  material.toneMapped = false;
  const disk = new Mesh(geometry, material);
  disk.frustumCulled = false;
  disk.renderOrder = -11;
  return {
    disk,
    contrast,
    surfaceGlow,
    bytes: count * 36,
    update([x, y, z]: Vec3) {
      sector.value.set(Math.floor(x / 1024), Math.floor(y / 1024), Math.floor(z / 1024));
      local.value.set(x, y, z).addScaledVector(sector.value, -1024);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** One camera-facing quad per address. Only the observer uniform changes
 * between rebases. CPU picking uses the same offsets, anchor and cutoff. */
export function createSectorSky(region: StellarNeighborhood, reversedDepth = true): StarField {
  const plane = new PlaneGeometry(2, 2);
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', plane.getAttribute('position'));
  g.setAttribute('uv', plane.getAttribute('uv'));
  g.setIndex(plane.getIndex());
  // Integer points inside a radius of 11.5 cells, allowing for cell jitter.
  const capacity = 25 ** 3;
  const coords = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const colors = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  g.setAttribute('offsetLY', coords);
  g.setAttribute('tint', colors);
  const eye = uniform(new Vector3());
  const contrast = uniform(1);
  const delta = attribute('offsetLY', 'vec3').sub(eye);
  const range = length(delta);
  const direction = delta.div(max(range, 1e-8));
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(direction, 1)));
  const energy = attribute('tint', 'vec3');
  // Compress inverse square flux for the display. The point spread function
  // remains compact even for a nearby unresolved primary.
  const flux = energy.x.mul(240).div(range.mul(range).max(0.000001));
  const intensity = flux.div(flux.add(1)).mul(1.52);
  const bright = smoothstep(0.55, 1.22, intensity);
  const peak = smoothstep(0.42, 1.62, flux);
  const size = intensity.mul(1.65).add(3.25).add(bright.mul(2.6)).add(peak.mul(6.8))
    .mul(viewportSize.y.div(1080).clamp(0.61, 1.55));
  const mat = new MeshBasicNodeMaterial();
  mat.vertexNode = clip.add(vec4(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(mat, reversedDepth);

  const q = uv().sub(0.5).mul(2);
  const r = length(q);
  const core = exp(r.mul(r).mul(-34)).mul(1.72).add(exp(r.mul(-5.4)).mul(0.17));
  // 亮星专属的锐利十字衍射星芒与轻微横向电影感拉丝光晕
  const spikeH = exp(abs(q.y).mul(-24)).mul(exp(abs(q.x).mul(-2.6)));
  const spikeV = exp(abs(q.x).mul(-24)).mul(exp(abs(q.y).mul(-2.8)));
  const spikes = spikeH.mul(0.20).add(spikeV.mul(0.14)).mul(bright);
  const light = core.add(spikes).add(peak.mul(0.052).mul(exp(r.mul(r).mul(-4))));

  const fade = float(1).sub(smoothstep(SKY_RANGE - 6, SKY_RANGE, range)).mul(smoothstep(0.0006, 0.001, range));
  mat.colorNode = energy.mul(light).mul(intensity.sqrt()).mul(contrast).mul(fade).mul(float(1).sub(smoothstep(0.84, 1, r)));
  mat.transparent = true;
  mat.blending = AdditiveBlending;
  mat.depthWrite = false;
  mat.toneMapped = false;
  const points = new Mesh(g, mat);
  points.frustumCulled = false;
  points.renderOrder = -10;
  let loaded: StellarNeighborhood['sky'] | null = null;
  let disposed = false;
  const color = new Color();
  const galaxy = createDisk(region, plane, reversedDepth);
  const cluster = createClusterSky(reversedDepth);
  const nebula = createReflectionNebula(reversedDepth);
  points.add(galaxy.disk, cluster.root, nebula.mesh);
  return {
    get instanceBytes() {
      return galaxy.bytes + nebula.bytes + coords.array.byteLength + colors.array.byteLength + cluster.bytes;
    },
    get clusterStats() {
      return cluster.stats;
    },
    clusterDetailWeight: (id) => cluster.detailWeight(id),
    setContrast(factor) {
      contrast.value = factor * region.skyWeight;
      galaxy.contrast.value = factor;
      nebula.contrast.value = factor;
      cluster.setContrast(factor);
    },
    setSurfaceGlow(factor: number) {
      galaxy.surfaceGlow.value = factor;
    },
    points,
    setObserver(position, dt = 0) {
      if (disposed) return;
      const observer = region.observer(position);
      galaxy.update(observer);
      nebula.update(observer);
      if (region.cluster.enabled) {
        cluster.update(region.cluster.current, region.clusterObserver(position), region.cluster.focalPx, dt);
      }
      if (region.sky !== loaded) {
        loaded = region.sky;
        const count = Math.min(loaded.length, capacity);
        g.instanceCount = count;
        for (let i = 0; i < count; i++) {
          const { star, position: p } = loaded[i]!;
          coords.setXYZ(i, p[0], p[1], p[2]);
          color.setHex(star.tint).multiplyScalar(0.4 + 0.8 * (star.mass / 1.9885e30) ** 2);
          const lum = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
          const sr = Math.max(0, lum + (color.r - lum) * 1.18);
          const sg = Math.max(0, lum + (color.g - lum) * 1.18);
          const sb = Math.max(0, lum + (color.b - lum) * 1.18);
          colors.setXYZ(i, sr, sg, sb);
        }
        coords.needsUpdate = colors.needsUpdate = true;
      }
      eye.value.set(position[0] / LY, position[1] / LY, position[2] / LY);
    },
    setFixedRotation([x, y, z, w]) {
      points.quaternion.set(-x, -y, -z, w);
    },
    setDistance(d) {
      points.scale.setScalar(d);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cluster.dispose();
      galaxy.dispose();
      nebula.dispose();
      g.dispose();
      mat.dispose();
      plane.dispose();
    },
  };
}
