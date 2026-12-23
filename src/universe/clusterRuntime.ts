import { distance, length } from '../core/vec3.ts';
import { clusterDelta, type ClusterPoint } from './cluster.ts';
import { ClusterClient, type LoadedCatalog } from './clusterClient.ts';

/** Flight-facing catalog lifecycle. Movement coalesces while a query runs;
 * do not repeatedly cancel every frame at warp speeds and starve the worker.
 * An explicit target change does supersede pending work. */
export class ClusterRuntime {
  private client:ClusterClient|undefined;
  private requested:{eye:ClusterPoint;focal:number;pin?:string}|undefined;
  private pending=false;
  private serial=0;
  private retryAt=0;
  private closed=false;
  private errorValue:string|null=null;
  focalPx=935;
  constructor(private readonly seed:number){}
  get enabled(){return !!this.client;}
  get current():LoadedCatalog|undefined{return this.client?.current;}
  get error(){return this.errorValue;}
  enable(){
    if(!this.client&&!this.closed)this.client=new ClusterClient();
  }
  update(eye:ClusterPoint,focal:number,pin?:string){
    const client=this.client;
    if(!client||this.closed)return;
    this.focalPx=Math.min(1e6,Math.max(1,focal));
    const old=this.requested;
    const changed=old?.pin!==pin;
    if(this.pending&&!changed)return;
    if(performance.now()<this.retryAt&&!changed)return;
    if(old&&!changed&&distance(old.eye.region,eye.region)===0&&
       length(clusterDelta(old.eye,eye))<100&&Math.abs(this.focalPx/old.focal-1)<0.05)return;
    const nearest=this.current?.proxies.reduce((d,g)=>Math.min(d,length(clusterDelta(eye,g.center))),Infinity)??Infinity;
    // In a nearby disk preserve detail thresholds. In the void, update by
    // at most 100k ly, far smaller than an 8M ly partition.
    const threshold=Math.max(100,Math.min(100000,nearest*0.035));
    if(old&&!changed&&distance(old.eye.region,eye.region)===0&&
       length(clusterDelta(old.eye,eye))<threshold&&Math.abs(this.focalPx/old.focal-1)<0.05)return;
    this.requested={eye,focal:this.focalPx,pin};
    const id=++this.serial;this.pending=true;
    void client.query({seed:this.seed,observer:eye,focalPx:this.focalPx,pinned:pin}).then(()=>{
      if(id!==this.serial)return;
      this.errorValue=null;this.pending=false;
    },e=>{
      if(id!==this.serial)return;
      this.pending=false;this.requested=undefined;
      if(e.name!=='AbortError'){this.errorValue=String(e);this.retryAt=performance.now()+1000;}
    });
  }
  dispose(){
    this.closed=true;this.serial++;this.client?.dispose();this.client=undefined;
  }
}
