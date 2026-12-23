/** A fixed patch of sea grass, boulders and shoals around the swimmer.
 * Anchors are unique to a body and cube-face address. Rebuilding the patch
 * never advances a random stream or restarts the swimming cycle. */
import {
  BufferGeometry, DodecahedronGeometry, DoubleSide, Float32BufferAttribute,
  Group, InstancedMesh, Matrix4, MeshBasicNodeMaterial, Object3D, Quaternion, Vector3,
} from 'three/webgpu';
import { attribute, dot, max, normalWorld, positionGeometry, positionLocal, sin, uniform, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { hashInts, mulberry32 } from '../core/hash.ts';
import { addScaled, cross, distance, dot as product, normalize, scale, sub, type Vec3 } from '../core/vec3.ts';
import { FACE_BASES, faceParamToDir, unwarp } from '../planet/cubesphere.ts';
import { equatorialRadius, surfaceCoordinates, surfacePoint, type BodyShape } from '../planet/shape.ts';

type V = Node<'vec3'>;
interface School { center: Vec3; tangent: Vec3; across: Vec3; phase: number; fraction: number; seed: number }
const RANGE = 24;

function bladeCluster() {
  const rand = mulberry32(501);
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < 24; i++) {
    const start = pos.length / 3;
    const angle = rand() * 2 * Math.PI, x = Math.cos(angle), z = Math.sin(angle);
    const radius = Math.sqrt(rand()) * 0.55, height = 0.26 + rand() * 0.57;
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, width = 0.028 * (1 - t ** 3);
      const r = radius + height * (0.1 * t + 0.38 * t * t);
      for (const s of [-1, 1]) pos.push(x*r - z*s*width, height*t - 0.08, z*r + x*s*width);
      const k = start + j*2;
      if (j) idx.push(k-2,k-1,k, k-1,k+1,k);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function reefFish() {
  // Local +X points towards the snout. Tapered flank, forked tail and fins.
  const v: number[] = [], idx: number[] = [], pigment: number[] = [];
  const count = 10;
  for (const [i, [x, h, w]] of ([
    [-0.27,0.019,0.012],[-0.11,0.095,0.043],[0.04,0.11,0.052],[0.14,0.08,0.038],[0.22,0.018,0.01],
  ] as const).entries()) {
    for (let j=0;j<count;j++) {
      const a = 2*Math.PI*j/count, t = Math.cos(a);
      v.push(x,t*h,Math.sin(a)*w);
      pigment.push(...(t>0.35 ? [0.035,0.12,0.19] : t< -0.35 ? [0.8,0.91,0.85] : [0.08,0.62,0.69]));
      if (i) {
        const p=i*count+j, q=i*count+(j+1)%count;
        idx.push(p-count,p,q,p-count,q,q-count);
      }
    }
  }
  function fin(a:Vec3,b:Vec3,c:Vec3) {
    const k=v.length/3;
    v.push(...a,...b,...c);
    for(let n=0;n<3;n++) pigment.push(0.98,0.53,0.064);
    idx.push(k,k+1,k+2);
  }
  for(const sign of [-1,1]) {
    fin([-0.248,sign*0.025,0],[-0.417,sign*0.128,0],[-0.348,0,0]);
    fin([0.07,0,sign*0.045],[-0.08,-0.038,sign*0.115],[-0.035,0.018,sign*0.047]);
  }
  fin([0.095,0.075,0],[-0.086,0.155,0],[-0.16,0.06,0]);
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(v,3));
  g.setAttribute('pigment',new Float32BufferAttribute(pigment,3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createShallows(shade: (albedo:V)=>V, sun:V) {
  const group = new Group();
  group.visible = false;
  const sway = uniform(0);
  const plant = new MeshBasicNodeMaterial();
  plant.side = DoubleSide;
  plant.positionNode = positionLocal.add(vec3(0.1,0.04,-0.06).mul(
    sin(sway.add(positionGeometry.x.mul(3))).mul(positionGeometry.y.max(0))));
  plant.colorNode = shade(vec3(0.09,0.28,0.085).mul(positionGeometry.y.max(0).add(0.1)));
  const stone = new MeshBasicNodeMaterial();
  stone.colorNode = shade(vec3(0.16,0.15,0.12).mul(max(0,dot(normalWorld,sun)).add(0.36)));
  const scales = new MeshBasicNodeMaterial();
  scales.side = DoubleSide;
  const eye = positionGeometry.xy.sub(vec3(0.138,0.016,0).xy).length().lessThan(0.015);
  scales.colorNode = shade(eye.select(vec3(0.004),attribute('pigment','vec3'))
    .mul(dot(normalWorld,sun).abs().mul(0.6).add(0.65)));

  const grass = new InstancedMesh(bladeCluster(),plant,440);
  const rocks = new InstancedMesh(new DodecahedronGeometry(1,0),stone,160);
  const fish = new InstancedMesh(reefFish(),scales,90);
  const meshes = [grass,rocks,fish];
  for (const m of meshes) { m.count=0; m.frustumCulled=false; group.add(m); }
  const dummy = new Object3D(), upAxis = new Vector3(0,1,0), up = new Vector3();
  const turn = new Quaternion(), basis = new Matrix4();
  let anchor:Vec3|undefined;
  let habitatSeed:number|undefined;
  let groundKey:string|null = null;
  const schools:School[]=[];
  function update(pos:Vec3, dir:Vec3, time:number, shape:BodyShape, sea:number, seed:number,
      key:string|null, floor:(d:Vec3)=>number) {
    sway.value = (time*1.35) % (Math.PI*2);
    if (!anchor || habitatSeed!==seed || distance(pos,anchor)>2.5 || groundKey!==key) {
      habitatSeed=seed;
      anchor=[...pos]; groundKey=key;
      grass.count=rocks.count=0;
      schools.length=0;
      const radius=equatorialRadius(shape);
      const cells=Math.ceil(radius*Math.PI/(2*1.85)), step=2/cells;
      const extent=2*RANGE/(shape.kind==='sphere'?radius:shape.b**2/radius);
      for(const [face,b] of FACE_BASES.entries()) {
        const dn=product(dir,b.n);
        if(dn<0.5) continue;
        const p=unwarp(product(dir,b.u)/dn), q=unwarp(product(dir,b.v)/dn);
        const end=(x:number)=>Math.min(cells-1,Math.floor((1+x+extent)/step));
        const start=(x:number)=>Math.max(0,Math.floor((1+x-extent)/step));
        for(let iy=start(q);iy<=end(q);iy++) for(let ix=start(p);ix<=end(p);ix++) {
          const salt=hashInts(seed,face,ix,iy);
          const random=mulberry32(salt);
          const type=random();
          if(type>0.49) continue;
          const d=faceParamToDir(face,(ix+random())*step-1,(iy+random())*step-1);
          const foot=surfacePoint(shape,d,sea);
          if(distance(foot,pos)>RANGE+6) continue;
          const h=floor(d), water=sea-h;
          if(water<0.95 || water>48) continue;
          const root=surfacePoint(shape,d,h);
          const len=distance(root,pos);
          if(type<0.017 && water>2.2) {
            const tangent=normalize(cross(d,b.u));
            schools.push({center:foot,tangent,across:cross(d,tangent),phase:random()*Math.PI*2,
              fraction:0.25+0.48*random(),seed:salt});
          }
          if(len>RANGE) continue;
          const target=type<0.12?rocks:grass;
          if(target.count>=target.instanceMatrix.count) continue;
          const size=(target===rocks?0.13+random()**3*0.81:0.45+random()*0.8)
            * Math.min(1,(RANGE-len)*0.2);
          dummy.position.set(...sub(root,pos));
          dummy.quaternion.setFromUnitVectors(upAxis,up.set(...d))
            .multiply(turn.setFromAxisAngle(upAxis,random()*2*Math.PI));
          dummy.scale.set(size,size*(target===rocks?0.35+random()*0.42:0.95),size*0.84);
          dummy.updateMatrix();target.setMatrixAt(target.count++,dummy.matrix);
        }
      }
      grass.instanceMatrix.needsUpdate=rocks.instanceMatrix.needsUpdate=true;
      schools.sort((a,b)=>distance(a.center,pos)-distance(b.center,pos));
    }
    grass.position.set(...sub(anchor,pos));rocks.position.copy(grass.position);
    fish.count=0;
    for(const school of schools) {
      const rand=mulberry32(school.seed);
      const angle=school.phase+time*0.29;
      for(let i=0;i<8 && fish.count<fish.instanceMatrix.count;i++) {
        const phase=rand()*6.28, a=angle+rand()*0.88;
        const r=1.55+rand()*1.76, size=0.49+rand()*0.55;
        const p=addScaled(addScaled(school.center,school.tangent,r*Math.cos(a)),school.across,r*Math.sin(a));
        const normal=surfaceCoordinates(shape,p).dir;
        const water=sea-floor(normal);
        if(water<1.2) continue;
        const y=Math.min(water-0.35, Math.max(0.35,school.fraction*water+0.34*Math.sin(time*0.9+phase)));
        const point=surfacePoint(shape,normal,sea-y);
        const dist=distance(point,pos);
        if(dist>RANGE) continue;
        const yaw=a+0.16*Math.sin(time*8+phase);
        const fwd=normalize(addScaled(scale(school.tangent,-Math.sin(yaw)),school.across,Math.cos(yaw)));
        const right=normalize(cross(fwd,normal));
        basis.makeBasis(new Vector3(...fwd),up.set(...normal),new Vector3(...right));
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.position.set(...sub(point,pos));
        dummy.scale.setScalar(size*Math.min(1,(RANGE-dist)*0.22));
        dummy.updateMatrix();fish.setMatrixAt(fish.count++,dummy.matrix);
      }
    }
    fish.instanceMatrix.needsUpdate=true;
  }
  return {group,update,counts:()=>({fish:fish.count,grass:grass.count,rocks:rocks.count}),
    dispose(){for(const m of meshes){m.geometry.dispose();m.material.dispose();m.dispose();}}};
}
