import { mulberry32 } from '../core/hash.ts';
import { deriveSeed, M2_PLANET, type BodyDefinition } from './bodies.ts';
import { G, orbitalPeriod, type OrbitElements } from './orbits.ts';
import { sphereOfInfluenceOf } from './system.ts';

const tau=2*Math.PI;
const massOf=(radius:number,density:number)=>4*Math.PI*radius**3*density/3;
const numerals=['I','II','III'] as const;

function solid(id:string,name:string,r:number,mass:number,orbit:OrbitElements,
               style:'ice'|'basalt'|'lunar',parent?:BodyDefinition):BodyDefinition {
  const rand=mulberry32(deriveSeed(id,'geology/1'));
  const ice=style==='ice';
  const scale=Math.min(1,r/2_500_000);
  const seaLevel=-30000;
  return {
    id,name,kind:'planet',landable:true,surfaceStyle:style,orbit,
    ...(parent ? {parentId:parent.id} : {}),
    radius:r,mass,surfaceGravity:G*mass/r**2,seaLevel,atmosphere:null,
    siderealRotationPeriod:parent ? orbit.period : 38000+rand()*130000,
    axialTiltRad:parent ? 0 : rand()*0.74,
    terrain:{
      ...M2_PLANET.terrain!,bodyRadius:r,seed:deriveSeed(id,'terrain'),climateSeed:deriveSeed(id,'climate'),
      seaLevel,spinAxis:[0,1,0],basinRelief:ice?0.4:0.76,
      continentFrequency:2.4+rand()*4,continentAmplitude:(ice?1800:3450)*scale,
      mountainAmplitude:(ice?1200:2800)*scale,mountainFrequency:17+rand()*28,
      detailFrequency:r/3500,detailAmplitude:(ice?150:420)*scale,
      microFrequency:r/190,microAmplitude:ice?1.3:3.5,fineFrequency:r/7,
      relief:ice?'ice-rifts/1':style==='lunar'?'impacts/2':'impacts/1',
    },
  };
}

function satelliteFamily(star:BodyDefinition,planet:BodyDefinition):BodyDefinition[] {
  const host=planet.orbit!;
  const draw=mulberry32(deriveSeed(planet.id,'moons/1'))();
  const gas=planet.kind==='gasgiant';
  const count=gas ? (draw<0.3?1:draw<0.8?2:3) : draw>(planet.id.endsWith(':b')?0.25:0.72) ? 1 : 0;
  const moons:BodyDefinition[]=[];
  const limit=Math.min(0.42*sphereOfInfluenceOf(planet,star.mass),
    0.33*host.semiMajorAxis*(1-host.eccentricity)*Math.cbrt(planet.mass/(3*star.mass)));
  for(let i=0;i<count;i++){
    const id=planet.id+':m'+(i+1);
    const rand=mulberry32(deriveSeed(id,'orbit/1'));
    const ice=planet.surfaceStyle==='ice' || (gas ? i>0 || rand()<0.38 : rand()<0.22);
    const r=gas ? (0.024+rand()*0.023)*planet.radius : (0.14+rand()*0.115)*planet.radius;
    const mass=massOf(r,ice?1620+rand()*730:2730+rand()*980);
    // Leave room for orbital motion, an arrival at 2.4 radii and departure.
    const minAxis=Math.max(6*planet.radius,4.5*r/(mass/planet.mass)**0.4);
    const axis=Math.max(minAxis,gas ? planet.radius*(9+rand()*1.5)*2.25**i :
      Math.min(planet.radius*(13+rand()*12),limit*0.77));
    const soi=axis*(mass/planet.mass)**0.4;
    if(axis+soi>limit || r<300000) continue;
    const orbit:OrbitElements={
      semiMajorAxis:axis,eccentricity:0,period:orbitalPeriod(axis,planet.mass),
      inclination:host.inclination+rand()*0.08,longitudeOfAscendingNode:host.longitudeOfAscendingNode,
      argumentOfPeriapsis:rand()*tau,meanAnomalyAtEpoch:rand()*tau,
    };
    moons.push(solid(id,planet.name+' '+numerals[i],r,mass,orbit,ice?'ice':'lunar',planet));
  }
  return moons;
}

/** Additional worlds use independent random streams. b and c retain their
 * original orbits, seeds and ordering, regardless of satellite count. */
export function companions(star:BodyDefinition,b:BodyDefinition,c?:BodyDefinition):BodyDefinition[] {
  const planets=c?[b,c]:[b];
  const draw=mulberry32(deriveSeed(star.id,'outer-d/1'));
  if(c && draw()<0.68){
    const id=star.id+':d';
    const axis=c.orbit!.semiMajorAxis*(1.85+1.72*draw());
    const ice=draw()<0.65;
    const r=2.3e6+draw()*3.8e6;
    const mass=massOf(r,ice?2140+draw()*1200:4140+draw()*1700);
    const orbit:OrbitElements={
      semiMajorAxis:axis,period:orbitalPeriod(axis,star.mass),eccentricity:draw()*0.14,
      inclination:draw()*0.19,longitudeOfAscendingNode:tau*draw(),
      argumentOfPeriapsis:tau*draw(),meanAnomalyAtEpoch:tau*draw(),
    };
    planets.push(solid(id,star.name+' d',r,mass,orbit,ice?'ice':'basalt'));
  }
  return [...planets,...planets.flatMap(p=>satelliteFamily(star,p))];
}

export function bodyLabel(body:BodyDefinition):string {
  if(body.stellar) return '恒星 '+body.stellar.kelvin+' K';
  if(body.kind==='star') return '恒星';
  if(body.kind==='gasgiant') return '气态巨行星';
  switch(body.surfaceStyle){
    case 'ice': return body.parentId?'冰卫星':'冰封行星';
    case 'lunar': return body.parentId?'岩质卫星':'无大气岩星';
    case 'martian': return '荒漠岩星';
    case 'basalt': return '玄武岩行星';
    case 'volcanic': return '火山行星';
    default: return '温带行星';
  }
}
