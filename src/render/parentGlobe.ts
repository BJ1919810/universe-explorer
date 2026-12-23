import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, RepeatWrapping, SRGBColorSpace } from 'three/webgpu';
import type { BodyDefinition } from '../universe/bodies.ts';
import { applyParentGlobeMap } from './parentAtmosphere.ts';

/** Only a single temperate primary exists in the current neighborhood.
 * Keep its distant albedo until we leave the system. The tile pool and
 * the active moon's terrain descriptor are never shared with this job. */
export class ParentGlobe {
  private worker?: Worker;
  private map?: DataTexture;
  private target?: Mesh;
  private targetBodyId?: string;
  /** A preview is drawable, but only report readiness for the full map. */
  get ready() { return !!this.map && !this.worker; }
  get bytes() { return this.map?.image.data?.byteLength ?? 0; }

  request(body: BodyDefinition, target: Mesh) {
    if ((this.target === target && this.targetBodyId === body.id) || !body.terrain) return;
    this.dispose();
    this.target = target;
    this.targetBodyId = body.id;
    const worker = new Worker(new URL('../workers/globeWorker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onerror = () => {
      if (this.worker === worker) this.dispose();
    };
    worker.onmessage = ({ data }: { data: { width: number; height: number; pixels: Uint8Array<ArrayBuffer>; preview?: boolean } }) => {
      if (this.worker !== worker) return;
      if (!data.preview) {
        this.worker = undefined;
        worker.terminate();
      }
      const previous = this.map;
      const map = new DataTexture(data.pixels, data.width, data.height);
      this.map = map;
      map.colorSpace = SRGBColorSpace;
      map.wrapS = RepeatWrapping;
      map.generateMipmaps = true;
      map.minFilter = LinearMipmapLinearFilter;
      map.magFilter = LinearFilter;
      map.needsUpdate = true;
      applyParentGlobeMap(target, map, body);
      previous?.dispose();
    };
    worker.postMessage(body.terrain);
  }

  dispose() {
    if (this.target) {
      applyParentGlobeMap(this.target, null);
    }
    this.worker?.terminate();
    this.map?.dispose();
    this.worker = undefined;
    this.target = undefined;
    this.targetBodyId = undefined;
    this.map = undefined;
  }
}
