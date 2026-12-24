import { type Vec3, distance } from '../core/vec3.ts';
import { atlasCells, density, galacticPosition, HOME_X, nearby } from '../universe/galaxy.ts';
import { GROUP, MILKY_WAY, galaxyAt, inDisk, type Galaxy } from '../universe/group.ts';
import { type StarAddress, type StellarNeighborhood, fromAtlas, starAt } from '../universe/sector.ts';
import { bodyLabel } from '../universe/companions.ts';
import { resolveRingSpecForBody } from '../render/planetaryRings.ts';
import { isClusterStar } from '../universe/clusterStars.ts';
import {
  searchScenicDestinations,
  type ScenicCandidate,
  type ScenicFilterMode,
} from '../universe/scenicFinder.ts';
import { ClusterMap } from './clusterMap.ts';

const get=(id:string)=>document.getElementById(id)!;
const number=(x:number)=>x.toLocaleString('zh-CN',{maximumFractionDigits:x<100?2:0});
type Point={star:StarAddress;x:number;y:number};
// Incline the survey by 17° so different vertical columns separate on
// screen. Use the inverse projection on the current height plane for pan.
const tilt=17*Math.PI/180,cs=Math.cos(tilt),sn=Math.sin(tilt);
const bearing=0.64,ux=Math.cos(bearing),uz=Math.sin(bearing);
const inverse=(x:number,z:number):Vec3=>{
  const d=(ux*x+uz*z)*(1/cs-1);
  return [x+ux*d,0,z+uz*d];
};

/** Orthographic survey. The navigation cursor always identifies a real
 * catalog member. Pan/zoom change only the survey, never the flight pose. */
export class GalaxyMap {
  private readonly panel=get('galaxy') as HTMLDialogElement;
  private readonly canvas=get('atlas') as HTMLCanvasElement;
  private readonly toggle=get('galaxy-toggle');
  private readonly region:StellarNeighborhood;
  private readonly position:()=>Vec3;
  private selected:StarAddress;
  private selectedBodyId='';
  private lastBodiesStarId='';
  private center:Vec3=[0,0,0];
  private zoom=0;
  private disk=MILKY_WAY;
  private readonly catalogs=new Map<Galaxy,StarAddress[]>();
  private labels:{x:number;y:number;disk:Galaxy}[]=[];
  private unit=1;
  private points:Point[]=[];
  private readonly events=new AbortController();
  private readonly resize=new ResizeObserver(()=>{if(this.panel.open)this.draw();});
  private readonly clusterMap:ClusterMap;
  get isOpen(){return this.panel.open||this.clusterMap.isOpen;}

  private readonly getVisitedStarIds?: () => ReadonlySet<string>;
  private readonly getBookmarkedStarIds?: () => ReadonlySet<string>;
  private readonly getSimTime?: () => number;
  private scenicAbort: AbortController | null = null;
  private activeScenicMode: ScenicFilterMode | null = null;
  private selectedScenicBodyId = '';

