/** Heliocentric EQJ with Y and Z exchanged on BOTH sides of a rotation.
 * The reflection changes the sign of angular velocity, not longitude.
 * Keep astronomy-engine out of M3 and of the tile worker bundle. */
import {
  Body, HelioState, KM_PER_AU, MakeTime, RotationAxis, Rotation_EQD_EQJ,
  SiderealTime, type AstroTime,
} from 'astronomy-engine';
import { quatConjugate, quatFromAxisAngle, quatMultiply, quatNormalize, quatRotate, type Quat } from '../core/quat.ts';
import { cross, dot, normalize, type Vec3 } from '../core/vec3.ts';
import { geodeticDirection } from '../planet/shape.ts';
import { deriveSeed, M1_PLANET, type BodyDefinition } from './bodies.ts';
import { createSystem, type BodyState, type Ephemeris } from './system.ts';
import type { CameraPreset } from './presets.ts';
import type { RasterGrid } from '../planet/raster.ts';
import type { World } from './world.ts';

const DAY = 86400, AU = KM_PER_AU * 1000;
const RAD = Math.PI/180;
export const SOLAR_EPOCH = Date.parse('2026-06-21T17:00:00Z');
const at = (seconds: number) => MakeTime((SOLAR_EPOCH-Date.UTC(2000,0,1,12))/86400000 + seconds/DAY);

function orientation(body: Body, time: AstroTime): Quat {
  const axis = RotationAxis(body,time);
  const pole: Vec3 = [axis.north.x,axis.north.z,axis.north.y];
  let meridian: Vec3;
  if (body === Body.Earth) {
    // Greenwich apparent sidereal time is relative to the equator of date.
    const theta = SiderealTime(time)*15*RAD, m = Rotation_EQD_EQJ(time).rot;
    const component = (i:number)=>m[0]![i]!*Math.cos(theta)+m[1]![i]!*Math.sin(theta);
    meridian = [component(0),component(2),component(1)];
  } else {
    const a = axis.ra*15*RAD;
    const node: Vec3 = [-Math.sin(a),0,Math.cos(a)];
    meridian = quatRotate(quatFromAxisAngle(pole,-axis.spin*RAD),node);
  }
  const tilt = quatNormalize([pole[2],0,-pole[0],1+pole[1]]);
  const ref = quatRotate(tilt,[1,0,0]);
  const angle = Math.atan2(dot(pole,cross(ref,meridian)),dot(ref,meridian));
  return quatNormalize(quatMultiply(quatFromAxisAngle(pole,angle),tilt));
}

export interface PlanetaryRingSpec {
  /** 主环系内径（米，相对行星中心）。 */
  readonly innerRadius: number;
  /** 主环系外径（米，相对行星中心）。 */
  readonly outerRadius: number;
  /** 行星自转轴倾角（弧度）。 */
  readonly tiltRad: number;
  /** 卡西尼环缝内缘半径（米）。 */
  readonly cassiniInner: number;
  /** 卡西尼环缝外缘半径（米）。 */
  readonly cassiniOuter: number;
  /** 可选恩克环缝中心半径（米）。 */
  readonly enckeRadius?: number;
  /** 内环（C 环/暗尘）基色。 */
  readonly innerColor: number;
  /** 外环（B/A 环冰晶）基色。 */
  readonly outerColor: number;
  /** 光学不透明度基准 [0..1]。 */
  readonly opacity: number;
  /** 进环近景碎冰/陨石颗粒密度倍率。 */
  readonly particleDensity: number;
  /** 3D 可穿越环带物理半厚度（米）。 */
  readonly thicknessMeters: number;
  /** 确定性程序化密度带与碎石分布种子。 */
  readonly seed: number;
}

export interface SolarRingMetadata extends PlanetaryRingSpec {
  readonly tilt: number;
  readonly cassiniGap: readonly [number, number];
}

export interface SolarBodyDefinition extends BodyDefinition {
  readonly rings?: SolarRingMetadata;
}

