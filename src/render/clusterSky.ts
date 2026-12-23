import { setSkyDepth } from './skyDepth.ts';
import {
  AdditiveBlending, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector3,
} from 'three/webgpu';
import {
  attribute, cameraProjectionMatrix, exp, float, length as nodeLength, max, modelViewMatrix,
  positionGeometry, sin, smoothstep, uniform, uv, vec2, vec3, vec4, viewportSize,
} from 'three/tsl';
import { clusterDelta, type ClusterPoint, type GalaxyRecord } from '../universe/cluster.ts';
import { CLUSTER_BUDGET } from '../universe/clusterCatalog.ts';
import type { LoadedCatalog, LoadedGalaxyDetail } from '../universe/clusterClient.ts';
import { SKY_RANGE } from '../universe/sector.ts';

const ramp = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const base = (plane: PlaneGeometry) => {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', plane.getAttribute('position'));
  g.setAttribute('uv', plane.getAttribute('uv'));
  g.setIndex(plane.getIndex());
  return g;
};
const material = () => {
  const m = new MeshBasicNodeMaterial();
  m.transparent = true;
  m.blending = AdditiveBlending;
  m.depthWrite = false;
  m.toneMapped = false;
  return m;
};

function detailVisual(plane: PlaneGeometry, host: GalaxyRecord, d: LoadedGalaxyDetail, reversedDepth: boolean) {
  const data = d.render!;
  const g = base(plane);
  g.setAttribute('diskBlock', new InstancedBufferAttribute(data.blocks, 3));
  g.setAttribute('diskOffset', new InstancedBufferAttribute(data.offsets, 3));
  g.setAttribute('diskTint', new InstancedBufferAttribute(data.colors, 3));
  g.instanceCount = d.cells.length / 3;
  const block = uniform(new Vector3()), local = uniform(new Vector3()), opacity = uniform(0);
  const delta = attribute('diskBlock', 'vec3').sub(block).mul(1024).add(attribute('diskOffset', 'vec3').sub(local));
  const dist = nodeLength(delta);
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(delta.div(max(0.01, dist)), 1)));
  const m = material();
  const distant = smoothstep(45000, 165000, dist);
  const size = viewportSize.y.mul(0.0185).add(2.4).mul(float(1).sub(distant.mul(0.62)));
  m.vertexNode = clip.add(vec4(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(m, reversedDepth);
  const r = nodeLength(uv().sub(0.5)).mul(2);
  const glow = exp(r.mul(r).mul(-5.2)).mul(0.00145).add(exp(r.mul(r).mul(-460)).mul(0.125));
  const haze = exp(r.mul(r).mul(-4.6)).mul(0.024).mul(distant);
  const flux = float(1.55).div(float(1).add(dist.div(24000).pow(2)));
  m.colorNode = attribute('diskTint', 'vec3')
    .mul(glow.mul(flux).add(haze.div(float(1).add(dist.div(360000).pow(2)))))
    .mul(opacity)
    .mul(smoothstep(SKY_RANGE, 115, dist));
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -12;
  return {
    host,
    mesh,
    bytes: data.blocks.byteLength + data.offsets.byteLength + data.colors.byteLength,
    fade: 0,
    desired: true,
    get weight() {
      return opacity.value;
    },
    update(eye: ClusterPoint, focal: number, contrast: number, dt: number) {
      this.fade = Math.max(0, Math.min(1, this.fade + (this.desired ? 1 : -1) * Math.max(0, dt) * 4));
      const [x, y, z] = clusterDelta(host.center, eye);
      block.value.set(Math.floor(x / 1024), Math.floor(y / 1024), Math.floor(z / 1024));
      local.value.set(x, y, z).addScaledVector(block.value, -1024);
      const px = (focal * host.radius) / Math.max(host.radius, Math.hypot(x, y, z));
      const weight = this.fade * ramp(16, 28, px);
      opacity.value = weight * contrast;
      mesh.visible = opacity.value > 0;
      return weight;
    },
    dispose() {
      mesh.removeFromParent();
      g.dispose();
      m.dispose();
    },
  };
}

/** Dynamic coarse galaxy proxies and up to three live detail atlases.
 * A bounded extra three atlases may fade out during replacement. */
export function createClusterSky(reversedDepth = true) {
  const plane = new PlaneGeometry(2, 2), root = new Group(), g = base(plane), cap = CLUSTER_BUDGET.proxies;
  const attr = (name: string, n: number) => {
    const a = new InstancedBufferAttribute(new Float32Array(cap * n), n);
    g.setAttribute(name, a);
    return a;
  };
  const directions = attr('clusterDirection', 3), major = attr('clusterMajor', 3),
    sizes = attr('clusterSize', 2), energy = attr('clusterEnergy', 1);
  const dir = attribute('clusterDirection', 'vec3'), axis = attribute('clusterMajor', 'vec3'),
    size = attribute('clusterSize', 'vec2');
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(dir, 1)));
  const viewAxis = modelViewMatrix.mul(vec4(axis, 0)).xy;
  const a = viewAxis.div(max(nodeLength(viewAxis), 0.00001));
  const uvPos = positionGeometry.xy.mul(size);
  const shift = vec2(a.x.mul(uvPos.x).sub(a.y.mul(uvPos.y)), a.y.mul(uvPos.x).add(a.x.mul(uvPos.y)));
  const m = material();
  m.vertexNode = clip.add(vec4(shift.mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(m, reversedDepth);

  // 程序化双旋臂星系代理：用复数倍角公式（无 atan/cos 依赖）生成真实旋臂、金核与玫瑰 H-II 亮结
  const q = uv().sub(0.5).mul(2);
  const r = nodeLength(q);
  const u = q.div(max(r, 0.001));
  const cos2 = u.x.mul(u.x).sub(u.y.mul(u.y));
  const sin2 = u.x.mul(u.y).mul(2);
  const twist = r.mul(5.2);
  const armWave = cos2.mul(sin(twist.add(1.5707963))).add(sin2.mul(sin(twist))).mul(0.5).add(0.5);
  const edge = float(1).sub(smoothstep(0.72, 1, r));
  const outer = exp(r.mul(r).mul(-3.6)).mul(edge);
  const arms = armWave.pow(2.4).mul(exp(r.mul(r).mul(-4.2))).mul(smoothstep(0.08, 0.28, r)).mul(edge);
  const hii = armWave.pow(5.2).mul(exp(r.mul(r).mul(-5.4))).mul(smoothstep(0.14, 0.36, r)).mul(edge);
  const core = exp(r.mul(r).mul(-32));

  m.colorNode = vec3(0.54, 0.74, 1.18).mul(outer.mul(0.18).add(arms.mul(0.42)))
    .add(vec3(1.12, 0.36, 0.78).mul(hii.mul(0.24)))
    .add(vec3(1.12, 0.82, 0.5).mul(core.mul(0.68)))
    .mul(attribute('clusterEnergy', 'float'));

  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -13;
  g.instanceCount = 0;
  root.add(mesh);
  root.visible = false;
  const details = new Map<string, ReturnType<typeof detailVisual>>();
  const weights = new Map<string, number>();
  let loaded: LoadedCatalog | undefined, contrast = 1, promotions = 0, demotions = 0, disposed = false;
  // Even a planetary flight barely moves a galaxy proxy. Keep the uploaded
  // attributes until the eye, lens, catalog, exposure or fade actually changes.
  const lastEye: ClusterPoint = { region: [0, 0, 0], local: [0, 0, 0] };
  let lastFocal = -1, lastContrast = -1, settling = false;
  const baseBytes =
    directions.array.byteLength + major.array.byteLength + sizes.array.byteLength + energy.array.byteLength;
  const clearDetails = () => {
    for (const d of details.values()) d.dispose();
    details.clear();
    weights.clear();
  };
  return {
    root,
    get bytes() {
      let total = baseBytes;
      for (const d of details.values()) total += d.bytes;
      return total;
    },
    get detailCount() {
      return details.size;
    },
    get proxyCount() {
      return g.instanceCount;
    },
    get stats() {
      let fadingDetails = 0;
      const detailWeights: { id: string; weight: number }[] = [];
      for (const [id, d] of details) {
        if (!d.desired) fadingDetails++;
        detailWeights.push({ id, weight: d.weight });
      }
      return {
        proxies: g.instanceCount,
        details: details.size,
        fadingDetails,
        promotions,
        demotions,
        detailWeights,
      };
    },
    detailWeight(id: string) {
      return details.get(id)?.weight ?? 0;
    },
    setContrast(v: number) {
      contrast = v;
    },
    update(snapshot: LoadedCatalog | undefined, eye: ClusterPoint, focal: number, dt: number) {
      if (disposed) return;
      if (snapshot === loaded && !settling && lastFocal === focal &&
          Math.abs(lastContrast - contrast) < 1e-5 &&
          Math.abs(lastEye.local[0] - eye.local[0]) < 1e-7 &&
          Math.abs(lastEye.local[1] - eye.local[1]) < 1e-7 &&
          Math.abs(lastEye.local[2] - eye.local[2]) < 1e-7 &&
          lastEye.region[0] === eye.region[0] && lastEye.region[1] === eye.region[1] && lastEye.region[2] === eye.region[2]) return;
      for (const i of [0, 1, 2] as const) {
        lastEye.region[i] = eye.region[i];
        lastEye.local[i] = eye.local[i];
      }
      lastFocal = focal;
      lastContrast = contrast;
      settling = false;
      root.visible = !!snapshot;
      if (snapshot !== loaded) {
        loaded = snapshot;
        const wanted = new Set((snapshot?.details ?? []).filter((d) => !!d.render).map((d) => d.id));
        for (const [id, d] of details) {
          const next = wanted.has(id);
          if (d.desired && !next) demotions++;
          else if (!d.desired && next) promotions++;
          d.desired = next;
        }
        for (const d of snapshot?.details ?? []) {
          if (!d.render || details.has(d.id)) continue;
          const host = snapshot!.proxies.find((p) => p.id === d.id);
          if (!host) continue;
          if (details.size >= 2 * CLUSTER_BUDGET.details) {
            const evict = [...details.entries()].filter(([, v]) => !v.desired).sort((a, b) => a[1].fade - b[1].fade)[0];
            if (evict) {
              evict[1].dispose();
              details.delete(evict[0]);
            } else continue;
          }
          const v = detailVisual(plane, host, d, reversedDepth);
          details.set(d.id, v);
          root.add(v.mesh);
          promotions++;
        }
      }
      weights.clear();
      for (const [id, d] of details) {
        weights.set(id, d.update(eye, focal, contrast, dt));
        if (d.fade !== (d.desired ? 1 : 0)) settling = true;
        if (!d.desired && d.fade === 0) {
          d.dispose();
          details.delete(id);
        }
      }
      let n = 0;
      for (const host of snapshot?.proxies ?? []) {
        if (host.legacy || n === cap) continue;
        const [dx, dy, dz] = clusterDelta(eye, host.center);
        const dist = Math.hypot(dx, dy, dz);
        // A disk no longer has an external silhouette for an internal observer.
        if (dist < host.radius) continue;
        const invD = 1 / dist;
        const dirX = dx * invD, dirY = dy * invD, dirZ = dz * invD;
        const ny = Math.cos(host.tilt), nz = Math.sin(host.tilt);
        // cross(dir, [0, ny, nz])
        let ax = dirY * nz - dirZ * ny;
        let ay = -dirX * nz;
        let az = dirX * ny;
        let aLen = Math.hypot(ax, ay, az);
        if (aLen < 1e-5) {
          // fallback cross(dir, [0,1,0] or [1,0,0])
          if (Math.abs(dirY) < 0.9) {
            ax = -dirZ; ay = 0; az = dirX;
          } else {
            ax = 0; ay = dirZ; az = -dirY;
          }
          aLen = Math.hypot(ax, ay, az);
        }
        const invA = aLen > 0 ? 1 / aLen : 1;
        const px = (focal * host.radius) / dist;
        const minor = Math.max(0.14, Math.abs(dirY * ny + dirZ * nz));
        const fade = (1 - (weights.get(host.id) ?? 0)) * contrast * ramp(0.3, 0.75, px);
        if (fade <= 0.0001) continue;
        directions.setXYZ(n, dirX, dirY, dirZ);
        major.setXYZ(n, ax * invA, ay * invA, az * invA);
        sizes.setXY(n, Math.max(1, px), Math.max(0.7, px * minor));
        energy.setX(n, fade * (0.12 + 0.88 * ramp(26, 90, px)));
        n++;
      }
      g.instanceCount = n;
      directions.needsUpdate = major.needsUpdate = sizes.needsUpdate = energy.needsUpdate = true;
    },
    reset() {
      lastFocal = -1;
      settling = false;
      clearDetails();
      loaded = undefined;
      g.instanceCount = 0;
      root.visible = false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearDetails();
      loaded = undefined;
      g.dispose();
      m.dispose();
      plane.dispose();
      root.removeFromParent();
    },
  };
}