  constructor(
    region:StellarNeighborhood,
    select:(id:string)=>boolean,
    position:()=>Vec3,
    extras?: {
      readonly getVisitedStarIds?: () => ReadonlySet<string>;
      readonly getBookmarkedStarIds?: () => ReadonlySet<string>;
      readonly getSimTime?: () => number;
    },
  ){
    this.region=region;
    this.position=position;
    this.getVisitedStarIds=extras?.getVisitedStarIds;
    this.getBookmarkedStarIds=extras?.getBookmarkedStarIds;
    this.getSimTime=extras?.getSimTime;
    this.selected=region.goal;
    this.selectedBodyId=region.defaultTargetFor(this.selected.id);
    this.clusterMap=new ClusterMap(region,select,position,()=>this.openLegacy());
    for(const g of GROUP)this.catalogs.set(g,[]);
    for(const star of region.atlas)this.catalogs.get(galaxyAt(galacticPosition(star))!)?.push(star);
    this.toggle.hidden=false;
    const {signal}=this.events;
    const button=(name:string,action:()=>void)=>get(name).addEventListener('click',action,{signal});
    button('galaxy-toggle',()=>{this.toggle.blur();this.key('KeyK');});
    button('atlas-close',()=>{this.abortScenic();this.panel.close();});
    button('atlas-select',()=>{
      const targetId=this.selectedBodyId || this.region.defaultTargetFor(this.selected.id);
      const ok=select(targetId);
      const msg=document.getElementById('atlas-status');
      if(ok){
        if(msg) msg.textContent='';
        this.panel.close();
      } else if(msg) {
        msg.textContent='无法解析目标天体：'+targetId+'（原航向保持不变）';
      }
    });
    button('atlas-group',()=>this.overview());
    button('atlas-cluster',()=>{this.panel.close();this.clusterMap.open();});
    button('atlas-reset',()=>this.enter(this.disk));
    button('atlas-here',()=>{
      this.center=this.observer();this.disk=galaxyAt(this.center)??this.disk;this.zoom=10;this.draw();
    });
    const chooser=get('atlas-disk') as HTMLSelectElement;
    chooser.replaceChildren(...GROUP.map((g,i)=>new Option(g.name,String(i))));
    chooser.addEventListener('change',()=>{this.enter(GROUP[chooser.selectedIndex]!);chooser.blur();},{signal});
    get('atlas-in').title = '快捷键 = / 滚轮上';
    get('atlas-out').title = '快捷键 - / 滚轮下';
    button('atlas-in',()=>this.zoomBy(1,galacticPosition(this.selected)));
    button('atlas-out',()=>this.zoomBy(-1,this.center));
    const pick=(name:string,score:(p:Vec3)=>number)=>{
      button(name,()=>{
        let best=-Infinity;
        for(const s of this.catalogs.get(this.disk)!){
          const local=inDisk(this.disk,galacticPosition(s));
          const value=score(local.map(x=>x/this.disk.scale) as Vec3);
          if(value>best){best=value;this.selected=s;}
        }
        this.enter(this.disk);
      });
    };
    pick('atlas-core',p=>-Math.hypot(...p));
    pick('atlas-rim',p=>Math.hypot(p[0],p[2]));
    pick('atlas-high',p=>Math.abs(p[1]));
    pick('atlas-arm',([x,y,z])=>density(x,0,z,region.seed%101+this.disk.phase)-Math.abs(Math.hypot(x,z)-22000)/2400-Math.abs(y)/5000);
    const address=get('atlas-address') as HTMLInputElement;
    const lookup=()=>{
      const input=address.value.trim().replaceAll('·',',').replaceAll('，',',');
      const coords=input.split(',').map(s=>s.trim());
      if(coords.length!==3||!coords.every(s=>/^-?\d+$/.test(s)&&Math.abs(Number(s))<=1000000)){
        address.setCustomValidity('输入三个整数，每项范围为 ±1000000');address.reportValidity();return;
      }
      this.selected=starAt(coords.map(Number) as Vec3,this.region.seed);
      this.center=galacticPosition(this.selected);this.zoom=10;
      this.disk=galaxyAt(this.center)??this.disk;
      address.blur();this.draw();
    };
    address.addEventListener('input',()=>address.setCustomValidity(''),{signal});
    address.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.key==='Enter'){e.preventDefault();lookup();}
      if(e.key==='Escape'){e.preventDefault();address.blur();}
    },{signal});
    button('atlas-lookup',lookup);
    const scenicButtons: Array<[string, ScenicFilterMode]> = [
      ['atlas-find-rings', 'ringed-horizon'],
      ['atlas-find-moons', 'double-moon'],
      ['atlas-find-alien', 'alien-worlds'],
    ];
    for (const [btnId, mode] of scenicButtons) {
      const btn = document.getElementById(btnId);
      if (btn) btn.addEventListener('click', () => this.runScenicSearch(mode), { signal });
    }
    this.panel.addEventListener('close', () => this.abortScenic(), { signal });
    this.resize.observe(this.canvas);
    const c=this.canvas;
    let down:Vec3|null=null;
    c.addEventListener('pointerdown',e=>{
      down=[e.offsetX,e.offsetY,0];c.setPointerCapture(e.pointerId);
    },{signal});
    c.addEventListener('pointercancel',()=>{down=null;c.style.transform='';},{signal});
    c.addEventListener('pointermove',e=>{
      if(!down)return;
      const box=c.parentElement!.getBoundingClientRect();
      c.style.transform='translate('+(e.clientX-box.left-down[0])+'px,'+(e.clientY-box.top-down[1])+'px)';
    },{signal});
    c.addEventListener('pointerup',e=>{
      if(!down)return;
      c.style.transform='';
      const box=c.getBoundingClientRect();
      const x=e.clientX-box.left,y=e.clientY-box.top,dx=x-down[0],dy=y-down[1];
      down=null;
      if(Math.hypot(dx,dy)<5) {
        const label=this.labels.find(p=>Math.abs(x-p.x)<52&&Math.abs(y-p.y)<15);
        if(label){this.enter(label.disk);return;}
        const star=this.closest(x,y);
        if(star)this.selected=star;
        if(star && this.zoom<0){this.enter(galaxyAt(galacticPosition(star))??this.disk);return;}
      }
      else {
        const [px,,pz]=inverse(dx/this.unit,dy/this.unit);
        this.center[0]-=px;this.center[2]-=pz;
      }
      this.draw();
    },{signal});
    c.addEventListener('wheel',e=>{
      e.preventDefault();
      const anchor=this.closest(e.offsetX,e.offsetY);
      if(anchor&&e.deltaY<0)this.selected=anchor;
      const [px,,pz]=inverse((e.offsetX-c.width/2)/this.unit,(e.offsetY-c.height/2)/this.unit);
      const center:Vec3=[this.center[0]+px,this.center[1],this.center[2]+pz];
      this.zoomBy(e.deltaY<0?1:-1,e.deltaY<0?(anchor?galacticPosition(anchor):center):this.center);
    },{signal,passive:false});
  }

  private observer(){return this.region.observer(this.position());}

  private overview(){
    this.center=[0,0,0];this.zoom=-1;this.draw();
  }

  private enter(disk:Galaxy){
    this.disk=disk;this.center=[...disk.center];this.zoom=0;
    if(galaxyAt(galacticPosition(this.selected))!==disk){
      const stars=this.catalogs.get(disk)!;
      this.selected=stars[Math.floor(stars.length/2)]??this.selected;
    }
    this.draw();
  }

  private zoomBy(step:number,center:Vec3){
    if(this.zoom+step<0){this.overview();return;}
    if(this.zoom+step===0){this.enter(galaxyAt(galacticPosition(this.selected))??this.disk);return;}
    this.zoom=Math.min(11,this.zoom+step);
    this.center=center;
    this.draw();
  }

  private closest(x:number,y:number) {
    let best=14**2,star:StarAddress|undefined;
    for(const p of this.points){
      const d=(p.x-x)**2+(p.y-y)**2;
      if(d<best){best=d;star=p.star;}
    }
    return star;
  }

  private openLegacy(){
    if(document.pointerLockElement)document.exitPointerLock();
    this.selected=isClusterStar(this.region.goal)?starAt([0,0,0],this.region.seed):this.region.goal;
    this.selectedBodyId=this.region.destination.id;
    this.lastBodiesStarId='';
    const msg=document.getElementById('atlas-status');
    if(msg) msg.textContent='';
    const target=galaxyAt(galacticPosition(this.selected));
    this.disk=target??galaxyAt(this.observer())??MILKY_WAY;
    this.panel.showModal();
    if(target && target===galaxyAt(this.observer()))this.enter(target);
    else this.overview();
  }

  key(code:string){
    if(this.clusterMap.isOpen)return this.clusterMap.key(code);
    if(code==='KeyK'){
      if(this.panel.open)this.panel.close();
      else if(isClusterStar(this.region.goal)||isClusterStar(this.region.current)){
        if(document.pointerLockElement)document.exitPointerLock();
        this.clusterMap.open();
      }else this.openLegacy();
      return true;
    }
    if(!this.isOpen)return false;
    if(code==='Enter' && document.activeElement instanceof HTMLButtonElement &&
      document.activeElement.id!=='atlas-close')return false;
    if(code==='Escape')this.panel.close();
    else if(code==='Enter')get('atlas-select').click();
    else if(code==='Equal')get('atlas-in').click();
    else if(code==='Minus')get('atlas-out').click();
    return code!=='Tab';
  }

  private stars():readonly StarAddress[]{
    const {seed}=this.region;
    if(this.zoom<0)return this.region.atlas;
    if(this.zoom<2)return this.catalogs.get(this.disk)!;
    if(this.zoom<10)return fromAtlas(atlasCells(seed,Math.min(5,this.zoom-1),this.center,this.disk),seed);
    const [x,y,z]=this.center;
    const group:StarAddress[]=[];
    nearby([Math.floor((x-HOME_X)/4),Math.floor(y/4),Math.floor(z/4)],this.zoom===10?15:8,seed,
      c=>group.push(starAt(c,seed)));
    return group;
  }

  private draw(){
    const c=this.canvas;
    const w=c.width=c.clientWidth,h=c.height=c.clientHeight;
    if(!w||!h)return;
    const ctx=c.getContext('2d')!;
    const group=this.zoom<0;
    // Converge to the same physical local window for all disk sizes.
    const scale=this.disk.scale**Math.max(0,1-this.zoom/10);
    const span=group?Math.max(590000,850000*h/w):116000*scale/2**this.zoom;
    const unit=this.unit=Math.min(w,h)/span;
    const project=([x,y,z]:Vec3)=>{
      const a=x-this.center[0],b=z-this.center[2];
      const shift=(cs-1)*(ux*a+uz*b)-sn*(y-this.center[1]);
      return [w/2+(a+ux*shift)*unit,h/2+(b+uz*shift)*unit] as const;
    };
    ctx.fillStyle='#040912';ctx.fillRect(0,0,w,h);
    const view=this.observer(),target=galacticPosition(this.selected);
    const [gx,gy]=project(group?[0,0,0]:this.disk.center);
    const ring=(group?100000:10000*this.disk.scale)*unit;
    ctx.strokeStyle='#85b8d81c';ctx.lineWidth=1;
    for(let i=1;i<=5;i++){
      ctx.beginPath();ctx.ellipse(gx,gy,i*ring*cs,i*ring,bearing,0,2*Math.PI);ctx.stroke();
    }
    const stars=this.stars();
    this.points=[];
    // Small additive halos trace projected star density. Only the central
    // points below are pickable. They all carry the original v1 address.
    const glow=document.createElement('canvas');
    glow.width=glow.height=48;
    const g=glow.getContext('2d')!;
    const stamp=g.createRadialGradient(24,24,0,24,24,24);
    stamp.addColorStop(0,'#609bff26');stamp.addColorStop(0.36,'#5280de0b');stamp.addColorStop(1,'#193e9300');
    g.fillStyle=stamp;g.fillRect(0,0,48,48);
    ctx.globalCompositeOperation='lighter';
    ctx.globalAlpha=group?0.08:0.36;
    for(const star of stars){
      const pos=galacticPosition(star);
      if(this.zoom>=10&&distance(pos,this.center)>span*0.5)continue;
      const [x,y]=project(pos);
      if(x<0||x>w||y<0||y>h||star.id===this.selected.id)continue;
      this.points.push({star,x,y});
      if(this.zoom<2){
        const r=(0.4+star.offset[1])*Math.min(w,h)/(group?195:68);
        ctx.drawImage(glow,x-r,y-r,2*r,2*r);
      }
    }
    ctx.globalAlpha=1;
    if(this.zoom<2)for(const disk of group?GROUP:[this.disk]){
      const [cx,cy]=project(disk.center);
      const core=ctx.createRadialGradient(cx,cy,0,cx,cy,13600*disk.scale*unit);
      core.addColorStop(0,'#ffc07c');core.addColorStop(0.32,'#ed875082');core.addColorStop(1,'#bd563400');
      ctx.fillStyle=core;ctx.fillRect(0,0,w,h);
    }
    ctx.globalAlpha=group?0.072:this.zoom<2?0.63:1;
    for(const {x,y,star} of this.points){
      const k=star.offset[0],d=(0.45+1.18*k*k)*(this.zoom<2?1:1.6);
      ctx.fillStyle=star.kelvin>4700?'#e6f5ffae':'#ffcf8b95';
      ctx.fillRect(x-d/2,y-d/2,d,d);
    }
    ctx.globalCompositeOperation='source-over';
    ctx.globalAlpha=1;
    const [sx,sy]=project(view),[tx,ty]=project(target);
    ctx.lineWidth=3;ctx.strokeStyle='#020813ad';
    ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(tx,ty);ctx.stroke();
    ctx.lineWidth=1.25;ctx.strokeStyle='#ffca84';ctx.setLineDash([5,5]);
    ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(tx,ty);ctx.stroke();ctx.setLineDash([]);
    const mark=(x:number,y:number,r:number,color:string)=>{
      ctx.strokeStyle='#06101e';ctx.lineWidth=4;
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.stroke();
      ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=1.6;
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.stroke();
      ctx.beginPath();ctx.arc(x,y,3,0,2*Math.PI);ctx.fill();
    };
    mark(sx,sy,7,'#69f1d1');mark(tx,ty,13,'#ffd495');
    // 探索足迹与手账图钉叠加（仅视觉渲染，零投影偏移）
    const visitedIds = this.getVisitedStarIds?.();
    const bookmarkedIds = this.getBookmarkedStarIds?.();
    if ((visitedIds && visitedIds.size > 0) || (bookmarkedIds && bookmarkedIds.size > 0)) {
      for (const { x, y, star: ptStar } of this.points) {
        if (visitedIds?.has(ptStar.id)) {
          ctx.strokeStyle = 'rgba(126, 232, 181, 0.72)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(x, y, 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (bookmarkedIds?.has(ptStar.id)) {
          ctx.fillStyle = '#ffd485';
          ctx.beginPath();
          ctx.moveTo(x, y - 6);
          ctx.lineTo(x + 4.5, y);
          ctx.lineTo(x, y + 6);
          ctx.lineTo(x - 4.5, y);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    if(tx>=0&&tx<=w&&ty>=0&&ty<=h)this.points.push({x:tx,y:ty,star:this.selected});
    const star=this.selected;
    const name=star.cell.join(' · ');
    ctx.font='13px system-ui';ctx.fillStyle='#ffdda7';
    const labelX=tx>w-190 ? tx-ctx.measureText(name).width-18 : tx+18;
    if(!group){
      ctx.fillStyle='#030914c9';ctx.fillRect(labelX-5,ty-24,ctx.measureText(name).width+10,21);
      ctx.fillStyle='#ffdda7';ctx.fillText(name,labelX,ty-9);
    }
    this.labels=[];
    if(group)for(const disk of GROUP){
      const [x,y]=project(disk.center);
      const top=y+56000*disk.scale*unit+16;
      this.labels.push({x,y:top,disk});
      ctx.fillStyle='#0c1c2f';ctx.fillRect(x-52,top-14,104,28);
      ctx.strokeStyle=disk===this.disk?'#ffcf90':'#38536c';ctx.strokeRect(x-52,top-14,104,28);
      ctx.textAlign='center';ctx.fillStyle='#e7f1fc';ctx.fillText(disk.name+'  ›',x,top+5);
    }
    const bar=10**Math.floor(Math.log10(span*0.18));
    ctx.fillStyle='#b9d4ee';ctx.fillRect(w-32-bar*unit,h-24,bar*unit,2);
    ctx.textAlign='right';ctx.fillText(number(bar)+' ly',w-32,h-32);
    (get('atlas-disk') as HTMLSelectElement).selectedIndex=GROUP.indexOf(this.disk);
    get('galaxy-level').textContent=(group?'星系群 · 点击星系进入':this.disk.name+'　L'+this.zoom+'　'+(this.zoom<2?'星盘投影':this.zoom<10?'区域抽样':'邻域星表'))+'　'+number(this.points.length)+' 个星标';
    const host=galaxyAt(target);
    const [dx,dy,dz]=inDisk(host??MILKY_WAY,target);
    const starLabel=this.region.starDisplayName(star);
    const starK=this.region.starKelvin(star);
    get('atlas-star').textContent=(host?.name??'旧地址')+'　'+starLabel;
    get('atlas-detail').textContent='航程　'+number(distance(view,target))+' ly\n色温　'+starK+
      ' K'+(host?'\n距星系中心轴　'+number(Math.hypot(dx,dz))+' ly\n盘面高度　'+number(dy)+' ly':'');
    this.renderBodies(star);
    get('atlas-address').title='当前种子 '+this.region.seed+' · 输入旧版星区坐标';
  }

  private renderBodies(star: StarAddress): void {
    const bodies=this.region.bodiesForStar(star.id);
    if(this.lastBodiesStarId!==star.id){
      this.lastBodiesStarId=star.id;
      const defaultId=this.region.defaultTargetFor(star.id);
      if(!bodies.some(b=>b.id===this.selectedBodyId)){
        this.selectedBodyId=bodies.some(b=>b.id===defaultId)?defaultId:(bodies[0]?.id??defaultId);
      }
    }
    const selectBtn=get('atlas-select') as HTMLButtonElement;
    selectBtn.dataset.id=this.selectedBodyId;
    const host=bodies[0];
    const picked=bodies.find(b=>b.id===this.selectedBodyId);
    const shortOf=(b: { name: string; kind: string })=>{
      if(b.kind==='star') return b.name;
      if(host && b.name.startsWith(host.name+' ')) return b.name.slice(host.name.length).trim();
      return b.name;
    };
    selectBtn.textContent=picked?'设置航向 · '+shortOf(picked)+'  ↵':'设置航向　↵';

    const highlightEl=document.getElementById('atlas-highlight');
    if(highlightEl){
      const ringedGas=bodies.filter(b=>b.kind==='gasgiant' && resolveRingSpecForBody(b)!==null);
      const iceMoonsOfRinged=bodies.filter(b=>b.surfaceStyle==='ice' && b.parentId && ringedGas.some(g=>g.id===b.parentId));
      const gasCount=bodies.filter(b=>b.kind==='gasgiant').length;
      const moonCount=bodies.filter(b=>!!b.parentId).length;
      const hasVolcanic=bodies.some(b=>b.surfaceStyle==='volcanic');
      let summary='常规恒星系 · 可按需直选轨道天体';
      if(star.id.endsWith(':1,0,0') && bodies.some(b=>b.id==='sol:earth')) summary='太阳系 · 真实近似星历与土星环系';
      else if(star.id.endsWith(':0,0,0') && bodies.some(b=>b.id==='ue:body:procedural-planet-0001')) summary='宜居母星系 · 出生行星与生态试点所在';
      else if(iceMoonsOfRinged.length>0) summary=`${iceMoonsOfRinged.length} 颗冰卫星绕行带环巨行星 · 可着陆观环`;
      else if(ringedGas.length>0) summary=`含带环气态巨行星 · 共 ${moonCount} 颗卫星可探索`;
      else if(gasCount>0 && moonCount>0) summary=`含气态巨行星与 ${moonCount} 颗卫星`;
      else if(hasVolcanic) summary='含火山岩质行星 · 适合低空地热观景';
      highlightEl.textContent=summary;
    }

    const hostList=document.getElementById('atlas-bodies');
    if(!hostList) return;
    const ordered=bodies.filter(b=>!b.parentId).flatMap(p=>[p,...bodies.filter(m=>m.parentId===p.id)]);
    hostList.replaceChildren(...ordered.map(body=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.className='atlas-body-btn'+(body.parentId?' is-moon':'')+(body.id===this.selectedBodyId?' is-selected':'');
      btn.dataset.bodyId=body.id;
      btn.setAttribute('aria-selected',String(body.id===this.selectedBodyId));
      const left=document.createElement('span');
      left.className='atlas-body-name';
      left.textContent=shortOf(body)+' · '+bodyLabel(body);
      const right=document.createElement('span');
      right.className='atlas-body-tags';
      if(resolveRingSpecForBody(body)!==null){
        const tag=document.createElement('em');
        tag.className='atlas-tag ring';
        tag.textContent='星环';
        right.append(tag);
      }
      if(body.landable){
        const tag=document.createElement('em');
        tag.className='atlas-tag land';
        tag.textContent='可着陆';
        right.append(tag);
      }
      btn.append(left,right);
      btn.addEventListener('click',()=>{
        this.selectedBodyId=body.id;
        this.renderBodies(star);
      });
      return btn;
    }));
  }

  private abortScenic(): void {
    if (this.scenicAbort) {
      this.scenicAbort.abort();
      this.scenicAbort = null;
    }
  }

  private runScenicSearch(mode: ScenicFilterMode): void {
    const resultsHost = document.getElementById('atlas-scenic-results');
    const statusEl = document.getElementById('atlas-scenic-status');
    this.abortScenic();

    if (this.activeScenicMode === mode && resultsHost && !resultsHost.hidden) {
      this.activeScenicMode = null;
      this.selectedScenicBodyId = '';
      resultsHost.hidden = true;
      resultsHost.replaceChildren();
      if (statusEl) statusEl.textContent = '';
      this.syncScenicModeButtons();
      return;
    }

    this.activeScenicMode = mode;
    this.syncScenicModeButtons();
    const controller = new AbortController();
    this.scenicAbort = controller;

    const obs = this.observer();
    const originCell: Vec3 = !isClusterStar(this.region.current)
      ? [this.region.current.cell[0], this.region.current.cell[1], this.region.current.cell[2]]
      : [Math.floor((obs[0] - HOME_X) / 4), Math.floor(obs[1] / 4), Math.floor(obs[2] / 4)];
    const result = searchScenicDestinations(this.region, {
      mode,
      observerGalacticPos: obs,
      originCell,
      simTime: this.getSimTime?.() ?? 0,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (this.scenicAbort === controller) this.scenicAbort = null;

    if (!resultsHost || !statusEl) return;
    if (result.candidates.length === 0) {
      resultsHost.hidden = true;
      resultsHost.replaceChildren();
      statusEl.textContent = '周边暂未命中符合条件的观景地（可缩放至银河盘面或稍后再试）';
      return;
    }

    const modeLabel = mode === 'ringed-horizon' ? '冰面看环' : mode === 'double-moon' ? '多卫星' : '异星地貌';
    statusEl.textContent = `${modeLabel} · 扫描 ${result.scannedStars} 星，命中 ${result.candidates.length} 处（${result.elapsedMs.toFixed(1)} ms）`;
    resultsHost.hidden = false;
    resultsHost.replaceChildren(...result.candidates.map((cand, idx) => this.buildScenicButton(cand, idx)));
  }

  private buildScenicButton(cand: ScenicCandidate, index: number): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-scenic-btn' + (cand.bodyId === this.selectedScenicBodyId ? ' is-selected' : '');
    btn.dataset.scenicIndex = String(index);
    btn.dataset.bodyId = cand.bodyId;

    const top = document.createElement('div');
    top.className = 'atlas-scenic-top';
    const name = document.createElement('span');
    name.textContent = `${cand.starLabel} · ${cand.bodyShortName}`;
    const dist = document.createElement('span');
    dist.className = 'atlas-scenic-dist';
    dist.textContent = `${number(cand.distanceLy)} ly`;
    top.append(name, dist);

    const meta = document.createElement('div');
    meta.className = 'atlas-scenic-meta';
    const sum = document.createElement('span');
    sum.textContent = cand.summary;
    const pill = document.createElement('em');
    pill.className = `atlas-scenic-pill is-${cand.visibility}`;
    pill.textContent = cand.visibilityLabel;
    meta.append(sum, pill);

    btn.append(top, meta);
    btn.addEventListener('click', () => {
      this.selectedScenicBodyId = cand.bodyId;
      this.selected = cand.star;
      this.selectedBodyId = cand.bodyId;
      this.lastBodiesStarId = cand.star.id;
      this.center = galacticPosition(cand.star);
      this.zoom = 10;
      this.disk = galaxyAt(this.center) ?? this.disk;
      const resultsHost = document.getElementById('atlas-scenic-results');
      if (resultsHost) {
        for (const el of resultsHost.querySelectorAll('.atlas-scenic-btn')) {
          el.classList.toggle('is-selected', (el as HTMLElement).dataset.bodyId === cand.bodyId);
        }
      }
      this.draw();
    });
    return btn;
  }

  private syncScenicModeButtons(): void {
    const ids: Array<[string, ScenicFilterMode]> = [
      ['atlas-find-rings', 'ringed-horizon'],
      ['atlas-find-moons', 'double-moon'],
      ['atlas-find-alien', 'alien-worlds'],
    ];
    for (const [id, mode] of ids) {
      document.getElementById(id)?.classList.toggle('is-active', this.activeScenicMode === mode);
    }
  }

  dispose(){
    this.abortScenic();
    this.clusterMap.dispose();this.events.abort();this.resize.disconnect();this.panel.close();this.toggle.hidden=true;
  }
}
