import type { BodyDefinition } from '../universe/bodies.ts';
import { orbitPosition } from '../universe/orbits.ts';

interface Marker { id:string; x:number; y:number; }

/** Inertial XY projection. Scale each ellipse by a constant so that the
 * displayed semi-major axes follow sqrt(a), preserving phase and apsides.
 * Always use parent-relative elements, even when the system is light years away. */
export class OrbitDiagram {
  private readonly canvas=document.querySelector<HTMLCanvasElement>('#orbit-diagram')!;
  private readonly button=document.querySelector<HTMLButtonElement>('#orbit-switch')!;
  private readonly ctx=this.canvas.getContext('2d');
  private bodies:readonly BodyDefinition[]=[];
  private families:BodyDefinition[]=[];
  private index=0;
  private markers:Marker[]=[];
  private orbits:{body:BodyDefinition;path:Path2D;scale:number}[]=[];

  constructor(select:(id:string)=>void){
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
    this.markers=[];
    this.button.disabled=this.families.length===1;
    this.button.textContent=(star?'行星轨道':center.name.slice(-1)+' · 卫星轨道')+
      (this.button.disabled?'':'  ›');
    const children=this.bodies.filter(b=>b.orbit && (star?!b.parentId:b.parentId===center.id));
    const outer=Math.max(...children.map(b=>b.orbit!.semiMajorAxis));
    this.orbits=children.map(body=>{
      const orbit=body.orbit!;
      const scale=74/Math.sqrt(outer*orbit.semiMajorAxis);
      const path=new Path2D();
      for(let i=0;i<96;i++){
        const [x,y]=orbitPosition(orbit,orbit.period*i/96);
        if(i===0) path.moveTo(scale*x,-scale*y); else path.lineTo(scale*x,-scale*y);
      }
      path.closePath();
      return {body,scale,path};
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
    const marker=(body:BodyDefinition,x:number,y:number)=>{
      const star=body.kind==='star';
      const r=star?6:body.kind==='gasgiant'?5:3.5;
      const tint=star?'#ffe1ae':body.kind==='gasgiant'?'#eab889':
        body.surfaceStyle==='ice'?'#aaedff':body.surfaceStyle==='martian'?'#e78d60':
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
      const label=star?'':body.name.slice(this.bodies[0]!.name.length+1);
      c.font='11px system-ui';c.textAlign=x<0?'right':'left';
      c.fillText(label,x+(x<0?-11:11),y+4);
      this.markers.push({x,y,id:body.id});
    };
    marker(this.families[this.index]!,0,0);
    for(const {body,scale} of this.orbits){
      const [x,y]=orbitPosition(body.orbit!,t);
      marker(body,x*scale,-y*scale);
    }
  }
}