/** 土星物理环系元数据（参考 JPL/NASA 卡西尼观测尺度：赤道半径 60,268 km）。 */
export const SATURN_RING_SPEC: SolarRingMetadata = {
  innerRadius: 74_500_000,
  outerRadius: 140_220_000,
  tiltRad: 26.73 * RAD,
  tilt: 26.73 * RAD,
  cassiniInner: 117_580_000,
  cassiniOuter: 122_170_000,
  cassiniGap: [117_580_000, 122_170_000],
  enckeRadius: 133_589_000,
  innerColor: 0x9c8b78,
  outerColor: 0xe8dcc8,
  opacity: 0.92,
  particleDensity: 1.0,
  thicknessMeters: 480,
  seed: deriveSeed('sol:saturn', 'rings'),
};

export const SOLAR_RING_SPECS: Readonly<Record<string, SolarRingMetadata>> = {
  'sol:saturn': SATURN_RING_SPEC,
};

export const ringSpecForSolarBody = (bodyId: string): SolarRingMetadata | null =>
  SOLAR_RING_SPECS[bodyId] ?? null;

type Entry = {key:Body; body:SolarBodyDefinition; parent?:Body; distance?:number};

function entry(key:Body, name:string, radius:number, mass:number, periodDays:number,
               gravity:number, tilt:number, distance?:number, parent:Body=Body.Sun): Entry {
  const id = 'sol:'+key.toLowerCase();
  const landable = key!==Body.Sun && key!==Body.Jupiter && key!==Body.Saturn;
  const seaLevel = key===Body.Earth ? 0 : -30000;
  const terrain = landable ? {...M1_PLANET.terrain!,seed:deriveSeed(id,'terrain'),
    climateSeed:deriveSeed(id,'climate'),spinAxis:[0,1,0] as Vec3,bodyRadius:radius,seaLevel} : null;
  const rings = SOLAR_RING_SPECS[id];
  return {key, parent, distance, body:{
    id,name,radius,mass,siderealRotationPeriod:periodDays*DAY,axialTiltRad:tilt*RAD,
    surfaceGravity:gravity,landable,seaLevel,orbit:null,terrain,
    kind:landable ? 'planet' : key===Body.Sun?'star':'gasgiant',
    ...(key===Body.Sun ? { stellar: { kelvin: 5772, tint: 0xfff8ef } } : {}),
    ...(parent !== Body.Sun ? { parentId: 'sol:' + parent.toLowerCase() } : {}),
    ...(landable ? { surfaceStyle: key===Body.Moon?'lunar':key===Body.Mars?'martian':'temperate' } : {}),
    atmosphere:key===Body.Earth ? M1_PLANET.atmosphere : key===Body.Mars ? {
      height:80000,scaleHeight:11000,rayleigh:[1.6e-6,1.1e-6,0.8e-6],sunIntensity:3.4,
    } : null,
    ...(rings ? { rings } : {}),
  }};
}

// The distances below only size Laplace spheres. Ephemerides supply positions.
const catalog = [
  entry(Body.Sun,'太阳',695700000,1.9885e30,25.38,274,7.25),
  entry(Body.Earth,'地球',6378137,5.97217e24,0.99726968,9.8,23.44,AU),
  entry(Body.Moon,'月球',1737400,7.346e22,27.32166,1.62,6.68,384400000,Body.Earth),
  entry(Body.Mars,'火星',3389500,6.41691e23,1.02595676,3.71,25.19,1.5237*AU),
  entry(Body.Jupiter,'木星',71492000,1.898125e27,0.41354,24.79,3.13,5.203*AU),
  entry(Body.Saturn,'土星',60268000,5.6834e26,0.44401,10.44,26.73,9.537*AU),
];
const get = (id:string) => {
  const found = catalog.find(e=>e.body.id===id);
  if (!found) throw Error('Unknown solar body '+id);
  return found;
};

