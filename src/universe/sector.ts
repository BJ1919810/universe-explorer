import { createFrame, createRootFrame } from '../core/frames.ts';
import { hashString, mulberry32 } from '../core/hash.ts';
import { add, distance, length, normalize, scale, sub, type Vec3 } from '../core/vec3.ts';
import { deriveSeed, GAS_GIANT, M1_PLANET, M2_PLANET, M1_STAR, type BodyDefinition } from './bodies.ts';
import { nearby, occupied, galacticPosition, HOME_X } from './galaxy.ts';
import { galaxyAt } from './group.ts';
import { G, orbitalPeriod } from './orbits.ts';
import { companions } from './companions.ts';
import { createSystem, type SystemFrames, type SystemModel } from './system.ts';
import type { World } from './world.ts';
import { CURATED_ALIEN_PRESETS, MOONLIT_RIDGE, STARLIT_COVE, type CameraPreset } from './presets.ts';
import { clusterPoint, clusterDelta, moveCluster, clusterHostAt, REGION_LY, starId, type ClusterPoint } from './cluster.ts';
import { clusterCoreStar, clusterNearby, clusterStarDelta, clusterStarPoint, clusterStarLocal, diskPoint, diskVector, isClusterStar, resolveClusterStar } from './clusterStars.ts';
import { ClusterRuntime } from './clusterRuntime.ts';

export const LY=9460730472580800;
const LIMIT=1_000_000;
export const SKY_RANGE=40;
export interface StarAddress { id:string; cell:Vec3; offset:Vec3; mass:number; kelvin:number; tint:number; }
export interface SkyStar { star:StarAddress; position:Vec3; } // light years from anchor
export interface StellarNeighborhood {
  readonly sky:readonly SkyStar[];
  readonly current:StarAddress;
  readonly goal:StarAddress;
  readonly seed:number;
  readonly atlas:readonly StarAddress[];
  readonly skyWeight:number;
  readonly cluster:ClusterRuntime;
  transit(speed:number,longRoute:boolean):void;
  observer(position:Vec3):Vec3;
  /** Coarse survey coordinates, never used for body-local motion. */
  clusterObserver(position:Vec3):ClusterPoint;
  readonly homePlanet:string;
  readonly destination:BodyDefinition;
  readonly targets:readonly BodyDefinition[];
  readonly local:readonly BodyDefinition[];
  resolve(id:string):BodyDefinition|undefined;
  defaultTargetFor(starId:string):string;
  bodiesForStar(starId:string):readonly BodyDefinition[];
  systemForStar(starId:string):SystemModel|null;
  starDisplayName(star:StarAddress):string;
  starKelvin(star:StarAddress):number;
  setSurfaceOverride(bodyId:string,descriptor:import('../planet/source.ts').TerrainDescriptor):void;
  anchor(id:string):void;
  select(id:string):boolean;
  starFor(id:string):string;
  tryStarFor(id:string):string|null;
  origin():Vec3;
  nearestTargets():string[];
  focus(position:Vec3,direction:Vec3,zoom?:number,detailVisible?:(id:string)=>boolean):{entry:SkyStar;distance:number}|null;
}
const addressable=(cell:Vec3)=>cell.every(k=>Number.isInteger(k) && Math.abs(k)<=LIMIT);
export const starName=(p:StarAddress)=>(isClusterStar(p)?p.host.name+' · ':'')+'星区 '+p.cell.join('·');
export const stellarPoint=(s:StarAddress):ClusterPoint=>isClusterStar(s)?clusterStarPoint(s):clusterPoint([0,0,0],galacticPosition(s));
export const surveyPosition=(s:StarAddress):Vec3=>{
  const p=stellarPoint(s);return add(scale(p.region,REGION_LY),p.local);
};
export function resolveStar(id:string,seed:number):StarAddress {
  if(id.startsWith('ue:star:2:')){
    const s=resolveClusterStar(id);
    if(s.address.galaxy.seed!==seed)throw RangeError('foreign stellar seed');
    return s;
  }
  const prefix='ue:sector:1:'+seed+':';
  const parts=id.slice(prefix.length).split(',').map(Number);
  if(!id.startsWith(prefix)||parts.length!==3||!addressable(parts as Vec3))throw RangeError('sector id');
  const s=starAt(parts as Vec3,seed);
  if(s.id!==id)throw RangeError('sector id');
  return s;
}

