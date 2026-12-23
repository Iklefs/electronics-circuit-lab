// Each channel keeps its original decimal readings, including multiple changes
// between paints. Identical consecutive readings share one interval.
export function indexAt(times,ns) {
  let lo=0,hi=times.length;
  while(lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if(times[mid]<=ns) lo=mid+1;
    else hi=mid;
  }
  return lo-1;
}

class Channel {
  times=[];
  values=[];
  edges=0;
  append(ns,value) {
    const last=this.values.at(-1);
    if(last && Object.keys(value).every(key=>value[key]===last[key])) return;
    if(last && value.volts!==last.volts) this.edges++;
    this.times.push(ns);
    this.values.push(value);
  }
  trim(start) {
    const i=indexAt(this.times,start);
    if(i>0) {
      this.times.splice(0,i);
      this.values.splice(0,i);
    }
  }
  at(ns) {return this.values[indexAt(this.times,ns)];}
}

function bitChannels(parts) {
  const bits=new Map();
  for(const part of parts) if(part.bit!==undefined) {
    const channel=new Channel();
    channel.append(0,{bit:part.bit});
    bits.set(part.id,channel);
  }
  return bits;
}

export class Trace {
  constructor(first,parts) {
    this.start=0;
    this.revision=first.revision;
    this.repeats=first.repeats;
    this.engine=first.engine;
    this.parts=new Map(Object.keys(first.parts).map(id=>[id,new Channel()]));
    this.nodes=new Map(Object.keys(first.nodes).map(id=>[id,new Channel()]));
    this.bits=bitChannels(parts);
    this.append(first);
  }
  append(frame) {
    const ns=Number(frame.atNs);
    for(const [id,channel] of this.parts) channel.append(ns,frame.parts[id]);
    for(const [id,channel] of this.nodes) channel.append(ns,frame.nodes[id]);
    this.end=ns;
  }
  // Keep the last sample at or before the cutoff to reconstruct the left
  // endpoint even for a channel that hasn't changed in the retained window.
  retain(span) {
    const start=this.end-span;
    if(start<=this.start) return;
    this.start=start;
    for(const channels of [this.parts,this.nodes,this.bits]) {
      for(const c of channels.values()) c.trim(start);
    }
  }
  read(ns) {
    const read=channels=>Object.fromEntries(Array.from(channels,([id,c])=>[id,c.at(ns)]));
    return {...(this.repeats && {repeats:this.repeats}),engine:this.engine,revision:this.revision,atNs:String(ns),parts:read(this.parts),nodes:read(this.nodes)};
  }
  // Terminal and wire voltages require the same reference as ground.
  signal(item,nets) {
    const part=this.parts.get(item.id);
    const channel=part??this.nodes.get(nets.get(item.a??item.id+":0"));
    if(!channel) return;
    const ground=this.nodes.get(nets.get("reference"));
    return {
      times:channel.times,edges:channel.edges,
      volts:i=>{
        const sample=channel.values[i];
        if(!part && sample.ref!==ground?.at(channel.times[i])?.ref) return null;
        return sample.volts;
      },
    };
  }
}

// A stateless single-clock circuit usually alternates between two snapshots.
// Keep one reference per sample and resolve the requested signal on demand.
// Replacing a slot must not rewrite already recorded states.
export class FrameTrace {
  start=0;
  times=[];
  frames=[];
  edges=0;
  constructor(first,parts) {
    this.bits=bitChannels(parts);
    this.pulse=parts.find(p=>p.type==="pulse" || p.type==="clock").id;
    this.slots=[first];
    this.append({atNs:first.atNs,slot:0});
  }
  append({atNs,slot,frame}) {
    if(frame) this.slots[slot]=frame;
    const next=this.slots[slot],previous=this.frames.at(-1);
    if(previous && previous.parts[this.pulse].volts!==next.parts[this.pulse].volts) this.edges++;
    this.end=Number(atNs);
    if(next===previous) return;
    this.times.push(this.end);
    this.frames.push(next);
  }
  retain(span) {
    const start=this.end-span;
    if(start<=this.start) return;
    this.start=start;
    const i=indexAt(this.times,start);
    if(i>0) {
      this.times.splice(0,i);
      this.frames.splice(0,i);
    }
    for(const c of this.bits.values()) c.trim(start);
  }
  read(ns) {
    return {...this.frames[indexAt(this.times,ns)],atNs:String(ns)};
  }
  signal(item,nets) {
    const pin=nets.get(item.a??item.id+":0"),ground=nets.get("reference");
    if(!this.frames[0].parts[item.id] && !this.frames[0].nodes[pin]) return;
    return {times:this.times,edges:this.edges,volts:i=>{
      const {parts,nodes}=this.frames[i];
      if(parts[item.id]) return parts[item.id].volts;
      return nodes[pin]?.ref===nodes[ground]?.ref?nodes[pin]?.volts:null;
    }};
  }
}
