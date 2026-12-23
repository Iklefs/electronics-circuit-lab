import {catalog,netlist,restore,pins} from "./circuit.js";
import {resistance} from "./catalog.js";
import {quantity} from "../simulation/model.js";
import {potential} from "./draw.js";

export function download(name,text,mime="text/plain") {
  const link=document.createElement("a");
  link.download=name;
  link.href=URL.createObjectURL(new Blob([text],{type:mime+";charset=utf-8"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

function csv(rows) {
  return "\uFEFF"+rows.map(row=>row.map(v=>{
    let s=String(v??"");
    if(/^\s*[=+@-]/.test(s) && !Number.isFinite(Number(s))) s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }).join(",")).join("\r\n")+"\r\n";
}
export function materials(doc) {
  const {nets}=netlist(doc,"bom");
  const rows=doc.parts.map(p=>{
    const d=catalog[p.type];
    const value=p.setting!==undefined?resistance(p)+" Ω":p.value!==undefined?p.value+" "+d.unit:
      p.type==="repeat"?p.model+" × "+p.count:p.bit!==undefined?String(+p.bit):"";
    const rating={register:"초기 "+p.seed,dff:"초기 "+p.seed,rom:p.words?.join(" "),led:"20 mA · 0 양극 / 1 음극",button:"순간 접점 · 평상시 열림",dc:"0 양극 / 1 음극",
      capacitor:"0 양극 기준 · 초기 "+p.initial+" V",pulse:"상단 "+p.high+" V / 하단 "+p.low+" V",
      meter:"0 신호 / 접지 기준",buzzer:"0 신호 / 접지 기준"}[p.type];
    return [p.id,d.name,1,value,rating??"",...pins(p).map((pin,i)=>(d.leads?d.leads[i]+" ":"")+(nets.get(pin.key)===nets.get("reference")?"GND":nets.get(pin.key)))];
  });
  const width=rows.reduce((max,row)=>Math.max(max,row.length-5),0);
  return csv([["번호","부품","수량","설정값","모델 및 단자",...Array.from({length:width},(_,i)=>i+"번 네트")],...rows]);
}

// Only passive DC networks have a one-to-one conversion. Never emit user text
// as a SPICE directive. Model prefixes are expanded first (SPICE M means milli).
export function spice(doc) {
  const unsupported=doc.parts.filter(p=>!["dc","resistor","ground","junction","meter"].includes(p.type));
  if(unsupported.length) return {error:"지원하지 않는 부품 · "+unsupported.map(p=>p.id+" "+catalog[p.type].name).join(", ")};
  if(!doc.parts.some(p=>p.type==="dc")) return {error:"직류 전원을 추가하세요."};
  const {nets,model}=netlist(doc,"spice");
  const labels=new Map([[model.ground,"0"]]);
  const node=n=>{
    if(!labels.has(n)) labels.set(n,"n"+labels.size);
    return labels.get(n);
  };
  const lines=["Circuit Lab DC operating point"];
  for(const {id,type,p,n,value} of model.parts) {
    const amount=quantity(value,type==="dc"?"V":"Ω");
    if(!Number.isFinite(+amount) || (!amount.isZero() && +amount===0) || (type==="resistor" && amount.lte(0)))
      return {error:id+" · 외부 도구에서 보존할 수 없는 값입니다."};
    lines.push([id,node(p),node(n),amount.toString()].join(" "));
  }
  const probes=[];
  for(const p of doc.parts) if(p.type==="meter") {
    const ref=nets.get(p.id+":0");
    if(!labels.has(ref)) return {error:p.id+" · 측정 단자의 연결을 확인하세요."};
    lines.push("* "+p.id+" = "+node(ref));
    probes.push(p.id+" → "+node(ref));
  }
  return {text:[...lines,".op",".end",""].join("\n"),probes};
}

export function measure(doc,frame,nets) {
  return doc.parts.map(({id,type})=>{
    const m=frame.parts[id];
    const volts=m?m.volts:potential(frame,nets,id+":0");
    return {id,type,volts:volts??null,amps:m?.amps??null,watts:m?.watts??null,
      ...(m?.outputs && {bits:m.value,address:m.address??null})};
  });
}
export const table=rows=>csv([["번호","부품","전압 (V)","전류 (A)","전력 (W)","출력 비트","주소"],
  ...rows.map(r=>[r.id,catalog[r.type].name,r.volts,r.amps,r.watts,r.bits,r.address])]);

export function waveform(trace,item,nets,cursor) {
  const signal=trace?.signal(item,nets);
  if(!signal) return [];
  const rows=[];
  for(let i=0;i<signal.times.length && signal.times[i]<=cursor;i++)
    rows.push([Math.max(trace.start,signal.times[i]),signal.volts(i)??null]);
  if(rows.length && rows.at(-1)[0]<cursor) rows.push([cursor,rows.at(-1)[1]]);
  return rows;
}
export const waveCSV=(id,rows)=>csv([["시각 (ns)",id+" 전압 (V)"],...rows]);

// Rebuild the initial switches from the trace, not from the editor's latest
// values. The trace records one ordered input per nanosecond.
export function capture({doc,frame,nets,trace,cursor=0,held=new Set(),item},note="") {
  if(!frame || trace?.start>0) throw Error("초기 상태가 필요합니다.");
  const circuit=restore(doc),events=[],down=[];
  for(const part of circuit.parts) {
    const channel=trace?.bits.get(part.id);
    const initial=channel?.at(0)?.bit;
    if(part.type==="button" && (initial??held.has(part.id))) down.push(part.id);
    if(!channel) continue;
    if(part.type!=="button") part.bit=initial;
    for(let i=1;i<channel.times.length && channel.times[i]<=cursor;i++) {
      const bit=channel.values[i].bit;
      events.push({id:part.id,atNs:String(channel.times[i]),order:0,
        value:part.type==="input"?(bit?"5 V":"0 V"):bit});
    }
  }
  events.sort((a,b)=>Number(a.atNs)-Number(b.atNs));
  return {circuit,engine:frame.engine,model:1,stepNs:"250000",atNs:String(cursor),down,events,note,
    measurements:measure(doc,frame,nets),signal:item?.label??item?.id??null,
    wave:item?waveform(trace,item,nets,cursor):[]};
}

export function readRecord(record) {
  const {circuit,engine,model,stepNs,atNs,down,events,note,measurements}=record;
  const doc=restore(circuit);
  const time=t=>typeof t==="string" && /^\d+$/.test(t) && Number.isSafeInteger(Number(t));
  const parts=new Map(doc.parts.map(p=>[p.id,p.type]));
  if(!time(atNs) || !time(stepNs) || +stepNs===0 || typeof engine!=="string" || !Number.isInteger(model) ||
      typeof note!=="string" || !Array.isArray(measurements) || !Array.isArray(down) ||
      down.some(id=>parts.get(id)!=="button") || !Array.isArray(events) ||
      events.some((e,i)=>!time(e.atNs) || +e.atNs>(+atNs) || +e.atNs<=(i?+events[i-1].atNs:0) || e.order!==0 ||
        !(parts.get(e.id)==="input"?["0 V","5 V"].includes(e.value):
          ["switch","button"].includes(parts.get(e.id)) && typeof e.value==="boolean"))) throw Error("Invalid experiment");
  return {...record,circuit:doc};
}
export function replayModel(record) {
  const {model,nets}=netlist(record.circuit,"replay",new Set(record.down));
  model.stepNs=record.stepNs;
  return {model,nets};
}
