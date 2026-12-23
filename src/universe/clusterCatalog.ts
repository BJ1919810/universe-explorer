import { ByteBudgetCache } from '../streaming/cache.ts';
import { length, type Vec3 } from '../core/vec3.ts';
import { atlasCells } from './galaxy.ts';
import { GROUP } from './group.ts';
import { clusterPoint, clusterDelta, galaxyId, galaxyRecord, parseGalaxyId, regionCount, REGION_LIMIT,
  type ClusterPoint, type GalaxyRecord, type GalaxyAddress } from './cluster.ts';
import { clusterAtlas, clusterRenderData, type ClusterRenderData } from './clusterStars.ts';

/** Counts bound simultaneously resident content, not the theoretical universe.
 * Bytes below are typed payload bytes only, not JS heap or GPU allocations. */
export const CLUSTER_BUDGET={window:3,proxies:384,details:3,partitions:400,partitionBytes:2*1024*1024,
  atlasEntries:6,atlasBytes:12*1024*1024,proxyEnter:0.75,proxyExit:0.5,detailEnter:16,detailExit:12} as const;
export interface CatalogQuery {
  seed:number;
  observer:ClusterPoint;
  focalPx:number;
  pinned?:string;
  previousProxies?:readonly string[];
  previousDetails?:readonly string[];
  /** Client has these complete immutable detail buffers from an accepted result. */
  knownDetails?:readonly string[];
}
export interface GalaxyProxy extends GalaxyRecord { px:number; distanceLY:number; }
export interface GalaxyDetail { id:string; coordinates:'legacy-global'|'galaxy-local'; cells?:Int32Array; render?:ClusterRenderData; }
type AtlasPayload={cells:Int32Array;render?:ClusterRenderData};
export interface CatalogResult {
  proxies:GalaxyProxy[];
  details:GalaxyDetail[];
  stats:{seen:number; generatedPartitions:number; reusedPartitions:number; generatedAtlases:number;
    partitions:number; partitionBytes:number; atlasEntries:number; atlasBytes:number; detailCells:number; elapsedMs:number};
}
const stride=6;
const abort=(signal:AbortSignal)=>{if(signal.aborted)throw new DOMException('catalog replaced','AbortError');};
const yieldThread=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
function pack(seed:number,region:Vec3){
  const arr=new Float64Array(regionCount(seed,region)*stride);
  for(let i=0;i<arr.length/stride;i++){
    const g=galaxyRecord({seed,region,slot:i});
    arr.set([...g.center.local,g.radius,g.tilt,g.phase],i*stride);
  }
  return arr;
}
function unpack(a:GalaxyAddress,arr:Float64Array):GalaxyRecord{
  const i=a.slot*stride,legacy=a.region.every(x=>x===0);
  return {id:galaxyId(a),address:a,center:{region:a.region,local:[arr[i]!,arr[i+1]!,arr[i+2]!]},
    radius:arr[i+3]!,tilt:arr[i+4]!,phase:arr[i+5]!,legacy,
    name:legacy?GROUP[a.slot]!.name:'星系 '+a.region.join('·')+' / '+a.slot};
}

