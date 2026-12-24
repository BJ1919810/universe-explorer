import { add, distance, length, scale, type Vec3 } from '../core/vec3.ts';
import { clusterDelta, clusterPoint, moveCluster, galaxyRecord, parseGalaxyId, starId, REGION_LY, type ClusterPoint, type GalaxyRecord } from '../universe/cluster.ts';
import { ClusterClient, type LoadedCatalog, type LoadedGalaxyDetail } from '../universe/clusterClient.ts';
import { clusterCoreStar, diskVector, isClusterStar, resolveClusterStar } from '../universe/clusterStars.ts';
import { stellarPoint, starName, type StarAddress, type StellarNeighborhood } from '../universe/sector.ts';
import { galaxyAt, GROUP } from '../universe/group.ts';
import { galacticPosition } from '../universe/galaxy.ts';

const get=(id:string)=>document.getElementById(id)!;
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:1});
type Marker={x:number;y:number;galaxy:GalaxyRecord};

/** K-map's cluster view. The survey has its own short-lived worker; closing
 * it frees the preview cache. Every route is a real stellar address. */
export class ClusterMap {
  private readonly panel=get('cluster-atlas') as HTMLDialogElement;
  private readonly canvas=get('cluster-map-view') as HTMLCanvasElement;
  private readonly input=get('cluster-address') as HTMLInputElement;
  private readonly events=new AbortController();
  private readonly resize=new ResizeObserver(()=>{if(this.isOpen)this.draw();});
  private client:ClusterClient|undefined;
  private data:LoadedCatalog|undefined;
  private center:ClusterPoint=clusterPoint([0,0,0],[0,0,0]);
  private selected:StarAddress|undefined;
  private host:GalaxyRecord|undefined;
  private disk=false;
  private request=0;
  private unit=1;
  private markers:Marker[]=[];
  private starMarkers:{x:number;y:number;index:number}[]=[];
  private detail:LoadedGalaxyDetail|undefined;
  private busy=false;
  private status='';
  constructor(private readonly region:StellarNeighborhood,private readonly select:(id:string)=>boolean,
    private readonly position:()=>Vec3,private readonly legacy:()=>void){
    const {signal}=this.events;
    const click=(id:string,fn:()=>void)=>get(id).addEventListener('click',fn,{signal});
    click('cluster-close',()=>this.panel.close());
    click('cluster-legacy',()=>{this.panel.close();this.legacy();});
    click('cluster-here',()=>{
      this.disk=false;this.center=this.observer();void this.load();
    });
    click('cluster-back',()=>{
      this.disk=false;if(this.host)this.center=this.host.center;void this.load();
    });
    click('cluster-enter',()=>{
      if(!this.host||this.host.legacy)return;
      this.disk=true;this.center=this.host.center;void this.load();
    });
    click('cluster-lookup',()=>this.lookup());
    click('cluster-select',()=>{
      if(!this.selected) return;
      const targetId=this.region.defaultTargetFor(this.selected.id);
      if(this.select(targetId)) this.panel.close();
      else {
        this.status='无法解析目标天体：'+targetId;
        this.draw();
      }
    });
    this.input.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.key==='Enter'){e.preventDefault();this.lookup();}
      if(e.key==='Escape'){e.preventDefault();this.input.blur();}
    },{signal});
    this.input.addEventListener('input',()=>this.input.setCustomValidity(''),{signal});
    this.panel.addEventListener('close',()=>{if(!this.isOpen)this.release();},{signal});
    this.resize.observe(this.canvas);
    let down:{x:number;y:number}|undefined;
    this.canvas.addEventListener('pointerdown',e=>{
      down={x:e.offsetX,y:e.offsetY};this.canvas.setPointerCapture(e.pointerId);
    },{signal});
    this.canvas.addEventListener('pointercancel',()=>{down=undefined;},{signal});
    this.canvas.addEventListener('pointerup',e=>{
      if(!down)return;
      const dx=e.offsetX-down.x,dy=e.offsetY-down.y;down=undefined;
      if(Math.hypot(dx,dy)>5&&!this.disk){
        try{this.center=moveCluster(this.center,[-dx/this.unit,0,-dy/this.unit]);void this.load();}
        catch(e){this.status=String(e);this.draw();}
        return;
      }
      if(Math.hypot(dx,dy)>5)return;
      if(this.disk&&this.host&&this.detail?.id===this.host.id){
        let best=14**2,index=-1;
        for(const s of this.starMarkers){
          const d=(s.x-e.offsetX)**2+(s.y-e.offsetY)**2;
          if(d<best){best=d;index=s.index;}
        }
        if(index>=0){
          const a=this.detail.cells;
          this.selected=resolveClusterStar(starId({galaxy:this.host.address,cell:[a[index]!,a[index+1]!,a[index+2]!]}));
        }
      }else{
        let best=20**2,host:GalaxyRecord|undefined;
        for(const m of this.markers){
          const d=(m.x-e.offsetX)**2+(m.y-e.offsetY)**2;
          if(d<best){best=d;host=m.galaxy;}
        }
        if(host)this.choose(host);
      }
      this.draw();
    },{signal});
  }
  get isOpen(){return this.panel.open;}
  private observer(){return this.region.clusterObserver(this.position());}
  open(){
    if(this.isOpen)return;
    this.release();this.region.cluster.enable();
    this.client=new ClusterClient();this.center=this.observer();this.disk=false;
    this.selected=this.region.goal;this.host=isClusterStar(this.selected)?this.selected.host:undefined;
    if(this.host)this.center=this.host.center;
    this.panel.showModal();void this.load();
  }
  key(code:string){
    if(!this.isOpen)return false;
    if(code==='KeyK'||code==='Escape'){this.panel.close();return true;}
    if(code==='Enter'&&!(document.activeElement instanceof HTMLButtonElement))get('cluster-select').click();
    return code!=='Tab'&&!(code==='Enter'&&document.activeElement instanceof HTMLButtonElement);
  }
  private release(){
    this.request++;this.client?.dispose();this.client=undefined;this.data=undefined;this.detail=undefined;
    this.busy=false;
  }
  private choose(g:GalaxyRecord){
    this.host=g;
    if(!g.legacy){this.selected=clusterCoreStar(g);return;}
    const disk=GROUP[g.address.slot]!;
    let best:StarAddress|undefined,min=Infinity;
    for(const s of this.region.atlas){
      const p=galacticPosition(s);
      if(galaxyAt(p)!==disk)continue;
      const d=distance(p,disk.center);
      if(d<min){min=d;best=s;}
    }
    this.selected=best;
  }
  private lookup(){
    const value=this.input.value.trim();
    try{
      if(value.startsWith('ue:galaxy:2:')){
        const a=parseGalaxyId(value);
        if(a.seed!==this.region.seed)throw Error('种子不匹配');
        this.choose(galaxyRecord(a));this.center=this.host!.center;this.disk=false;
      }else if(value.startsWith('ue:star:2:')){
        const s=resolveClusterStar(value.replace(/:[bcd](?::m[1-3])?$/,''));
        if(s.address.galaxy.seed!==this.region.seed)throw Error('种子不匹配');
        this.host=s.host;this.selected=s;this.center=s.host.center;this.disk=true;
      }else{
        const parts=value.split(/[,，·]/).map(v=>v.trim());
        if(parts.length!==3||!parts.every(v=>/^-?\d+$/.test(v)))throw Error('输入分区三个整数或完整天体地址');
        this.center=clusterPoint(parts.map(Number) as Vec3,[0,0,0]);this.disk=false;
      }
      this.input.setCustomValidity('');this.input.blur();void this.load();
    }catch(e){this.input.setCustomValidity(String(e));this.input.reportValidity();}
  }
  private async load(){
    const client=this.client;if(!client)return;
    const id=++this.request;
    this.busy=true;this.status='正在更新目录…';this.draw();
    try{
      const data=await client.query({seed:this.region.seed,observer:this.center,focalPx:935,pinned:this.host?.id});
      if(id!==this.request)return;
      this.data=data;
      this.detail=this.disk?data.details.find(d=>d.id===this.host?.id):undefined;
      this.status=this.disk&&!this.detail?'星盘目录尚未就绪':'';
    }catch(e){
      if(id===this.request&&!(e instanceof DOMException&&e.name==='AbortError'))this.status=String(e);
    }finally{
      if(id===this.request){this.busy=false;this.draw();}
    }
  }
  private draw(){
    if(!this.isOpen)return;
    const c=this.canvas,w=c.width=c.clientWidth,h=c.height=c.clientHeight;if(!w||!h)return;
    const ctx=c.getContext('2d')!,center=this.center;
    ctx.fillStyle='#040912';ctx.fillRect(0,0,w,h);
    this.markers=[];this.starMarkers=[];
    const mark=(x:number,y:number,r:number,color:string)=>{
      ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.stroke();
    };
    if(this.disk&&this.host&&!this.host.legacy){
      const g=this.host,d=this.detail?.id===g.id?this.detail.render:undefined;
      this.unit=Math.min(w,h)/(2.25*g.radius);
      ctx.strokeStyle='#35506a';ctx.beginPath();ctx.arc(w/2,h/2,g.radius*this.unit,0,Math.PI*2);ctx.stroke();
      if(d){
        for(let i=0;i<d.blocks.length;i+=3){
          const p=diskVector(g,[d.blocks[i]!*1024+d.offsets[i]!,d.blocks[i+1]!*1024+d.offsets[i+1]!,d.blocks[i+2]!*1024+d.offsets[i+2]!]);
          const x=w/2+p[0]*this.unit,y=h/2+p[2]*this.unit;
          if(x<0||x>w||y<0||y>h)continue;
          this.starMarkers.push({x,y,index:i});ctx.fillStyle='#b9d8ff9c';ctx.fillRect(x,y,1.3,1.3);
        }
      }
      if(this.selected&&isClusterStar(this.selected)&&this.selected.host.id===g.id){
        const p=scale(add(this.selected.cell,this.selected.offset),4);
        mark(w/2+p[0]*this.unit,h/2+p[2]*this.unit,10,'#ffd79b');
      }
      get('cluster-level').textContent=g.name+' · 星盘 · '+fmt(this.starMarkers.length)+' 个代表恒星';
    }else{
      this.unit=Math.min(w,h)/(7*REGION_LY);
      const project=(p:ClusterPoint)=>{const [x,y,z]=clusterDelta(center,p);return [w/2+x*this.unit,h/2+(z-y*0.25)*this.unit] as const;};
      ctx.strokeStyle='#1d3047';ctx.lineWidth=1;
      const grid=REGION_LY*this.unit;
      for(let i=-4;i<=4;i++){
        const x=w/2+(i-0.5)*grid-center.local[0]*this.unit,y=h/2+(i-0.5)*grid-center.local[2]*this.unit;
        ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();
      }
      for(const g of this.data?.proxies??[]){
        const [x,y]=project(g.center);if(x<0||x>w||y<0||y>h)continue;
        this.markers.push({x,y,galaxy:g});
        const r=g.legacy?4.5:2+Math.min(3,g.radius/19000);
        const halo=ctx.createRadialGradient(x,y,0,x,y,r*2.5);
        halo.addColorStop(0,g.legacy?'#e9d0a8':'#c2d9ff');halo.addColorStop(0.3,'#648ccf77');halo.addColorStop(1,'#182a4d00');
        ctx.fillStyle=halo;ctx.fillRect(x-r*2.5,y-r*2.5,r*5,r*5);
        if(this.host?.id===g.id)mark(x,y,12,'#ffd79b');
      }
      const [x,y]=project(this.observer());
      if(this.selected){
        const [tx,ty]=project(stellarPoint(this.selected));
        ctx.strokeStyle='#ffca847a';ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(tx,ty);ctx.stroke();ctx.setLineDash([]);
        if(tx>=0&&tx<=w&&ty>=0&&ty<=h)mark(tx,ty,10,'#ffd79b');
      }
      if(x>=0&&x<=w&&y>=0&&y<=h)mark(x,y,8,'#6ae6cb');
      get('cluster-level').textContent='分区 '+center.region.join(' · ')+'　'+fmt(this.data?.proxies.length??0)+' 座星系';
    }
    ctx.fillStyle='#adc7e1';ctx.font='12px system-ui';
    const bar=this.disk?10**Math.floor(Math.log10(Math.min(w,h)*0.2/this.unit)):REGION_LY;
    ctx.fillRect(w-28-bar*this.unit,h-25,bar*this.unit,2);ctx.textAlign='right';ctx.fillText(fmt(bar)+' ly',w-28,h-32);
    get('cluster-star').textContent=this.selected?starName(this.selected):'未选择';
    get('cluster-detail').textContent=this.selected?'距离 '+fmt(length(clusterDelta(this.observer(),stellarPoint(this.selected))))+' ly\n'+
      this.selected.kelvin+' K\n'+this.selected.id:'点击星系，选择其真实目录中的恒星。';
    get('cluster-status').textContent=this.status;
    (get('cluster-enter') as HTMLButtonElement).disabled=!this.host||this.host.legacy||this.disk||this.busy;
    (get('cluster-select') as HTMLButtonElement).disabled=!this.selected;
    (get('cluster-select') as HTMLButtonElement).dataset.id=this.selected?this.region.defaultTargetFor(this.selected.id):'';
    (get('cluster-back') as HTMLButtonElement).disabled=!this.disk;
  }
  dispose(){this.release();this.events.abort();this.resize.disconnect();this.panel.close();}
}
