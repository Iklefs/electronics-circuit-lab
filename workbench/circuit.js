import {bankSettings,bankChips} from "./bank.js";
import { quantity } from "../simulation/model.js";

const two = [[-64, 0], [64, 0]];
const logic = [[-64, -16], [-64, 16], [64, 0]];
const single = [[0, 0]];

export const catalog = {
  dc:       { name:"직류 전원", ref:"V", pins:two, value:"5", unit:"V", field:"전압", rotation:1 },
  resistor: { name:"저항", ref:"R", pins:two, value:"330", unit:"Ω", field:"저항값" },
  switch:   { name:"스위치", ref:"SW", pins:two, bit:false },
  led:      { name:"LED", ref:"D", pins:two, value:"2", unit:"V", field:"순방향 전압", rotation:1 },
  ground:   { name:"접지", ref:"GND", pins:single },
  junction: { name:"접점", ref:"J", pins:single },
  capacitor:{ name:"커패시터", ref:"C", pins:two, value:"100 µ", unit:"F", field:"정전 용량", rotation:1, voltages:{initial:"0"} },
  pulse:    { name:"펄스 전원", ref:"P", pins:two, value:"10", unit:"Hz", field:"주파수", rotation:1, voltages:{high:"5",low:"0"} },
  input:    { name:"논리 입력", ref:"IN", pins:[[48,0]], bit:false },
  probe:    { name:"출력 표시", ref:"OUT", pins:[[-48,0]] },
  not:      { name:"NOT", ref:"U", pins:two },
  and:      { name:"AND", ref:"U", pins:logic },
  or:       { name:"OR", ref:"U", pins:logic },
  repeat:   { name:"반복 모듈", ref:"B", pins:[[-64,0]] },
  xor:      { name:"XOR", ref:"U", pins:logic },
};

export const grid = n => Math.round(n / 16) * 16;
export function make(type,id,x,y,settings={}) {
  const {rotation=0,value,bit} = catalog[type];
  return {type,id,x:grid(x),y:grid(y),rotation,
    ...(type==="repeat" && {count:"2",model:"not",overrides:[]}),
    ...(value !== undefined && {value}), ...(bit !== undefined && {bit}), ...catalog[type].voltages, ...settings};
}

export function pins(p) {
  return catalog[p.type].pins.map(([x,y],i) => {
    for (let r=0;r<p.rotation;r++) [x,y]=[-y,x];
    const vertical=p.type==="ground" || p.rotation%2===1;
    return { key:p.id+":"+i, x:x+p.x, y:y+p.y, vertical, dir:Math.sign(vertical?y:x) };
  });
}
export function route(a,b) {
  // Route in the coordinate system of the first lead. Avoid doubling back
  // through a component when its terminal faces away from the other end.
  const [u,v]=a.vertical?["y","x"]:["x","y"];
  const point=(x,y)=>({[u]:x,[v]:y});
  const dx=b[u]-a[u], dy=b[v]-a[v];
  const forward=!a.dir || dx*a.dir>=0;
  if (a.vertical!==b.vertical) {
    if (forward && (!b.dir || dy*b.dir<=0)) return [a,point(b[u],a[v]),b];
    const x=a[u]+(a.dir||Math.sign(dx))*32, y=b[v]+(b.dir||-Math.sign(dy))*32;
    return [a,point(x,a[v]),point(x,y),point(b[u],y),b];
  }
  if (forward && (!b.dir || dx*b.dir<=0)) {
    if (!dx || !dy) return [a,b];
    const mid=grid((a[u]+b[u])/2);
    return [a,point(mid,a[v]),point(mid,b[v]),b];
  }
  if (a.dir===b.dir && dy) {
    const edge=(a.dir>0?Math.max(a[u],b[u]):Math.min(a[u],b[u]))+a.dir*32;
    return [a,point(edge,a[v]),point(edge,b[v]),b];
  }
  const x=a[u]+(a.dir||0)*32, end=b[u]+(b.dir||0)*32;
  const y=Math.abs(dy)>160?grid((a[v]+b[v])/2):Math.max(a[v],b[v])+96;
  return [a,point(x,a[v]),point(x,y),point(end,y),point(end,b[v]),b];
}

function circuit(name,parts,links) {
  return {format:"circuit-lab/1",name,parts,wires:links.map(([a,b],i)=>({id:"W"+(i+1),a,b}))};
}
export const examples = {
  led: () => circuit("LED 스위치 회로", [
    make("dc","V1",-208,0), make("resistor","R1",0,-144),
    make("led","D1",208,0), make("switch","SW1",0,144,{bit:true}), make("ground","GND1",-208,144),
  ],[["V1:0","R1:0"],["R1:1","D1:0"],["D1:1","SW1:1"],["SW1:0","GND1:0"],["GND1:0","V1:1"]]),
  logic: () => circuit("논리 게이트 실험", [
    make("input","IN1",-208,-80,{bit:true}),make("input","IN2",-208,80),
    make("and","U1",0,0),make("probe","OUT1",208,0),
  ],[["IN1:0","U1:0"],["IN2:0","U1:1"],["U1:2","OUT1:0"]]),
  rc: () => circuit("RC 충전", [
    make("dc","V1",-176,0), make("resistor","R1",0,-112,{value:"1 k"}),
    make("capacitor","C1",176,0), make("ground","GND1",-176,112),
  ],[["V1:0","R1:0"],["R1:1","C1:0"],["C1:1","GND1:0"],["GND1:0","V1:1"]]),
  pulse: () => circuit("펄스 전원 실험", [
    make("pulse","P1",-160,0),make("resistor","R1",80,0,{value:"1 k",rotation:1}),
    make("ground","GND1",-160,112),make("probe","OUT1",224,-112),
  ],[["P1:0","R1:0"],["R1:1","GND1:0"],["GND1:0","P1:1"],["R1:0","OUT1:0"]]),
  repeat: () => circuit("반복 모듈 실험", [
    make("input","IN1",-160,0),
    make("repeat","B1",112,0,{count:"1000000000000000000000000",
      overrides:[{index:"999999999999999999999999",model:"buf"}]}),
  ],[["IN1:0","B1:0"]]),
  blank: () => circuit("새 회로",[],[]),
};

