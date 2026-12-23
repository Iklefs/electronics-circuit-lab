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
  at(ns) {return this.values[indexAt(this.times,ns)];}
}

export class Trace {
  constructor(first,parts) {
    this.revision=first.revision;
    this.engine=first.engine;
    this.parts=new Map(Object.keys(first.parts).map(id=>[id,new Channel()]));
    this.nodes=new Map(Object.keys(first.nodes).map(id=>[id,new Channel()]));
    this.bits=new Map();
    for(const part of parts) if(part.bit!==undefined) {
      const channel=new Channel();
      channel.append(0,{bit:part.bit});
      this.bits.set(part.id,channel);
    }
    this.append(first);
  }
  append(frame) {
    const ns=Number(frame.atNs);
    for(const [id,channel] of this.parts) channel.append(ns,frame.parts[id]);
    for(const [id,channel] of this.nodes) channel.append(ns,frame.nodes[id]);
    this.end=ns;
  }
  read(ns) {
    const read=channels=>Object.fromEntries(Array.from(channels,([id,c])=>[id,c.at(ns)]));
    return {engine:this.engine,revision:this.revision,atNs:String(ns),parts:read(this.parts),nodes:read(this.nodes)};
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
