import {Trace,FrameTrace} from "./trace.js";

// Times are integer nanoseconds. The wall clock sets the requested horizon,
// never the solver step size. One outstanding request keeps inputs ordered.
export class Timeline {
  constructor(advance,show) {
    this.advance=advance;
    this.show=show;
    this.speed=1;
    this.span=Infinity;
    this.reset();
  }
  halt() {
    cancelAnimationFrame(this.animation);
    this.playing=this.pending=this.interrupt=false;
  }
  reset() {
    this.halt();
    this.stopped=false;
    this.trace=null;
    this.replay=false;
    this.cursor=0;
    this.inputs=[];
    this.rate=null;
  }
  stop() {
    this.halt();
    this.stopped=true;
    this.inputs=[];
    this.show();
  }
  retain(span) {
    this.span=span;
    this.trace?.retain(span);
    this.cursor=Math.max(this.cursor,this.trace?.start??0);
    this.show();
  }
  ready(frame,parts,compact) {
    this.trace=compact?new FrameTrace(frame,parts):new Trace(frame,parts);
  }
  get reviewing() {return this.trace && this.cursor<this.trace.end && !this.pending;}
  get mode() {
    if(this.stopped) return "중지됨";
    if(!this.trace) return "계산 중";
    if(this.playing) return this.replay?"기록 재생":"실행 중";
    return this.pending?"계산 중":this.reviewing?"기록 탐색":"일시정지";
  }
  request(ns) {
    const events=this.inputs.map(({id,bit,type},order)=>{
      const at=this.trace.end+order+1;
      this.trace.bits.get(id).append(at,{bit});
      return {id,order,atNs:String(at),value:type==="input"?(bit?"5 V":"0 V"):bit};
    });
    this.inputs=[];
    this.lastInput=this.trace.end+events.length;
    this.pending=true;
    this.advance(Math.max(ns,this.lastInput),events);
  }
  input(part) {
    this.inputs.push({id:part.id,type:part.type,bit:part.bit});
    if(!this.pending) this.request(this.trace.end+1);
  }
  receive(frames) {
    for(const frame of frames) this.trace.append(frame);
    this.trace.retain(this.span);
    this.cursor=this.trace.end;
    // Do not interrupt before all submitted input edges have been applied.
    return this.interrupt && this.cursor>=this.lastInput;
  }
  complete(ns) {
    this.pending=this.interrupt=false;
    this.cursor=this.trace.end=ns;
    this.trace.retain(this.span);
    if(this.inputs.length) this.request(ns+this.inputs.length);
    if(!this.playing) this.show();
  }
  step(delta) {
    if(this.stopped || this.playing || this.pending || !this.trace) return;
    if(this.reviewing) this.seek(Math.min(this.trace.end,this.cursor+delta));
    else {
      this.request(this.cursor+delta);
      this.show();
    }
  }
  seek(ns) {
    if(this.pending || !this.trace) return;
    this.playing=false;
    cancelAnimationFrame(this.animation);
    this.cursor=Math.max(this.trace.start,Math.min(ns,this.trace.end));
    this.show();
  }
  pause() {
    this.playing=false;
    this.interrupt=this.pending;
    cancelAnimationFrame(this.animation);
    this.show();
  }
  play(fromStart=false) {
    if(this.stopped || !this.trace || this.pending || this.playing) return;
    if(fromStart) this.cursor=this.trace.start;
    this.replay=this.reviewing;
    this.playing=true;
    this.anchor();
    this.show();
    this.animation=requestAnimationFrame(this.tick);
  }
  anchor() {
    this.wall=this.measuredAt=performance.now();
    this.base=this.measuredNs=this.cursor;
    this.rate=null;
  }
  setSpeed(speed) {
    this.speed=speed;
    if(this.playing) this.anchor();
  }
  tick=()=>{
    const now=performance.now();
    const elapsed=Math.max(0,now-this.wall);
    const next=this.base+Math.floor(elapsed*this.speed*1e6);
    if(this.replay) {
      this.cursor=Math.min(next,this.trace.end);
      if(this.cursor===this.trace.end) this.playing=false;
    } else if(!this.pending && next>this.cursor) {
      this.request(Math.min(next,this.cursor+50000000));
    }
    if(now-this.measuredAt>=500) {
      this.rate=(this.cursor-this.measuredNs)/1e6/(now-this.measuredAt);
      this.measuredAt=now;
      this.measuredNs=this.cursor;
    }
    this.show();
    if(this.playing) this.animation=requestAnimationFrame(this.tick);
  };
}
