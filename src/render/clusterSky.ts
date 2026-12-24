import { setSkyDepth } from './skyDepth.ts';
import {
  AdditiveBlending, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector3,
} from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, clamp, cos, exp, float, length as nodeLength, max, mix,
  modelViewMatrix, positionGeometry, sin, smoothstep, uniform, uv, vec2, vec3, vec4, viewportSize,
} from 'three/tsl';
import { clusterDelta, type ClusterPoint, type GalaxyRecord } from '../universe/cluster.ts';
import { CLUSTER_BUDGET } from '../universe/clusterCatalog.ts';
import type { LoadedCatalog, LoadedGalaxyDetail } from '../universe/clusterClient.ts';
import { SKY_RANGE } from '../universe/sector.ts';

const hashId = (id: string, salt = 0): number => {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 10000) / 10000;
};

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
  const block = uniform(new Vector3()), local = uniform(new Vector3()), opacity = uniform(0), focalGain = uniform(1);
  const delta = attribute('diskBlock', 'vec3').sub(block).mul(1024).add(attribute('diskOffset', 'vec3').sub(local));
  const dist = nodeLength(delta);
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(delta.div(max(0.01, dist)), 1)));
  const m = material();
  const distant = smoothstep(45000, 165000, dist);
  // Crisp star-scale quads instead of oversized blurry discs.
  const size = viewportSize.y.mul(0.0055).add(2.1).mul(float(1).sub(distant.mul(0.52)));
  m.vertexNode = clip.add(vec4(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(m, reversedDepth);
  const r2 = nodeLength(uv().sub(0.5)).mul(2).pow(2);
  const core = exp(r2.mul(-180)).mul(0.42);
  const tightHalo = exp(r2.mul(-14)).mul(0.015);
  const haze = exp(r2.mul(-7.5)).mul(0.0055).mul(distant);
  const flux = float(1.75).mul(focalGain).div(float(1).add(dist.div(28000).pow(2)));
  const raw = attribute('diskTint', 'vec3')
    .mul(core.add(tightHalo).mul(flux).add(haze.mul(focalGain).div(float(1).add(dist.div(420000).pow(2)))))
    .mul(opacity)
    .mul(smoothstep(SKY_RANGE, 115, dist));
  // Inline HDR shoulder prevents white cotton-ball clipping at dense cores.
  m.colorNode = raw.div(raw.mul(0.45).add(1));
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
      focalGain.value = Math.pow(Math.max(1, Math.min(8, focal / 900)), 0.65);
      const [x, y, z] = clusterDelta(host.center, eye);
      block.value.set(Math.floor(x / 1024), Math.floor(y / 1024), Math.floor(z / 1024));
      local.value.set(x, y, z).addScaledVector(block.value, -1024);
      const px = (focal * host.radius) / Math.max(host.radius, Math.hypot(x, y, z));
      const weight = this.fade * ramp(24, 56, px);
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
    sizes = attr('clusterSize', 2), energy = attr('clusterEnergy', 1),
    morph = attr('clusterMorph', 4), tint = attr('clusterTint', 3);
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

  // 多形态程序化星系代理：2 旋臂 / 4 旋臂絮状 / 棒旋 / 金黄椭圆 + 内部乘性暗尘埃带 + HDR 柔和压缩
  const morphAttr = attribute('clusterMorph', 'vec4');
  const phaseRad = morphAttr.x;
  const morphType = morphAttr.y;
  const armTightness = morphAttr.z;
  const minorRatio = morphAttr.w;

  const qRaw = uv().sub(0.5).mul(2);
  const cp = cos(phaseRad);
  const sp = sin(phaseRad);
  const q = vec2(qRaw.x.mul(cp).sub(qRaw.y.mul(sp)), qRaw.x.mul(sp).add(qRaw.y.mul(cp)));
  const r = nodeLength(q);
  const u = q.div(max(r, 0.001));
  const cos2 = u.x.mul(u.x).sub(u.y.mul(u.y));
  const sin2 = u.x.mul(u.y).mul(2);
  const cos4 = cos2.mul(cos2).sub(sin2.mul(sin2));
  const sin4 = cos2.mul(sin2).mul(2);

  // Pure-trig multi-frequency filamentary noise in galaxy-plane coords (zero texture fetch)
  const f1 = sin(q.x.mul(13.7).add(sin(q.y.mul(11.3)).mul(1.4)));
  const f2 = sin(q.y.mul(19.3).sub(sin(q.x.mul(17.1)).mul(1.3)));
  const f3 = sin(q.x.add(q.y).mul(29.1).add(q.x.mul(7.3)));
  const filament = f1.mul(0.45).add(f2.mul(0.35)).add(f3.mul(0.20)).mul(0.5).add(0.5);

  const twist = r.mul(armTightness);
  const arm2 = cos2.mul(cos(twist)).add(sin2.mul(sin(twist))).mul(0.5).add(0.5);
  const arm4 = cos4.mul(cos(twist.mul(1.25))).add(sin4.mul(sin(twist.mul(1.25)))).mul(0.5).add(0.5);
  // Dust lanes hug the concave/inner edge of spiral arms.
  const dustTwist = twist.sub(0.52);
  const dustArm2 = cos2.mul(cos(dustTwist)).add(sin2.mul(sin(dustTwist))).mul(0.5).add(0.5);
  const dustArm4 = cos4.mul(cos(dustTwist.mul(1.25))).add(sin4.mul(sin(dustTwist.mul(1.25)))).mul(0.5).add(0.5);

  const isFourArm = smoothstep(0.5, 0.9, morphType).mul(float(1).sub(smoothstep(1.5, 1.9, morphType)));
  const isBarred = smoothstep(1.5, 1.9, morphType).mul(float(1).sub(smoothstep(2.5, 2.9, morphType)));
  const isElliptical = smoothstep(2.5, 2.9, morphType);

  const edge = float(1).sub(smoothstep(0.68, 1.0, r));
  const spiralDisc = exp(r.mul(r).mul(-3.2)).mul(edge);
  const spiralWave = mix(arm2, arm4.mul(0.75).add(arm2.mul(0.25)), isFourArm);
  const arms = spiralWave.pow(2.8).mul(float(0.68).add(filament.mul(0.64)))
    .mul(exp(r.mul(r).mul(-3.9))).mul(smoothstep(0.08, 0.25, r)).mul(edge)
    .mul(float(1).sub(isElliptical));
  const barShape = exp(q.x.mul(q.x).mul(-12).sub(q.y.mul(q.y).mul(95))).mul(isBarred).mul(edge);
  const knots = spiralWave.pow(7.0).mul(smoothstep(0.55, 0.92, filament))
    .mul(exp(r.mul(r).mul(-4.8))).mul(smoothstep(0.14, 0.34, r)).mul(edge)
    .mul(float(1).sub(isElliptical));

  // de Vaucouleurs-like bulge + compact nucleus
  const rPow = max(r, 0.001).pow(0.62);
  const bulge = exp(rPow.mul(-5.2)).mul(mix(float(0.42), float(0.85), isElliptical)).mul(edge);
  const nucleus = exp(r.mul(r).mul(-110)).mul(0.85);

  // Multiplicative dark dust lanes inside spiral arms + equatorial band when edge-on.
  const dustWave = mix(dustArm2, dustArm4, isFourArm).pow(4.0);
  const spiralDust = dustWave.mul(smoothstep(0.32, 0.78, filament)).mul(smoothstep(0.09, 0.24, r))
    .mul(float(1).sub(smoothstep(0.62, 0.94, r))).mul(float(1).sub(isElliptical));
  const edgeOn = float(1).sub(smoothstep(0.18, 0.42, minorRatio));
  const eqBand = exp(qRaw.y.mul(qRaw.y).mul(-52)).mul(edgeOn).mul(float(0.55).add(filament.mul(0.45)))
    .mul(float(1).sub(isElliptical.mul(0.75)));
  const dustExtinction = float(1).sub(clamp(spiralDust.mul(0.65).add(eqBand.mul(0.82)), 0, 0.80));

  const gTint = attribute('clusterTint', 'vec3');
  const armCol = vec3(0.52, 0.74, 1.24).mul(gTint).mul(spiralDisc.mul(0.13).add(arms.mul(0.58)));
  const hiiCol = vec3(1.18, 0.38, 0.76).mul(knots.mul(0.44));
  const coreCol = vec3(1.18, 0.88, 0.56).mul(mix(vec3(1), gTint, float(0.35)))
    .mul(bulge.add(barShape.mul(0.55)).add(nucleus));

  const raw = armCol.add(hiiCol).add(coreCol)
    .mul(dustExtinction)
    .mul(attribute('clusterEnergy', 'float'));
  // Smooth HDR tone compression so dense centers keep warm gold-white detail.
  m.colorNode = raw.div(raw.mul(0.65).add(1));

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
    directions.array.byteLength + major.array.byteLength + sizes.array.byteLength +
    energy.array.byteLength + morph.array.byteLength + tint.array.byteLength;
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
        const hMorph = hashId(host.id, 17);
        const morphType = hMorph < 0.45 ? 0 : hMorph < 0.70 ? 1 : hMorph < 0.85 ? 2 : 3;
        const armTightness = 3.8 + hashId(host.id, 53) * 3.4;
        const phaseRad = (host.phase ?? hashId(host.id, 31) * Math.PI * 2);
        morph.setXYZW(n, phaseRad, morphType, armTightness, minor);
        const hTint = hashId(host.id, 79);
        if (morphType === 3) {
          tint.setXYZ(n, 1.18, 0.92, 0.62); // golden elliptical
        } else if (hTint < 0.35) {
          tint.setXYZ(n, 0.82, 0.96, 1.22); // blue-white spiral
        } else if (hTint < 0.65) {
          tint.setXYZ(n, 1.06, 0.88, 1.04); // rose starburst
        } else {
          tint.setXYZ(n, 0.95, 0.98, 1.12); // cream-blue balanced
        }
        n++;
      }
      g.instanceCount = n;
      directions.needsUpdate = major.needsUpdate = sizes.needsUpdate = energy.needsUpdate =
        morph.needsUpdate = tint.needsUpdate = true;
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