export function solarEphemeris(): Ephemeris {
  // Bound memory to one timestamp shared by navigation, lighting and rendering.
  const cache = new Map<string,BodyState>();
  let stamp = NaN;
  return {
    epochMs:SOLAR_EPOCH,
    timeRange:[(Date.UTC(2000,0)-SOLAR_EPOCH)/1000,(Date.UTC(2051,0)-SOLAR_EPOCH)/1000-1],
    sphereOfInfluence(id){
      const {body,parent,distance} = get(id);
      if (!distance) return Infinity;
      const primary = catalog.find(e=>e.key===parent)!.body;
      return distance*(body.mass/primary.mass)**0.4;
    },
    stateAt(id,seconds) {
      if (!Number.isFinite(seconds) || seconds<this.timeRange[0] || seconds>this.timeRange[1])
        throw RangeError('Solar clock outside 2000–2050 UTC');
      if (stamp!==seconds) { cache.clear();stamp=seconds; }
      const old=cache.get(id);
      if (old) return old;
      const {key}=get(id);
      const time=at(seconds), s=HelioState(key,time);
      const q=orientation(key,time);
      // Relative rotation over one second includes pole precession and libration.
      const d=quatMultiply(orientation(key,at(seconds+0.5)),quatConjugate(orientation(key,at(seconds-0.5))));
      const k=d[3]<0?-2:2;
      const state: BodyState={
        id,position:[s.x*AU,s.z*AU,s.y*AU],velocity:[s.vx*AU/DAY,s.vz*AU/DAY,s.vy*AU/DAY],
        fixedRotation:q,spinAxis:quatRotate(q,[0,1,0]),angularVelocity:[d[0]*k,d[1]*k,d[2]*k],
      };
      cache.set(id,state);
      return state;
    },
  };
}

export type SolarPresetId =
  | 'SaturnRingEntry'
  | 'SaturnRings'
  | 'EarthOrbit'
  | 'EarthCoast'
  | 'MoonCopernicus'
  | 'MoonEarthrise'
  | 'MarsValles'
  | 'JupiterBands';

export interface SolarPreset extends Omit<CameraPreset, 'id'> {
  readonly id: SolarPresetId;
}

/**
 * 太阳系精选导航坐标（土星环穿行入口、环系全景、地球轨道/海岸、月球大型环形山、火星水手谷、木星云带）。
 * 与 `CAMERA_PRESETS` 及 `CURATED_ALIEN_PRESETS` 各自独立，不改变 `CURATED_ALIEN_PRESETS` 长度。
 */
export const CURATED_SOLAR_PRESETS: readonly SolarPreset[] = [
  {
    id: 'SaturnRingEntry',
    title: '土星 · B环穿行入口',
    bodyId: 'sol:saturn',
    dir: normalize([0.92, 32 / 104_500_000, 0.391918]),
    altitude: 104_500_000 - 60_268_000,
    heading: normalize([-1.0, 0, 0.06]),
    up: [0, 1, 0],
    pitch: -0.05,
    fovYDeg: 64,
    sunElevationDeg: 22,
  },
  {
    id: 'SaturnRings',
    title: '土星 · 环系与卡西尼环缝',
    bodyId: 'sol:saturn',
    dir: normalize([0.82, 0.44, 0.365]),
    altitude: 165_000_000,
    heading: [0, 1, 0],
    pitch: -1.65,
    fovYDeg: 63,
    sunElevationDeg: 24,
  },
  {
    id: 'EarthOrbit',
    title: '地球 · 蓝星轨道全景',
    bodyId: 'sol:earth',
    dir: geodeticDirection(-120, 28),
    altitude: 11_500_000,
    heading: [0, 1, 0],
    pitch: -1.44,
    fovYDeg: 60,
    sunElevationDeg: 46,
  },
  {
    id: 'EarthCoast',
    title: '地球 · 蔚蓝海岸',
    bodyId: 'sol:earth',
    dir: geodeticDirection(-122.65, 37.85),
    altitude: 0,
    heightAboveGround: 45,
    heading: normalize([0.38, 0.48, -0.79]),
    pitch: -0.08,
    fovYDeg: 62,
    sunElevationDeg: 26,
  },
  {
    id: 'MoonCopernicus',
    title: '月球 · 哥白尼环形山',
    bodyId: 'sol:moon',
    dir: geodeticDirection(-20.08, 9.62),
    altitude: 0,
    heightAboveGround: 6500,
    heading: normalize([0.32, 0.88, -0.35]),
    pitch: -0.34,
    fovYDeg: 60,
    sunElevationDeg: 18,
  },
  {
    id: 'MoonEarthrise',
    title: '月球 · 蓝星地出',
    bodyId: 'sol:moon',
    dir: [0.20501840489897127, -0.973476980492624, 0.10153827900671207],
    altitude: 0,
    heightAboveGround: 4.0,
    heading: [0.9755737780465782, 0.21161032991430048, 0.05896500539715594],
    pitch: 0.08,
    fovYDeg: 24,
    time: 28296000,
    sunElevationDeg: 8.3,
  },
  {
    id: 'MarsValles',
    title: '火星 · 水手谷大峡谷',
    bodyId: 'sol:mars',
    dir: geodeticDirection(-59.2, -13.9),
    altitude: 0,
    heightAboveGround: 14_000,
    heading: normalize([0.92, -0.14, 0.36]),
    pitch: -0.28,
    fovYDeg: 62,
    sunElevationDeg: 22,
  },
  {
    id: 'JupiterBands',
    title: '木星 · 云带风暴高轨',
    bodyId: 'sol:jupiter',
    dir: normalize([0.92, 0.24, 0.31]),
    altitude: 42_000_000,
    heading: [0, 1, 0],
    pitch: -1.44,
    fovYDeg: 60,
    sunElevationDeg: 38,
  },
];

