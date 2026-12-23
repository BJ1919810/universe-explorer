import { type Vec3, distance } from '../core/vec3.ts';
import { atlasCells, density, galacticPosition, HOME_X, nearby } from '../universe/galaxy.ts';
import { GROUP, MILKY_WAY, galaxyAt, inDisk, type Galaxy } from '../universe/group.ts';
import { type StarAddress, type StellarNeighborhood, fromAtlas, starAt } from '../universe/sector.ts';
import { isClusterStar } from '../universe/clusterStars.ts';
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

  constructor(region:StellarNeighborhood,select:(id:string)=>void,position:()=>Vec3){
    this.region=region;
    this.position=position;
    this.selected=region.goal;
    this.clusterMap=new ClusterMap(region,select,position,()=>this.openLegacy());
    for(const g of GROUP)this.catalogs.set(g,[]);
    for(const star of region.atlas)this.catalogs.get(galaxyAt(galacticPosition(star))!)?.push(star);
    this.toggle.hidden=false;
    const {signal}=this.events;
    const button=(name:string,action:()=>void)=>get(name).addEventListener('click',action,{signal});
    button('galaxy-toggle',()=>{this.toggle.blur();this.key('KeyK');});
    button('atlas-close',()=>this.panel.close());
    button('atlas-select',()=>{select(this.selected.id+':b');this.panel.close();});
    button('atlas-group',()=>this.overview());
    button('atlas-cluster',()=>{this.panel.close();this.clusterMap.open();});
    button('atlas-reset',()=>this.enter(this.disk));
    button('atlas-here',()=>{
      this.center=this.observer();this.disk=galaxyAt(this.center)??this.disk;this.zoom=10;this.draw();
    });
    const chooser=get('atlas-disk') as HTMLSelectElement;
    chooser.replaceChildren(...GROUP.map((g,i)=>new Option(g.name,String(i))));
    chooser.addEventListener('change',()=>{this.enter(GROUP[chooser.selectedIndex]!);chooser.blur();},{signal});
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
    get('atlas-star').textContent=(host?.name??'旧地址')+'　'+name;
    get('atlas-detail').textContent='航程　'+number(distance(view,target))+' ly\n色温　'+star.kelvin+
      ' K'+(host?'\n距星系中心轴　'+number(Math.hypot(dx,dz))+' ly\n盘面高度　'+number(dy)+' ly':'');
    get('atlas-select').dataset.id=star.id+':b';
    get('atlas-address').title='当前种子 '+this.region.seed+' · 输入旧版星区坐标';
  }

  dispose(){
    this.clusterMap.dispose();this.events.abort();this.resize.disconnect();this.panel.close();this.toggle.hidden=true;
  }
}
