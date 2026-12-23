import type { RasterGrid } from '../planet/raster.ts';
import { syntheticGlobalGrid } from '../planet/raster.ts';
import type { TerrainDescriptor } from '../planet/source.ts';
import { M1_PLANET, M1_STAR, SYSTEM_BODIES } from './bodies.ts';
import { CAMERA_PRESETS, type CameraPreset } from './presets.ts';
import { createSystem, type SystemModel } from './system.ts';
import type { StellarNeighborhood } from './sector.ts';

/** Everything the renderer needs to play a system, independent of its dynamics. */
export interface World {
  readonly neighborhood?: StellarNeighborhood;
  readonly system:SystemModel;
  readonly presets:readonly CameraPreset[];
  readonly surfaces:ReadonlyMap<string,TerrainDescriptor>;
  readonly regions:ReadonlyMap<string,{url:string; base:readonly RasterGrid[]}>;
}

export function proceduralWorld(oblate=false, synthetic=false):World {
  const system=createSystem(M1_STAR,M1_PLANET,SYSTEM_BODIES,oblate?[M1_PLANET.id]:[]);
  const surfaces=new Map<string,TerrainDescriptor>();
  const regions=new Map<string,{url:string; base:readonly RasterGrid[]}>();
  for (const body of system.bodies) {
    if (!body.terrain) continue;
    const aligned=oblate && body.id===M1_PLANET.id;
    const params=aligned ? {...body.terrain,spinAxis:[0,1,0] as [number,number,number]} : body.terrain;
    const shape=aligned ? {kind:'oblate' as const,a:body.radius,b:body.radius*0.99665}
      : {kind:'sphere' as const,radius:body.radius};
    const fields={params,shape,bodyId:body.id};
    if (synthetic && body.id===M1_PLANET.id) {
      const grids=[syntheticGlobalGrid()];
      surfaces.set(body.id,{...fields,kind:'rasterComposite',grids});
      regions.set(body.id,{url:'dem/uplands.json',base:grids});
    } else surfaces.set(body.id,{...fields,kind:'procedural'});
  }
  return {system,surfaces,regions,presets:CAMERA_PRESETS};
}