export function starAt(cell: Vec3,seed=42): StarAddress {
  if (!addressable(cell) || !Number.isSafeInteger(seed)) throw RangeError('sector address');
  const id='ue:sector:1:'+seed+':'+cell.join(',');
  const rng=mulberry32(hashString(id));
  const offset=()=>0.15+0.7*rng();
  const jitter:Vec3=[offset(),offset(),offset()];
  const ratio=0.35+0.68*rng();
  const kelvin=Math.round(5772*Math.sqrt(ratio));
  const tint=kelvin<3750 ? 0xff955c : kelvin<4250 ? 0xffb476 : kelvin<4750 ? 0xffcf9b :
    kelvin<5250 ? 0xffe2b2 : kelvin<5600 ? 0xffeed7 : 0xfff9ef;
  return {id,cell:[...cell],offset:jitter,mass:ratio*1.9885e30,kelvin,tint};
}

/** Subtract integer cell indices before adding the fractional local offsets. */
export function betweenStars(from:StarAddress,to:StarAddress):Vec3 {
  if(isClusterStar(from)&&isClusterStar(to))return scale(clusterStarDelta(from,to),LY);
  if(isClusterStar(from)||isClusterStar(to))return scale(clusterDelta(stellarPoint(from),stellarPoint(to)),LY);
  return scale(add(sub(to.cell,from.cell),sub(to.offset,from.offset)),4*LY);
}

function generate(place: StarAddress): SystemModel {
  const rand=mulberry32(deriveSeed(place.id,'planets'));
  const name=starName(place);
  const ratio=place.mass/1.9885e30;
  const star:BodyDefinition={...M1_STAR,id:place.id,name,mass:place.mass,radius:695700000*ratio**0.8,
    stellar:{kelvin:place.kelvin,tint:place.tint}};
  const radius=(0.76+0.54*rand())*6371000;
  const mass=4*Math.PI*radius**3/3*(4200+1600*rand());
  const id=star.id+':b';
  const axis=1.496e11*ratio**1.9*(0.85+0.3*rand());
  const planet:BodyDefinition={...M1_PLANET,id,name:name+' b',radius,mass,surfaceGravity:G*mass/(radius*radius),
    siderealRotationPeriod:60000+rand()*72000,axialTiltRad:0.1+rand()*0.55,
    orbit:{semiMajorAxis:axis,eccentricity:rand()*0.07,inclination:rand()*0.15,
      argumentOfPeriapsis:rand()*Math.PI*2,longitudeOfAscendingNode:rand()*Math.PI*2,
      meanAnomalyAtEpoch:rand()*Math.PI*2,period:orbitalPeriod(axis,star.mass)},
    terrain:{...M1_PLANET.terrain!,bodyRadius:radius,seed:deriveSeed(id,'terrain'),
      spinAxis:[0,1,0],climateSeed:deriveSeed(id,'climate'),mountainAmplitude:2100+rand()*3800},
  };
  // An independent stream keeps every existing b orbit and terrain seed stable.
  const finish=(c?:BodyDefinition)=>{
    const bodies=companions(star,planet,c);
    return createSystem(star,planet,bodies.slice(1),bodies.map(b=>b.id));
  };
  const outer=mulberry32(deriveSeed(place.id,'outer/1'));
  const kind=outer();
  if(kind<0.15) return finish();
  const gas=kind<0.46, bare=kind>0.8;
  const a=axis*(gas ? 2.7+3.6*outer() : 1.55+1.1*outer());
  const r=gas ? 3.6e7+3.8e7*outer() : (bare?1.2e6:2.9e6)+2.1e6*outer();
  const m=4*Math.PI*r**3/3*(gas?760+760*outer():3300+1400*outer());
  const outerId=place.id+':c';
  const extra:BodyDefinition={
    ...(gas?GAS_GIANT:M2_PLANET),id:outerId,name:name+' c',mass:m,radius:r,surfaceGravity:G*m/r**2,
    siderealRotationPeriod:32000+outer()*65000,axialTiltRad:outer()*0.56,
    orbit:{semiMajorAxis:a,eccentricity:outer()*0.1,inclination:outer()*0.16,
      argumentOfPeriapsis:outer()*Math.PI*2,longitudeOfAscendingNode:outer()*Math.PI*2,
      meanAnomalyAtEpoch:outer()*Math.PI*2,period:orbitalPeriod(a,star.mass)},
    ...(gas?{}:{
      surfaceStyle:bare?'lunar':kind<0.58?'volcanic':kind<0.70?'ice':'martian',seaLevel:-30000,
      atmosphere:bare?null:kind<0.58
        ?{height:64000,scaleHeight:7200,rayleigh:[11.0e-6,4.2e-6,1.9e-6],sunIntensity:3.2}
        :kind<0.70
          ?{height:62000,scaleHeight:8000,rayleigh:[3.8e-6,11.8e-6,27.5e-6],sunIntensity:3.35}
          :{height:58000,scaleHeight:8600,rayleigh:[8.8e-6,4.4e-6,2.2e-6],sunIntensity:3.25},
      terrain:{...M2_PLANET.terrain!,bodyRadius:r,seed:deriveSeed(outerId,'terrain'),
        climateSeed:deriveSeed(outerId,'climate'),seaLevel:-30000,spinAxis:[0,1,0] as Vec3,
        continentFrequency:2+outer()*3.5,mountainAmplitude:1100+outer()*2700,basinRelief:0.52,
        detailFrequency:840+outer()*450,detailAmplitude:450+outer()*340,microAmplitude:4.5},
    }),
  };
  return finish(extra);
}

