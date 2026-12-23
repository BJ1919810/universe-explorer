import type { MeshBasicNodeMaterial } from 'three/webgpu';
import { cameraFar, cameraNear, clipSpace, viewZToLogarithmicDepth } from 'three/tsl';

/**
 * Three normally reconstructs view Z for custom vertex nodes by inverting
 * the projection. At astronomical distances, forward Z has already rounded
 * to one, so that inverse loses all depth information. The unprojected
 * distance along the view axis survives in clip W for perspective cameras.
 * Let the hardware write native depth on the default reversed-Z path.
 */
export function setSkyDepth(material: MeshBasicNodeMaterial, reversedDepth: boolean): void {
  if (!reversedDepth) {
    material.depthNode = viewZToLogarithmicDepth(clipSpace.w.negate(), cameraNear, cameraFar).clamp(0, 1);
  }
}