export function checkedValue(raw,unit) {
  const text=raw.trim();
  // The editor displays the unit separately. Saved values keep the prefix.
  const value=text.endsWith(unit) ? text.slice(0,-unit.length).trim() : text;
  quantity(value+unit,unit);
  return value;
}

export function restore(data) {
  if (data?.format!=="circuit-lab/1" || typeof data.name!=="string" || !data.name.trim() ||
      !Array.isArray(data.parts) || !Array.isArray(data.wires)) throw Error("format");
  const ids=new Set(), terminals=new Set(), links=new Set();
  const validId=(id,ref)=>typeof id==="string" && id.startsWith(ref) && /^[1-9]\d*$/.test(id.slice(ref.length)) && !ids.has(id);
  const parts=data.parts.map(p=>{
    if (typeof p?.type!=="string" || !Object.hasOwn(catalog,p.type) || !validId(p.id,catalog[p.type].ref) ||
        ![p.x,p.y].every(Number.isSafeInteger) || ![0,1,2,3].includes(p.rotation)) throw Error("component");
    ids.add(p.id);
    const part=make(p.type,p.id,p.x,p.y,{rotation:p.rotation});
    const def=catalog[p.type];
    if(p.type==="repeat") Object.assign(part,bankSettings(p));
    if (def.unit) part.value=checkedValue(p.value,def.unit);
    for(const key of Object.keys(def.voltages??{})) {
      if(Object.hasOwn(p,key)) part[key]=checkedValue(p[key],"V");
    }
    if (def.bit!==undefined) {
      if (typeof p.bit!=="boolean") throw Error("switch");
      part.bit=p.bit;
    }
    pins(part).forEach(t=>terminals.add(t.key));
    return part;
  });
  const wires=data.wires.map(({a,b,id})=>{
    const pair=[a,b].sort().join("/");
    if (!validId(id,"W") || !terminals.has(a) || !terminals.has(b) ||
        a===b || links.has(pair)) throw Error("wire");
    links.add(pair);
    ids.add(id);
    return {a,b,id};
  });
  return {format:data.format,name:data.name,parts,wires};
}

// Only explicit terminal-to-terminal connections conduct. Layout is independent.
export function netlist(doc, revision) {
  const parent=new Map();
  function root(key) {
    while (parent.has(key)) {
      const next=parent.get(key);
      if (parent.has(next)) parent.set(key,parent.get(next));
      key=next;
    }
    return key;
  }
  function join(a,b) {
    a=root(a); b=root(b);
    if(a!==b) parent.set(b,a);
  }
  for (const w of doc.wires) join(w.a,w.b);
  const grounds=doc.parts.filter(p=>p.type==="ground");
  for (const g of grounds) join("g",g.id+":0");
  const battery=doc.parts.find(p=>p.type==="dc")??doc.parts.find(p=>p.type==="pulse");
  if (!grounds.length && battery) join("g",battery.id+":1");
  const nets = new Map(doc.parts.flatMap(pins).map(t=>[t.key,root(t.key)]));
  nets.set("reference",root("g"));
  const parts=[];
  let powered=false,repeats=false;
  for (const part of doc.parts) {
    const {id,type,bit,value}=part;
    const nodes=catalog[type].pins.map((_,i)=>nets.get(id+":"+i));
    const [p,n]=nodes;
    switch (type) {
      case "dc": case "resistor": parts.push({id,type,p,n,value:value+catalog[type].unit}); break;
      case "capacitor": parts.push({id,type,p,n,value:value+"F",initial:part.initial+"V"}); break;
      case "pulse": parts.push({id,type,p,n,frequency:value+"Hz",high:part.high+"V",low:part.low+"V"}); break;
      case "led": parts.push({id,type,p,n,forward:value+"V",resistance:"10 Ω",rating:"20 mA"}); break;
      case "switch": parts.push({id,type,p,n,closed:bit}); break;
      case "input": parts.push({id,type:"dc",p,n:root("g"),value:bit?"5 V":"0 V"}); break;
      case "ground": case "junction": case "probe": break;
      case "repeat":
        powered=repeats=true;
        parts.push({id,type,model:part.model,count:part.count,overrides:part.overrides,
          pins:{a:p,z:null,v:"rail",g:root("g")}});
        break;
      default:
        powered=true;
        parts.push({id,type,inputs:nodes.slice(0,-1),out:nodes.at(-1),vcc:"rail",gnd:root("g")});
    }
  }
  if (powered) parts.push({id:"supply",type:"dc",p:"rail",n:root("g"),value:"5 V"});
  return {nets, model:{schema:1,revision,parts,ground:root("g"),...(repeats&&{chips:bankChips})}};
}