export interface SectorWorldOverrides {
  readonly homeWorld?: World;
  readonly solarWorld?: World;
}
type Entry={place:StarAddress;model:SystemModel;surfaces?:Map<string,import('../planet/source.ts').TerrainDescriptor>};
const makeProceduralEntry=(place:StarAddress):Entry=>({place,model:generate(place)});

/** Every cell has one star, at most sqrt(3)*0.85 cells from any point inside
 * it. A cell three indices away cannot win. Search around the camera cell,
 * even when one step crossed several old neighborhoods. */
export function nearestStar(anchor:StarAddress,p:Vec3,seed:number):StarAddress {
  const cell=anchor.cell.map((n,i)=>Math.max(-LIMIT,Math.min(LIMIT,n+Math.floor(anchor.offset[i]!+p[i]!/(4*LY))))) as Vec3;
  let best=anchor, d=length(p);
  if (d<0.6*LY) return best;
  for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) for(let k=-2;k<=2;k++) {
    const address=add(cell,[i,j,k]);
    if (!addressable(address)) continue;
    const candidate=starAt(address,seed);
    const r=distance(p,betweenStars(anchor,candidate));
    if (r<d || (r===d && candidate.id<best.id)) {d=r; best=candidate;}
  }
  return best;
}

// A 6 ly margin covers the maximum camera-to-anchor distance before rebase.
// All stars that can contribute to a frame are therefore shared at a crossing.
function buildSky(anchor:StarAddress,seed:number):SkyStar[] {
  const sky:SkyStar[]=[];
  for(let i=-12;i<=12;i++) for(let j=-12;j<=12;j++) for(let k=-12;k<=12;k++){
    const cell=add(anchor.cell,[i,j,k]);
    if (!addressable(cell)) continue;
    const star=starAt(cell,seed);
    const position=scale(betweenStars(anchor,star),1/LY);
    if(length(position)<SKY_RANGE+6) sky.push({star,position});
  }
  return sky;
}

