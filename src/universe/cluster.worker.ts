import { ClusterCatalog, type CatalogQuery, type CatalogResult } from './clusterCatalog.ts';

export type ClusterRequest={id:number;query:CatalogQuery}|{cancel:true};
export type ClusterReply={id:number;result:CatalogResult}|{id:number;error:string};
const catalog=new ClusterCatalog();
let next:Extract<ClusterRequest,{query:CatalogQuery}>|undefined;
let controller:AbortController|undefined;
let running=false;
async function drain(){
  if(running)return;
  running=true;
  try{
    while(next){
      const request=next;next=undefined;
      controller=new AbortController();
      try{
        const result=await catalog.query(request.query,controller.signal);
        if(!controller.signal.aborted)self.postMessage({id:request.id,result} satisfies ClusterReply,
          {transfer:result.details.flatMap(d=>[...(d.cells?[d.cells.buffer as ArrayBuffer]:[]),...(d.render?[d.render.blocks.buffer,d.render.offsets.buffer,d.render.colors.buffer] as ArrayBuffer[]:[])])});
      }catch(error){
        if(!controller.signal.aborted)self.postMessage({id:request.id,error:String(error)} satisfies ClusterReply);
      }
      controller=undefined;
    }
  }finally{running=false;}
}
self.onmessage=({data}:MessageEvent<ClusterRequest>)=>{
  controller?.abort();
  if('cancel' in data){next=undefined;return;}
  next=data;void drain();
};