export function solarWorld(earth:readonly RasterGrid[],moon:readonly RasterGrid[],mars:readonly RasterGrid[]): World {
  const bodies=catalog.map(e=>e.body);
  const system=createSystem(bodies[0]!,bodies[1]!,bodies.slice(2),[],solarEphemeris());
  const dir=geodeticDirection(-119.594,37.745);
  const valley: CameraPreset={id:'Valley',title:'优胜美地 · 山谷',bodyId:system.planet.id,
    dir,heading:normalize([-dir[2],0,dir[0]]),pitch:-0.22,altitude:0,heightAboveGround:1100,
    time:0,fovYDeg:63,sunElevationDeg:0};
  const orbits=catalog.map(({key,body}):CameraPreset=>({
    id:key as CameraPreset['id'],title:body.name+' · 轨道',bodyId:body.id,
    dir:body.kind==='star'?[0,1,0]:system.bodySunDirectionAt(body.id,0),
    heading:body.kind === 'gasgiant' ? [0,1,0] : [1,0,0],altitude:body.radius*1.45,pitch:-Math.PI/2,time:0,fovYDeg:60,sunElevationDeg:90,
  }));
  const landmark=(id:'Olympus'|'Tycho', title:string, bodyId:string, lon:number, lat:number, altitude:number):CameraPreset=>({
    id,title,bodyId,dir:geodeticDirection(lon,lat),heading:[0,1,0],altitude,
    heightAboveGround:altitude,fovYDeg:60,pitch:-1.04,sunElevationDeg:26,
  });
  const layers=new Map([['sol:earth',earth],['sol:moon',moon],['sol:mars',mars]]);
  const regions=new Map([
    ['sol:earth',{url:'dem/yosemite.json',base:[]}],
    ['sol:moon',{url:'dem/moon.json',base:[]}],
    ['sol:mars',{url:'dem/mars.json',base:[]}],
  ]);
  return {system,regions,presets:[
    valley,{...valley,id:'Trail',title:'优胜美地 · 谷底',heightAboveGround:1.7,pitch:0.08},
    landmark('Tycho','月球 · 第谷坑','sol:moon',-11.36,-43.31,95000),
    landmark('Olympus','火星 · 奥林帕斯山','sol:mars',226.2,18.6,530000),
    ...(CURATED_SOLAR_PRESETS as unknown as readonly CameraPreset[]),
    ...orbits],
    surfaces:new Map(bodies.filter(b=>b.landable).map(b=>[b.id,{
      ...(layers.get(b.id)!.length ? {kind:'rasterComposite' as const,grids:layers.get(b.id)!} : {kind:'procedural' as const}),
      bodyId:b.id,params:b.terrain!,
      shape:b.id===system.planet.id ? {kind:'oblate' as const,a:b.radius,b:b.radius*(1-1/298.257222101)}
        : {kind:'sphere' as const,radius:b.radius},
    }])),
  };
}