export class ClusterCatalog {
  private readonly partitions=new ByteBudgetCache<string,Float64Array>({maxEntries:CLUSTER_BUDGET.partitions,maxBytes:CLUSTER_BUDGET.partitionBytes});
  private readonly atlases=new ByteBudgetCache<string,AtlasPayload>({maxEntries:CLUSTER_BUDGET.atlasEntries,maxBytes:CLUSTER_BUDGET.atlasBytes});
  async query(q:CatalogQuery,signal:AbortSignal,reverse=false):Promise<CatalogResult>{
    abort(signal);
    const start=performance.now(),eye=clusterPoint(q.observer.region,q.observer.local),b=CLUSTER_BUDGET;
    if(!Number.isSafeInteger(q.seed)||!Number.isFinite(q.focalPx)||q.focalPx<=0||q.focalPx>1e6)throw RangeError('catalog query');
    if((q.previousProxies?.length??0)>b.proxies||(q.previousDetails?.length??0)>b.details||
       (q.knownDetails?.length??0)>b.details)throw RangeError('catalog history budget');
    const prev=new Set(q.previousProxies),prevDetail=new Set(q.previousDetails),known=new Set(q.knownDetails);
    const pin=q.pinned?parseGalaxyId(q.pinned):undefined;
    if(pin&&pin.seed!==q.seed)throw RangeError('foreign galaxy');
    const retained:GalaxyProxy[]=[];
    let seen=0,generatedPartitions=0,reusedPartitions=0,generatedAtlases=0;
    const rank=(a:GalaxyProxy,c:GalaxyProxy)=>Number(c.id===q.pinned)-Number(a.id===q.pinned)||
      c.px-a.px||(a.id<c.id?-1:a.id>c.id?1:0);
    function visit(g:GalaxyRecord){
      seen++;
      const distanceLY=length(clusterDelta(eye,g.center));
      const px=q.focalPx*g.radius/Math.max(g.radius,distanceLY);
      if(g.id!==q.pinned&&px<(prev.has(g.id)?b.proxyExit:b.proxyEnter))return;
      const e={...g,px,distanceLY};
      if(retained.length===b.proxies&&rank(e,retained.at(-1)!)>=0)return;
      let lo=0,hi=retained.length;
      while(lo<hi){const m=(lo+hi)>>1;if(rank(e,retained[m]!)<0)hi=m;else lo=m+1;}
      retained.splice(lo,0,e);
      if(retained.length>b.proxies)retained.pop();
    }
    if(pin)visit(galaxyRecord(pin));
    const side=2*b.window+1;
    for(let n=0;n<side**3;n++){
      const t=reverse?side**3-1-n:n;
      const r=eye.region.map((v,i)=>v+Math.floor(t/side**i)%side-b.window) as Vec3;
      if(r.every(x=>Math.abs(x)<=REGION_LIMIT)){
        const key=q.seed+':'+r.join(',');
        let arr=this.partitions.get(key);
        if(arr)reusedPartitions++;
        else{arr=pack(q.seed,r);generatedPartitions++;this.partitions.set(key,arr,arr.byteLength);}
        const count=arr.length/stride;
        for(let i=0;i<count;i++){
          const slot=reverse?count-1-i:i;
          const g=unpack({seed:q.seed,region:r,slot},arr);
          if(g.id!==q.pinned)visit(g);
        }
      }
      // Bound one slice of computation and allow the worker to receive cancellation.
      if(n%12===11){await yieldThread();abort(signal);}
    }
    abort(signal);
    // Reserve a detail slot for the locked target only after it meets the
    // promotion threshold. A larger foreground galaxy must not evict it.
    const selected=retained.filter(g=>g.px>=(prevDetail.has(g.id)?b.detailExit:b.detailEnter))
      .sort(rank).slice(0,b.details);
    const details:GalaxyDetail[]=[];
    let detailCells=0;
    for(const g of selected){
      await yieldThread();abort(signal);
      let payload=this.atlases.get(g.id);
      if(!payload){
        const cells=g.legacy?atlasCells(q.seed,0,GROUP[g.address.slot]!.center,GROUP[g.address.slot]!):clusterAtlas(g.address);
        const render=g.legacy?undefined:clusterRenderData(g,cells);
        payload={cells,render};
        this.atlases.set(g.id,payload,cells.byteLength+(render?render.blocks.byteLength+render.offsets.byteLength+render.colors.byteLength:0));
        generatedAtlases++;
      }
      detailCells+=payload.cells.length/3;
      // Transfer copies, not the cache's backing buffers.
      const r=payload.render;
      details.push({id:g.id,coordinates:g.legacy?'legacy-global':'galaxy-local',...(known.has(g.id)?{}:{
        cells:payload.cells.slice(),...(r?{render:{blocks:r.blocks.slice(),offsets:r.offsets.slice(),colors:r.colors.slice()}}:{})
      })});
    }
    abort(signal);
    return {proxies:retained,details,stats:{seen,generatedPartitions,reusedPartitions,generatedAtlases,
      partitions:this.partitions.size,partitionBytes:this.partitions.bytes,atlasEntries:this.atlases.size,
      atlasBytes:this.atlases.bytes,detailCells,elapsedMs:performance.now()-start}};
  }
  clear(){this.partitions.clear();this.atlases.clear();}
}
