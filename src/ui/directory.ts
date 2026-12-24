import type { BodyDefinition } from '../universe/bodies.ts';
import { bodyLabel } from '../universe/companions.ts';
import type { StellarNeighborhood } from '../universe/sector.ts';
import type { Vec3 } from '../core/vec3.ts';
import { OrbitDiagram } from './orbitDiagram.ts';
import { rangeLabel } from './hud.ts';

const km=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});

/** The directory changes guidance only. Quick camera presets are separate. */
export class SystemDirectory {
  private readonly toggle=document.querySelector<HTMLButtonElement>('#catalog-toggle')!;
  private readonly panel=document.getElementById('catalog')!;
  private readonly switcher=document.querySelector<HTMLButtonElement>('#catalog-switch')!;
  private readonly title=document.getElementById('catalog-title')!;
  private readonly list=document.getElementById('catalog-list')!;
  private readonly region:StellarNeighborhood;
  private readonly select:(id:string)=>void;
  private readonly distance:(id:string)=>number;
  private readonly getBodyBadges?: (bodyId: string) => { visited?: boolean; bookmarked?: boolean };
  private readonly diagram:OrbitDiagram;
  private active='';
  private time=0;
  private destination=false;
  private loaded:readonly BodyDefinition[]=[];
  private rows:{body:BodyDefinition;button:HTMLButtonElement;distance:HTMLElement;status:HTMLElement;badges:HTMLElement}[]=[];

  private readonly onOpen?: () => void;

  constructor(
    region:StellarNeighborhood,
    select:(id:string)=>void,
    distance:(id:string)=>number,
    getBodyBadges?: (bodyId: string) => { visited?: boolean; bookmarked?: boolean },
    bodyPositionAt?: (id: string, time: number) => Vec3,
    onOpen?: () => void,
  ) {
    this.region=region;
    this.diagram=new OrbitDiagram(id=>this.choose(id), bodyPositionAt);
    this.select=select;
    this.distance=distance;
    this.getBodyBadges=getBodyBadges;
    this.onOpen=onOpen;
    this.toggle.hidden=false;
    this.toggle.onclick=()=>{this.toggle.blur();this.key('KeyM');};
    this.switcher.onclick=()=>{this.switcher.blur();this.key('Digit0');};
  }

  dispose(){
    this.close();
    this.diagram.dispose();
    this.toggle.hidden=true;
    this.toggle.onclick=this.switcher.onclick=null;
    this.list.replaceChildren();
  }

  private close(){
    this.panel.hidden=true;
    this.toggle.setAttribute('aria-expanded','false');
  }

  private choose(id:string){
    this.select(id);
    this.close();
  }

  key(code:string){
    if(code==='KeyM'){
      if(!this.panel.hidden) this.close();
      else {
        this.destination=false;
        this.loaded=[];
        this.panel.hidden=false;
        this.toggle.setAttribute('aria-expanded','true');
        this.onOpen?.();
        this.update();
      }
      return true;
    }
    if(this.panel.hidden) return false;
    if(code==='Escape'){this.close();return true;}
    if(!/^Digit[0-9]$/.test(code)) return false;
    const n=Number(code.at(-1));
    if(n===0){
      this.destination=!this.destination;
      this.update();
    } else {
      const row=this.rows[n-1];
      if(row) this.choose(row.body.id);
    }
    return true;
  }

  private populate(bodies:readonly BodyDefinition[]){
    this.loaded=bodies;
    const host=bodies[0]!;
    this.title.textContent=host.name;
    const ordered=bodies.filter(b=>!b.parentId).flatMap(p=>[p,...bodies.filter(m=>m.parentId===p.id)]);
    this.rows=ordered.map((body,i)=>{
      const button=document.createElement('button');
      button.type='button';
      button.dataset.id=body.id;
      button.classList.toggle('moon',!!body.parentId);
      button.onclick=()=>this.choose(body.id);
      const number=document.createElement('kbd');
      number.textContent=String(i+1);
      const icon=document.createElement('i');
      icon.className=body.kind==='planet' ? body.surfaceStyle??'temperate' : body.kind;
      const label=document.createElement('span');
      const code=body.name.startsWith(host.name+' ')?body.name.slice(host.name.length).trim():'';
      const displayName=body.kind==='star'
        ? body.name+' · '+bodyLabel(body)
        : code
          ? code+' · '+bodyLabel(body)
          : body.name+' · '+bodyLabel(body);
      label.textContent=displayName;
      const badges=document.createElement('span');
      label.append(badges);
      const detail=document.createElement('small');
      detail.textContent='半径 '+km.format(body.radius/1000)+' km · '+(body.landable?'可着陆':'不可着陆');
      label.append(detail);
      const status=document.createElement('span');
      const distance=document.createElement('small');
      const nav=document.createElement('span');
      nav.append(status,distance);
      button.append(number,icon,label,nav);
      return {body,button,distance,status,badges};
    });
    this.list.replaceChildren(...this.rows.map(row=>row.button));
  }

  update(active=this.active,time=this.time){
    this.active=active;
    this.time=time;
    if(this.panel.hidden) return;
    const {local,targets,destination}=this.region;
    if(local[0]!.id===targets[0]!.id) this.destination=false;
    this.switcher.hidden=local[0]!.id===targets[0]!.id;
    this.switcher.textContent=this.destination?'0  返回本地':'0  查看目标系';
    const bodies=this.destination?targets:local;
    if(this.loaded!==bodies) {
      this.populate(bodies);
      this.diagram.load(bodies,bodies.some(b=>b.id===active && b.parentId) ? active : destination.id);
    }
    this.diagram.draw(time,active,destination.id);
    for(const row of this.rows){
      const selected=row.body.id===destination.id;
      const here=row.body.id===active;
      if(row.button.getAttribute('aria-pressed')!==String(selected))
        row.button.setAttribute('aria-pressed',String(selected));
      const status=here ? selected?'所在 · 目标':'所在' : selected?'目标':'';
      if(row.status.textContent!==status) row.status.textContent=status;
      const text=rangeLabel(this.distance(row.body.id));
      if(row.distance.textContent!==text) row.distance.textContent=text;
      if(this.getBodyBadges) {
        const info=this.getBodyBadges(row.body.id);
        const key=`${info.visited?1:0}${info.bookmarked?1:0}`;
        if(row.badges.dataset.state!==key) {
          row.badges.dataset.state=key;
          row.badges.replaceChildren();
          if(info.visited) {
            const v=document.createElement('span');
            v.className='catalog-badge visited';
            v.textContent='已访';
            row.badges.append(v);
          }
          if(info.bookmarked) {
            const b=document.createElement('span');
            b.className='catalog-badge';
            b.textContent='★';
            b.title='已存手账';
            row.badges.append(b);
          }
        }
      }
    }
  }
}
