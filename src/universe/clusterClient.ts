import type { CatalogQuery, CatalogResult, GalaxyDetail } from './clusterCatalog.ts';
import type { ClusterReply, ClusterRequest } from './cluster.worker.ts';

export type LoadedGalaxyDetail=GalaxyDetail&{cells:Int32Array};
export type LoadedCatalog=Omit<CatalogResult,'details'>&{details:LoadedGalaxyDetail[]};
type Pending={id:number;resolve:(value:LoadedCatalog)=>void;reject:(error:Error)=>void};

/** Own one worker, publish only the most recent request and retain only the
 * accepted detail buffers. No unbounded promises, no detached cache buffers. */
export class ClusterClient {
  private readonly worker:Worker;
  private pending:Pending|undefined;
  private serial=0;
  private disposed=false;
  private failed:Error|undefined;
  private accepted:LoadedCatalog|undefined;
  constructor(){
    this.worker=new Worker(new URL('./cluster.worker.ts',import.meta.url),{type:'module'});
    this.worker.onmessage=({data}:MessageEvent<ClusterReply>)=>this.receive(data);
    this.worker.onerror=e=>this.fail(new Error('cluster worker: '+e.message));
    this.worker.onmessageerror=()=>this.fail(new Error('cluster worker message error'));
  }
  get current(){return this.accepted;}
  private rejectPending(error:Error){
    this.pending?.reject(error);this.pending=undefined;
  }
  private fail(error:Error){
    this.failed=error;this.rejectPending(error);this.worker.terminate();
  }
  private receive(message:ClusterReply){
    const pending=this.pending;
    if(!pending||message.id!==pending.id)return;
    this.pending=undefined;
    if('error' in message){pending.reject(new Error(message.error));return;}
    try{
      const details=message.result.details.map(d=>{
        const old=this.accepted?.details.find(x=>x.id===d.id);
        const cells=d.cells??old?.cells,render=d.render??old?.render;
        if(!cells||(d.coordinates==='galaxy-local'&&!render))throw Error('missing cluster detail '+d.id);
        return {...d,cells,render};
      });
      this.accepted={...message.result,details};
      pending.resolve(this.accepted);
    }catch(error){pending.reject(error instanceof Error?error:new Error(String(error)));}
  }
  query(q:Omit<CatalogQuery,'previousProxies'|'previousDetails'|'knownDetails'>):Promise<LoadedCatalog>{
    if(this.disposed||this.failed)return Promise.reject(this.failed??new Error('cluster client disposed'));
    this.rejectPending(new DOMException('catalog replaced','AbortError'));
    const old=this.accepted;
    const id=++this.serial;
    const query={...q,previousProxies:old?.proxies.map(g=>g.id),previousDetails:old?.details.map(d=>d.id),
      knownDetails:old?.details.map(d=>d.id)};
    return new Promise((resolve,reject)=>{
      this.pending={id,resolve,reject};
      try{this.worker.postMessage({id,query} satisfies ClusterRequest);}
      catch(error){this.rejectPending(error instanceof Error?error:new Error(String(error)));}
    });
  }
  cancel(){
    if(this.disposed)return;
    this.rejectPending(new DOMException('catalog cancelled','AbortError'));
    if(!this.failed)this.worker.postMessage({cancel:true} satisfies ClusterRequest);
  }
  dispose(){
    if(this.disposed)return;
    this.cancel();this.disposed=true;this.accepted=undefined;this.worker.terminate();
  }
}
