import { Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three/webgpu';

/** A chipped top plane and a darker embedded foot shared by both LODs.
 * Deform by position, not vertex index, so duplicated face corners coincide. */
export function makeStone(near: boolean) {
  const g = new IcosahedronGeometry(0.53, near ? 2 : 0);
  const p = g.getAttribute('position');
  const colors = new Float32Array(p.count * 3);
  for (let i=0; i<p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const chip = Math.sin(x*14 + z*5) * Math.cos(y*16 - z*11);
    const width = 1 - 0.19*y + chip*0.072;
    const crown = 0.38 + 0.21*x - 0.11*z;
    const h = Math.min(y, crown) + 0.034*chip;
    p.setXYZ(i, x*width + 0.08*y, h, z*width + x*0.095);
    const light = 0.72 + Math.min(0.46, h*0.88) + 0.09*chip;
    colors.set([light, light, light*(1 - 0.12*h)], i*3);
  }
  g.computeVertexNormals();
  // Keep flat fractured faces, bevel their highlights a little.
  const normal = g.getAttribute('normal'), v = new Vector3(), radial = new Vector3();
  for (let i=0; i<p.count; i++) {
    radial.fromBufferAttribute(p,i).normalize();
    v.fromBufferAttribute(normal,i).lerp(radial, near ? 0.38 : 0.18).normalize();
    normal.setXYZ(i,v.x,v.y,v.z);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors,3));
  g.computeBoundingSphere();
  return g;
}
