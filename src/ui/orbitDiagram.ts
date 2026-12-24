import type { BodyDefinition } from '../universe/bodies.ts';
import { orbitPosition } from '../universe/orbits.ts';
import type { Vec3 } from '../core/vec3.ts';

interface Marker { id:string; x:number; y:number; }

/** Inertial XY/XZ projection. Scale each orbit by a constant so that the
 * displayed semi-major axes follow sqrt(a), preserving phase and apsides.
 * Supports both Keplerian elements and ephemeris-driven bodies. */
export class OrbitDiagram {
  private readonly canvas=document.querySelector<HTMLCanvasElement>('#orbit-diagram')!;
  private readonly button=document.querySelector<HTMLButtonElement>('#orbit-switch')!;
  private readonly ctx=this.canvas.getContext('2d');
  private readonly bodyPositionAt?: (id: string, time: number) => Vec3;
  private bodies:readonly BodyDefinition[]=[];
  private families:BodyDefinition[]=[];
  private index=0;
  private markers:Marker[]=[];
  private orbits:{body:BodyDefinition;path:Path2D;scale:number;ephemeris:boolean}[]=[];

  constructor(select:(id:string)=>void, bodyPositionAt?: (id: string, time: number) => Vec3){
    this.bodyPositionAt=bodyPositionAt;
    this.button.onclick=()=>{
      this.button.blur();
      this.index=(this.index+1)%this.families.length;
      this.chart();
    };
    this.canvas.onclick=event=>{
      const rect=this.canvas.getBoundingClientRect();
      const x=(event.clientX-rect.left)/rect.width*336-168;
      const y=(event.clientY-rect.top)/rect.height*184-92;
      let distance=12,id='';
      for(const m of this.markers){
        const d=Math.hypot(m.x-x,m.y-y);
        if(d<distance){distance=d;id=m.id;}
      }
      if(id) select(id);
    };
  }

  dispose(){
    this.canvas.onclick=this.button.onclick=null;
  }

  load(bodies:readonly BodyDefinition[],focus:string){
    this.bodies=bodies;
    const parent=bodies.find(b=>b.id===focus)?.parentId;
    this.families=bodies.filter(b=>b.kind==='star'||bodies.some(m=>m.parentId===b.id));
    this.index=Math.max(0,this.families.findIndex(b=>b.id===parent));
    this.chart();
  }

  private chart(){
    const center=this.families[this.index]!;
    const star=center.kind==='star';
    const host=this.bodies[0]!;
    this.markers=[];
    this.button.disabled=this.families.length===1;
    const centerLabel=center.name.startsWith(host.name+' ')
      ? center.name.slice(host.name.length).trim()
      : center.name;
    this.button.textContent=(star?'行星轨道':centerLabel+' · 卫星轨道')+
      (this.button.disabled?'':'  ›');
    const children=this.bodies.filter(b=>b.kind!=='star' && (star?!b.parentId:b.parentId===center.id));
    const hasEphemeris=children.some(b=>!b.orbit);
    const radiusOf=(body:BodyDefinition):number=>{
      if(body.orbit) return body.orbit.semiMajorAxis;
      if(!this.bodyPositionAt) return 1;
      try {
        const cp=this.bodyPositionAt(center.id,0);
        const bp=this.bodyPositionAt(body.id,0);
        return Math.max(1,Math.hypot(bp[0]-cp[0],bp[2]-cp[2]));
      } catch {
        return 1;
      }
    };
    const radii=children.map(radiusOf);
    const outer=radii.length>0 ? Math.max(...radii) : 1;
    this.orbits=children.map((body,idx)=>{
      const a=radii[idx]!;
      const scale=74/Math.sqrt(outer*Math.max(1,a));
      const path=new Path2D();
      if(body.orbit){
        const orbit=body.orbit;
        for(let i=0;i<96;i++){
          const [x,y]=orbitPosition(orbit,orbit.period*i/96);
          if(i===0) path.moveTo(scale*x,-scale*y); else path.lineTo(scale*x,-scale*y);
        }
        path.closePath();
        return {body,scale,path,ephemeris:false};
      }
      // 星历天体使用示意参考圆环，实时位置由 bodyPositionAt 提供
      if(hasEphemeris && this.bodyPositionAt){
        const r=Math.max(6,scale*a);
        path.arc(0,0,r,0,Math.PI*2);
      }
      return {body,scale,path,ephemeris:true};
    });
  }

  draw(t:number,active:string|undefined,goal:string){
    const c=this.ctx;
    if(!c || this.canvas.clientWidth===0) return;
    c.setTransform(2,0,0,2,336,184);
    c.clearRect(-168,-92,336,184);
    c.lineWidth=0.8;
    c.setLineDash([2,5]);
    c.strokeStyle='#34506a';
    c.beginPath();c.moveTo(-135,0);c.lineTo(135,0);c.moveTo(0,-82);c.lineTo(0,82);c.stroke();
    c.setLineDash([]);
    for(const {body,path} of this.orbits){
      c.strokeStyle=body.id===goal?'#d4b980':'#416485';
      c.stroke(path);
    }
    this.markers=[];
    const host=this.bodies[0]!;
    const center=this.families[this.index]!;
    const marker=(body:BodyDefinition,x:number,y:number)=>{
      const star=body.kind==='star';
      const r=star?6:body.kind==='gasgiant'?5:3.5;
      const tint=star?'#ffe1ae':body.kind==='gasgiant'?'#eab889':
        body.surfaceStyle==='ice'?'#aaedff':body.surfaceStyle==='martian'?'#e78d60':
        body.surfaceStyle==='volcanic'?'#e66c3e':
        body.surfaceStyle?'#c7c0c4':'#69bcff';
      c.fillStyle=c.shadowColor=tint;
      c.shadowBlur=star?16:7;
      c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
      c.shadowBlur=0;
      if(active===body.id||body.id===goal){
        c.strokeStyle=body.id===goal?'#ffda91':'#84efea';
        c.lineWidth=1.2;
        c.beginPath();c.arc(x,y,r+3,0,Math.PI*2);c.stroke();
      }
      const label=star?'':body.name.startsWith(host.name+' ')
        ? body.name.slice(host.name.length+1)
        : body.name;
      c.font='11px system-ui';c.textAlign=x<0?'right':'left';
      c.fillText(label,x+(x<0?-11:11),y+4);
      this.markers.push({x,y,id:body.id});
    };
    marker(center,0,0);
    let centerPos: Vec3 | null = null;
    if(this.bodyPositionAt && this.orbits.some(o=>o.ephemeris)){
      try { centerPos=this.bodyPositionAt(center.id,t); } catch { centerPos=null; }
    }
    for(const {body,scale,ephemeris} of this.orbits){
      if(!ephemeris && body.orbit){
        const [x,y]=orbitPosition(body.orbit,t);
        marker(body,x*scale,-y*scale);
      } else if(this.bodyPositionAt && centerPos){
        try {
          const p=this.bodyPositionAt(body.id,t);
          marker(body,(p[0]-centerPos[0])*scale,-(p[2]-centerPos[2])*scale);
        } catch {
          // 星历越界时跳过该点
        }
      }
    }
  }
}