export function fromAtlas(cells:Int32Array,seed:number):StarAddress[] {
  const result:StarAddress[]=[];
  for(let i=0;i<cells.length;i+=3)result.push(starAt([cells[i]!,cells[i+1]!,cells[i+2]!],seed));
  return result;
}

export function sectorWorld(seed=42, cell:Vec3=[0,0,0],atlas:Int32Array=new Int32Array(),startId?:string,overrides?:SectorWorldOverrides):World & {neighborhood:StellarNeighborhood} {
  const homePlace=starAt([0,0,0],seed);
  const rawSolarPlace=starAt([1,0,0],seed);
  const solarStar=overrides?.solarWorld?.system.star;
  const solarPlace:StarAddress=solarStar ? {
    ...rawSolarPlace,
    mass:solarStar.mass,
    kelvin:solarStar.stellar?.kelvin ?? 5772,
    tint:solarStar.stellar?.tint ?? 0xfff8ef,
  } : rawSolarPlace;
  const homeOverride:Entry|undefined=overrides?.homeWorld?{place:homePlace,model:overrides.homeWorld.system,surfaces:new Map(overrides.homeWorld.surfaces)}:undefined;
  const solarOverride:Entry|undefined=overrides?.solarWorld?{place:solarPlace,model:overrides.solarWorld.system,surfaces:new Map(overrides.solarWorld.surfaces)}:undefined;
  const makeEntry=(place:StarAddress):Entry=>
    homeOverride&&place.id===homePlace.id?homeOverride
    :solarOverride&&place.id===solarPlace.id?solarOverride
    :makeProceduralEntry(place);
  const start=startId?resolveStar(startId,seed):starAt(cell,seed);
  let active=makeEntry(start);
  const next=isClusterStar(start)
    ?clusterNearby(start.host,start.cell,4).find(s=>s.id!==start.id)??clusterCoreStar(start.host)
    :starAt(add(start.cell,[start.cell[0]===LIMIT?-1:1,0,0]),seed);
  let pinned=makeEntry(next);
  let destination=pinned.model.planet;
  // An explicit v1 address remains openable, including old saves outside
  // the disk. Keep its arrival neighborhood available for legacy routes.
  const legacy=!isClusterStar(start)&&!galaxyAt(galacticPosition(start));
  let skyCenter:Vec3=[0,0,0],skyWeight=1,coast=false;
  function localIndex(p:Vec3):SkyStar[]{
    skyCenter=scale(p,1/LY);
    const anchor=active.place;
    if(legacy && !isClusterStar(anchor) && length(p)<LY && length(betweenStars(start,anchor))<70*LY) return buildSky(anchor,seed);
    const result:SkyStar[]=[];
    function include(star:StarAddress){
      const position=scale(betweenStars(anchor,star),1/LY);
      if(distance(position,skyCenter)<SKY_RANGE+6)result.push({star,position});
    }
    const extended=isClusterStar(anchor)||isClusterStar(pinned.place);
    if(extended){
      const eye=moveCluster(stellarPoint(anchor),skyCenter);
      const host=clusterHostAt(seed,eye);
      if(host&&!host.legacy){
        // Same-galaxy indexing is entirely local; do not subtract absolute LY.
        const local=isClusterStar(anchor)&&anchor.host.id===host.id
          ?add(scale(add(anchor.cell,anchor.offset),4),diskVector(host,skyCenter))
          :diskPoint(host,eye);
        const center=local.map(n=>Math.floor(n/4)) as Vec3;
        for(const star of clusterNearby(host,center,12))include(star);
      }else if(host?.legacy){
        const [x,y,z]=eye.local;
        nearby([Math.floor((x-HOME_X)/4),Math.floor(y/4),Math.floor(z/4)],12,seed,c=>include(starAt(c,seed)));
      }
    }else{
      const center=anchor.cell.map((v,i)=>v+Math.floor(anchor.offset[i]!+skyCenter[i]!/4)) as Vec3;
      nearby(center,12,seed,c=>include(starAt(c,seed)));
    }
    for(const star of [start,anchor,pinned.place])
      if((extended||!occupied(star.cell,seed))&&!result.some(s=>s.star.id===star.id))include(star);
    return result;
  }
  let sky=localIndex([0,0,0]);
  function localPrimary(p:Vec3){
    // At high warp the route stays in the inertial departure frame.
    // The 3D atlas still tracks the observer continuously. Reacquire
    // local stars before decelerating into any sphere of influence.
    // A v2 cruise rebases into the destination star frame well before the
    // final braking ramp. Thus approach coordinates get smaller as we fly,
    // instead of subtracting two universe-scale metre values near landing.
    if(coast && active!==pinned && (isClusterStar(active.place)||isClusterStar(pinned.place)) &&
       distance(p,betweenStars(active.place,pinned.place))<0.65*length(p))return pinned.place;
    if(skyWeight===0)return active.place;
    if(coast && distance(p,betweenStars(active.place,pinned.place))>5*LY)return active.place;
    const pos=scale(p,1/LY);
    if(distance(pos,skyCenter)>5)sky=localIndex(p);
    let best=active.place,d=length(pos);
    if(d<0.6) return best;
    if(legacy && !isClusterStar(active.place) && distance(p,betweenStars(active.place,start))<60*LY) return nearestStar(active.place,p,seed);
    for(const s of sky){
      const [x,y,z]=s.position;
      const r2=(pos[0]-x)**2+(pos[1]-y)**2+(pos[2]-z)**2;
      if(r2<d*d || (r2===d*d && s.star.id<best.id)){d=Math.sqrt(r2);best=s.star;}
    }
    return best;
  }
  let bodies=[...active.model.bodies,...pinned.model.bodies];
  let pending:Entry|undefined;
  const root=createRootFrame('universe');
  const galaxy=createFrame('galaxy:generated',root,[-1.8e20,1.1e20,5e19]);
  const legacyOrigin=isClusterStar(start)?starAt([0,0,0],seed):start;
  const surfaces=new Map<string,import('../planet/source.ts').TerrainDescriptor>();
  const stamp=new Map<string,ReturnType<typeof createFrame>>();
  const partitions=new Map<string,ReturnType<typeof createFrame>>();
  const hosts=new Map<string,ReturnType<typeof createFrame>>();
  function starFrame(place:StarAddress){
    if(!isClusterStar(place))return createFrame('system:'+place.id,galaxy,betweenStars(legacyOrigin,place));
    const host=place.host,key=host.address.region.join(',');
    let partition=partitions.get(key);
    if(!partition){
      const delta=clusterDelta(stellarPoint(legacyOrigin),clusterPoint(host.address.region,[0,0,0]));
      partition=createFrame('cluster:'+key,root,add(galaxy.originInParent,scale(delta,LY)));
      partitions.set(key,partition);
    }
    let frame=hosts.get(host.id);
    if(!frame){
      frame=createFrame(host.id,partition,scale(host.center.local,LY));hosts.set(host.id,frame);
    }
    return createFrame('system:'+place.id,frame,scale(clusterStarLocal(place),LY));
  }
  function publish(){
    bodies=active===pinned ? [...active.model.bodies] : [...active.model.bodies,...pinned.model.bodies];
    surfaces.clear();
    for(const b of active.model.bodies) {
      const custom=active.surfaces?.get(b.id);
      if (custom) surfaces.set(b.id,custom);
      else if (b.terrain) surfaces.set(b.id,{kind:'procedural',bodyId:b.id,shape:{kind:'sphere',radius:b.radius},params:b.terrain});
    }
    stamp.clear();partitions.clear();hosts.clear();
    for (const entry of [active,pinned]) stamp.set(entry.place.id,starFrame(entry.place));
  }
  publish();
  function owner(id:string):Entry {
    if(homeOverride&&(id===homePlace.id||homeOverride.model.bodies.some(b=>b.id===id))) return homeOverride;
    if(solarOverride&&(id===solarPlace.id||solarOverride.model.bodies.some(b=>b.id===id))) return solarOverride;
    const key=id.replace(/:[bcd](?::m[1-3])?$/,'');
    for(const e of [active,pinned,pending]) if(e?.place.id===key) return e;
    return makeEntry(resolveStar(key,seed));
  }
  const resolve=(id:string)=>{
    try {return owner(id).model.bodies.find(b=>b.id===id);}
    catch(e){if(e instanceof RangeError) return undefined;throw e;}
  };
  const defaultTargetFor=(starId:string)=>{
    if(homeOverride && starId===homePlace.id) return homeOverride.model.planet.id;
    if(solarOverride && starId===solarPlace.id) return solarOverride.model.planet.id;
    return starId+':b';
  };
  const tryStarFor=(id:string)=>{
    try {return owner(id).place.id;}
    catch(e){if(e instanceof RangeError) return null;throw e;}
  };
  const systemForStar=(starId:string):SystemModel|null=>{
    if(homeOverride && starId===homePlace.id) return homeOverride.model;
    if(solarOverride && starId===solarPlace.id) return solarOverride.model;
    for(const e of [active,pinned,pending]) if(e?.place.id===starId) return e.model;
    try {return generate(resolveStar(starId,seed));}
    catch(e){if(e instanceof RangeError) return null;throw e;}
  };
  const bodiesForStar=(starId:string):readonly BodyDefinition[]=>{
    return systemForStar(starId)?.bodies ?? [];
  };
  const starDisplayName=(star:StarAddress)=>{
    if(solarOverride && star.id===solarPlace.id) return '太阳系';
    if(homeOverride && star.id===homePlace.id) return '宜居母星系';
    return starName(star);
  };
  const starKelvin=(star:StarAddress)=>{
    if(solarOverride && star.id===solarPlace.id) return solarPlace.kelvin;
    return star.kelvin;
  };
  const setSurfaceOverride=(bodyId:string,descriptor:import('../planet/source.ts').TerrainDescriptor)=>{
    if(solarOverride?.surfaces && solarOverride.model.bodies.some(b=>b.id===bodyId)){
      solarOverride.surfaces.set(bodyId,descriptor);
      if(active===solarOverride) surfaces.set(bodyId,descriptor);
    } else if(homeOverride?.surfaces && homeOverride.model.bodies.some(b=>b.id===bodyId)){
      homeOverride.surfaces.set(bodyId,descriptor);
      if(active===homeOverride) surfaces.set(bodyId,descriptor);
    }
  };
  const survey=fromAtlas(atlas,seed);
  const points=new Float64Array(survey.length*3);
  survey.forEach((star,i)=>points.set(galacticPosition(star),3*i));
  const cluster=new ClusterRuntime(seed);
  const section:StellarNeighborhood={
    seed,atlas:survey,cluster,get goal(){return pinned.place;},
    get skyWeight(){return skyWeight;},
    transit(speed,longRoute){
      coast=longRoute;
      skyWeight=Math.max(0,Math.min(1,2-speed/(2*LY)));
    },
    observer:p=>add(surveyPosition(active.place),scale(p,1/LY)),
    clusterObserver:p=>moveCluster(stellarPoint(active.place),scale(p,1/LY)),
    get sky(){return sky;},get current(){return active.place;},get local(){return active.model.bodies;},
    get destination(){return destination;},get targets(){return pinned.model.bodies;},homePlanet:homeOverride?homeOverride.model.planet.id:start.id+':b',resolve,
    defaultTargetFor,
    bodiesForStar,
    systemForStar,
    starDisplayName,
    starKelvin,
    setSurfaceOverride,
    starFor:id=>owner(id).place.id,
    tryStarFor,
    origin:()=>betweenStars(start,active.place),
    anchor(id){
      const next=owner(id);
      if(!next.model.bodies.some(b=>b.id===id)) throw RangeError('unknown body '+id);
      if(next===active) return;
      active=next; pending=undefined;
      sky=localIndex([0,0,0]);
      publish();
    },
    select(id){
      const selected=resolve(id);
      if(!selected) return false;
      const old=pinned.place;
      pinned=owner(id);
      if(isClusterStar(pinned.place)&&typeof Worker!=='undefined')cluster.enable();
      if(isClusterStar(pinned.place)||isClusterStar(old)||!occupied(pinned.place.cell,seed)||!occupied(old.cell,seed))
        sky=localIndex(scale(skyCenter,LY));
      destination=pinned.model.bodies.find(b=>b.id===selected.id)!;
      publish();
      return true;
    },
    nearestTargets(){
      return sky.filter(s=>s.star.id!==active.place.id && length(s.position)<12)
        .sort((a,b)=>length(a.position)-length(b.position)).slice(0,8).map(s=>defaultTargetFor(s.star.id));
    },
    focus(position,direction,zoom=1,detailVisible){
      if(skyWeight<0.15)return null;
      const [x,y,z]=scale(position,1/LY);
      let score=Math.cos(2.6*Math.PI/(180*zoom)), best=null;
      for(const entry of sky){
        const [a,b,c]=entry.position, dx=a-x,dy=b-y,dz=c-z;
        const proj=dx*direction[0]+dy*direction[1]+dz*direction[2];
        if(proj<=0) continue;
        const d2=dx*dx+dy*dy+dz*dz;
        if(proj*proj<=score*score*d2 || d2>=(SKY_RANGE-0.25)**2 || d2<1e-6) continue;
        const r=Math.sqrt(d2);
        score=proj/r; best={entry,distance:r*LY};
      }
      // Telescope picking uses the same sample as the far-field GPU
      // instances. Ignore the faint end of the handoff and off-axis halos.
      if(zoom>=3){
        const eye=section.observer(position);
        score=Math.max(score,Math.cos(0.024/zoom));
        for(let i=0;i<points.length;i+=3){
          const dx=points[i]!-eye[0],dy=points[i+1]!-eye[1],dz=points[i+2]!-eye[2];
          const proj=dx*direction[0]+dy*direction[1]+dz*direction[2];
          if(proj<=0)continue;
          const d2=dx*dx+dy*dy+dz*dz;
          if(d2<70**2||proj*proj<=score*score*d2)continue;
          const star=survey[i/3]!,r=Math.sqrt(d2);
          score=proj/r;
          best={entry:{star,position:scale(betweenStars(active.place,star),1/LY)},distance:r*LY};
        }
        // The detailed v2 survey and its GPU buffers share the same cell
        // ordering. Resolve only a winning address, not every star object.
        const snapshot=cluster.current;
        if(snapshot){
          const observer=section.clusterObserver(position);
          for(const d of snapshot.details){
            if(!d.render||(detailVisible&&!detailVisible(d.id)))continue;
            const host=snapshot.proxies.find(g=>g.id===d.id);
            if(!host)continue;
            const [hx,hy,hz]=clusterDelta(observer,host.center);
            if(cluster.focalPx*host.radius/Math.max(host.radius,Math.hypot(hx,hy,hz))<16)continue;
            const {blocks,offsets}=d.render;
            let win=-1,range=0;
            for(let i=0;i<blocks.length;i+=3){
              const dx=hx+blocks[i]!*1024+offsets[i]!,dy=hy+blocks[i+1]!*1024+offsets[i+1]!,dz=hz+blocks[i+2]!*1024+offsets[i+2]!;
              const proj=dx*direction[0]+dy*direction[1]+dz*direction[2];
              const d2=dx*dx+dy*dy+dz*dz;
              if(proj<=0||d2<70**2||proj*proj<=score*score*d2)continue;
              range=Math.sqrt(d2);score=proj/range;win=i;
            }
            if(win>=0){
              const star=resolveClusterStar(starId({galaxy:host.address,cell:[d.cells[win]!,d.cells[win+1]!,d.cells[win+2]!]}));
              best={entry:{star,position:scale(betweenStars(active.place,star),1/LY)},distance:range*LY};
            }
          }
        }
      }
      return best;
    },
  };
  function relativeState(id:string,t:number) {
    const e=owner(id), local=e.model.bodyStateAt(id,t);
    return e===active?local:{...local,position:add(betweenStars(active.place,e.place),local.position)};
  }
  function framesAtBody(id:string,t:number):SystemFrames {
    const e=owner(id);
    const system=stamp.get(e.place.id) ?? starFrame(e.place);
    const state=e.model.bodyStateAt(id,t);
    const inertial=createFrame(id+':inertial',system,state.position);
    const fixed=createFrame(id+':fixed',inertial,[0,0,0],state.fixedRotation);
    return {universe:root,system,inertial,fixed};
  }
  const system:SystemModel={
    get ephemeris(){return active.model.ephemeris;},
    get star(){return active.model.star;},get planet(){return active.model.planet;},
    get spinAxis(){return active.model.spinAxis;},get planetPositionInSystem(){return active.model.planetPositionInSystem;},
    get bodies(){return bodies;},framesAtBody,framesAt:t=>framesAtBody(active.model.planet.id,t),
    bodyStateAt:relativeState,bodiesAt:t=>bodies.map(b=>relativeState(b.id,t)),
    bodyPositionAt:(id,t)=>relativeState(id,t).position,
    bodySunDirectionAt:(id,t)=>owner(id).model.bodySunDirectionAt(id,t),
    bodySolarElevation:(id,d,t)=>owner(id).model.bodySolarElevation(id,d,t),
    timeForSunElevationOn:(id,d,e)=>owner(id).model.timeForSunElevationOn(id,d,e),
    sphereOfInfluence:id=>owner(id).model.sphereOfInfluence(id),
    sunDirectionInertial:()=>active.model.sunDirectionInertial(),
    sunDirectionAt:t=>active.model.sunDirectionAt(t),
    solarElevation:(d,t)=>active.model.solarElevation(d,t),
    timeForSunElevation:(d,e)=>active.model.timeForSunElevation(d,e),
    activeBodyAt(p,t) {
      const near=localPrimary(p);
      if(near.id!==active.place.id && near.id!==pinned.place.id && near.id!==pending?.place.id)
        pending=makeEntry(near);
      const local=owner(near.id).model;
      const pos=sub(p,betweenStars(active.place,near));
      // Stay inertial outside the influence spheres, including during free flight.
      return local.activeBodyAt(pos,t,'star');
    },
  };
  if(isClusterStar(start)&&typeof Worker!=='undefined')cluster.enable();
  const regions=new Map<string,{url:string;base:readonly import('../planet/raster.ts').RasterGrid[]}>();
  if(overrides?.homeWorld) for(const [k,v] of overrides.homeWorld.regions) regions.set(k,v);
  if(overrides?.solarWorld) for(const [k,v] of overrides.solarWorld.regions) regions.set(k,v);
  const alienPicks = seed === 42 ? [MOONLIT_RIDGE, STARLIT_COVE, ...CURATED_ALIEN_PRESETS] : [];
  const presets=(homeOverride||solarOverride)
    ? [...(overrides?.homeWorld?.presets ?? []),...(overrides?.solarWorld?.presets ?? []),...alienPicks]
    : [active.model,pinned.model].map((m,i):CameraPreset=>({
        id:i===0?'Departure':'Arrival',title:m.planet.name+' · 轨道',bodyId:m.planet.id,
        dir:normalize([1,0.3,0]),altitude:m.planet.radius*1.5,heading:[0,1,0],pitch:-Math.PI/2,
        fovYDeg:60,sunElevationDeg:44,
      }));
  return {system,presets,regions,neighborhood:section,surfaces};
}
