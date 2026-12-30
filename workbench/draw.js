import {owner} from "./modules.js";
import { catalog, chipHeight, portPositions } from "./circuit.js";
import { symbol } from "./art.js";
import { D } from "../simulation/model.js";

export const esc = s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export const pathOf = points => points.map((p,i)=>(i?"L":"M")+p.x+" "+p.y).join("");
export function format(value, unit) {
  if (value==null) return "—";
  const v=new D(value);
  const scale=v.isZero()?0:Math.floor(v.e/3)*3;
  const prefix=({"-9":"n","-6":"µ","-3":"m",0:"",3:"k",6:"M"})[scale];
  if (prefix===undefined) return v.toExponential(2)+" "+unit;
  return v.div("1e"+scale).toFixed(2)+" "+prefix+unit;
}
export function levelOf(v) {
  if(v==null) return "X";
  if(v==="0" || v==="5") return v==="0"?"0":"1";
  const volts=new D(v);
  return volts.lte("1.5")?"0":volts.gte("3.5")?"1":"X";
}
export function potential(frame,nets,key) {
  const n=frame?.nodes[nets.get(key)];
  return n?.ref===frame?.nodes[nets.get("reference")]?.ref ? n?.volts : null;
}
// One character per visible wire, in the same order as the cached SVG.
export function wireSignals(wires,frame,nets) {
  if(!frame) return "";
  return wires.map(({wire})=>levelOf(potential(frame,nets,wire.a))).join("");
}

function overviewWires(paths,signals) {
  if(!signals) return `<path class="overview-wire" d="${paths.join("")}"/>`;
  const groups={"0":[],"1":[],X:[]};
  paths.forEach((path,i)=>groups[signals[i]].push(path));
  return Object.entries(groups).map(([level,lines])=>lines.length?
    `<path class="overview-wire" data-signal="${level}" d="${lines.join("")}"/>`:"").join("");
}

const text = (x,y,s,cls="",a="middle")=>`<text x="${x}" y="${y}" class="${cls}" text-anchor="${a}">${esc(s)}</text>`;
const mono = (p,def)=>p.value!==undefined ? p.value+(/[a-zA-Zµμ]$/.test(p.value)?"":" ")+def.unit : "";
export function brightness(reading) {
  return reading?.relativeLight==null?"—":Math.round(Number(reading.relativeLight)*100)+"%";
}
function labels(p,lit,reading,level) {
  const {type}=p, def=catalog[type];
  const id=p.caption && !def.leads?p.id+" · "+p.caption:p.id;
  if(type==="chip") {
    const dy=rotationHeight(p)+15;
    return text(0,-dy,id,"ref")+text(0,dy+8,p.name,"sub");
  }
  if(def.leads) {
    const offset=p.rotation%2?112:deviceHeight(def)+19;
    return text(0,-offset,id,"ref")+text(0,offset+4,p.caption??def.name,"sub");
  }
  if (type==="repeat") {
    const count=p.count.length<=9?p.count:/^10+$/.test(p.count)?"10^"+(p.count.length-1):p.count.slice(0,7)+"…";
    return text(0,-50,id,"ref")+text(0,58,"× "+count,"sub");
  }
  if (type==="junction") return text(0,-20,id,"ref");
  if (type==="ground") return text(0,64,"GND","sub");
  const value=type==="clock"?mono(p,def):type==="led"?(reading?.overRating?"⚠ 정격 초과":"LED "+brightness(reading)):
    type==="button"?(p.bit?"눌림":"누르기"):type==="buzzer"?toneLabel(level):
    p.setting!==undefined?p.setting+"%":type==="switch"?(p.bit?"닫힘":"열림"):mono(p,def);
  if (p.rotation%2) {
    const left=type==="dc"||type==="pulse", x=left?-50:54,align=left?"end":"start";
    return text(x,value?-5:5,id,"ref",align)+(value?text(x,18,value,lit?"lit":"sub",align):"");
  }
  if (type==="switch") {
    return text(0,39,id,"ref")+
      `<g class="toggle" transform="translate(0,62)"><rect x="-32" y="-13" width="64" height="26" rx="13" fill="${p.bit?"#d1faeb":"#e3e8f0"}"/><circle cx="-17" r="4" fill="${p.bit?"#008860":"#718093"}"/>${text(6,5,value,p.bit?"lit":"sub")}</g>`;
  }
  if (value) return text(0,-50,id,"ref")+text(0,61,value,"sub");
  return text(0,-49,id,"ref");
}
const rotationHeight=p=>p.rotation%2?92:chipHeight(p);
function chipSymbol(p) {
  const h=chipHeight(p);
  return `<rect x="-74" y="${-h}" width="148" height="${2*h}" rx="9" fill="white"/>`+
    portPositions(p).map(([x,y],i)=>{
      const name=p.ports[i].name;
      const chars=Array.from(name);
      const label=chars.length>6?chars.slice(0,5).join("")+"…":name;
      // Opposite pins can share a row. Fit wide glyphs in one half.
      const width=Array.from(label).reduce((n,c)=>n+(c.charCodeAt(0)>127?13:8),0);
      return `<g><title>${esc(name)}</title><path d="M${x} ${y}H${Math.sign(x)*74}"/>
        <text x="${Math.sign(x)*64}" y="${y+5}" class="chip-label" text-anchor="${x<0?"start":"end"}"
          ${width>60?'textLength="60" lengthAdjust="spacingAndGlyphs"':""}>${esc(label)}</text></g>`;
    }).join("");
}
export const toneLabel=level=>level==="1"?"울림":level==="0"?"꺼짐":"X";
const deviceHeight=def=>def.output*16+6;
function storageSymbol(def,reading) {
  const h=deviceHeight(def);
  const body=`<rect x="-74" y="${-h}" width="148" height="${h*2}" rx="9" fill="white"/>`;
  return body+def.pins.map(([x,y],i)=>{
    const side=Math.sign(x);
    return `<path d="M${x} ${y}H${74*side}"/>`+
      text(64*side,y+5,def.leads[i],"chip-label",side===1?"end":"start");
  }).join("")+text(0,5,reading?.value??"—","chip-label");
}
function body(p,selected,reading,v) {
  const {type,id,x,y,rotation}=p;
  const on=type==="led" && Number(reading?.amps)>0;
  const level=type==="meter"?format(v,"V"):type==="input" ? String(+p.bit) : levelOf(v);
  const small=type==="junction", ground=type==="ground";
  const def=catalog[type];
  const h=def?.leads?deviceHeight(def)+4:type==="chip"?chipHeight(p)+5:small?22:type==="resistor"||type==="switch"?32:46, w=type==="chip" || def?.leads?82:small?22:ground?34:76;
  const button=p.bit!==undefined;
  return `<g data-part="${id}" ${type==="button"?`data-hold="${id}" aria-pressed="${p.bit}"`:""} class="part${def?.pinRole?" io":""}${selected?" selected":""}${on?" glowing":""}${button?" interactive":""}" transform="translate(${x} ${y})" role="button" aria-label="${esc(p.name??catalog[type]?.name)} ${id}${p.caption?" "+esc(p.caption):""}" tabindex="0">
    <g transform="rotate(${rotation*90})">
      <rect class="hit" x="${-w}" y="${ground?-10:-h}" width="${w*2}" height="${ground?64:h*2}" rx="9"/>
      ${on?`<circle r="70" fill="url(#halo)" opacity="${Math.min(1,.28+Number(reading.relativeLight)*1.65)}"/>`:""}
      <g class="symbol" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="3.4">
        ${type==="chip"?chipSymbol(p):def.leads?storageSymbol(def,reading):symbol(type,p.bit||on,level)}
      </g>
    </g>
    ${labels(p,on,reading,level)}
  </g>`;
}
export function draw(scene,selected,frame,nets,start,atCursor=p=>p,multi=new Set(),signals="") {
  const {visible,endpoints}=scene;
  if(scene.overview) {
    // At this scale labels are unreadable. Batch by signal level
    // and switch back to interactive symbols when the user zooms in.
    const paths=scene.overviewPaths??={
      wires:scene.wires.map(({points})=>pathOf(points)),
      parts:visible.map(({part:p})=>`M${p.x-46} ${p.y-26}h92v52h-92Z`).join(""),
    };
    const active=visible.find(({part})=>part.id===selected)?.part;
    const marker=active?`<circle cx="${active.x}" cy="${active.y}" r="82" fill="none" stroke="var(--blue)" stroke-width="20"/>`:"";
    return {parts:[],endpoints,wires:overviewWires(paths.wires,signals),
      terminals:`<path class="overview-part" d="${paths.parts}"/>${marker}`};
  }
  // The paths and terminals are static across solver updates. Rebuild
  // them on a different selection, wiring gesture or viewport.
  if(scene.links?.selected!==selected || scene.links?.start!==start || scene.links?.multi!==multi) {
    scene.links=drawLinks(scene,selected,start,multi);
  }
  const parts=visible.map(({part:p})=>body(atCursor(p),p.id===selected || multi.has(p.id),frame?.parts[p.id],potential(frame,nets,p.id+":0")));
  return {parts,...scene.links,endpoints};
}
function drawLinks(scene,selected,start,multi) {
  const {visible,linked}=scene;
  const boundary=new Set();
  const wires=scene.wires.map(({wire:w,points})=>{
    const a=multi.size && multi.has(owner(w.a)),b=multi.size && multi.has(owner(w.b));
    if(a!==b) boundary.add(a?w.a:w.b);
    const d=pathOf(points);
    return `<g class="wire ${w.id===selected?"selected":a && b?"internal":""}" data-wire="${w.id}" role="button" tabindex="0" aria-label="배선 ${w.id}"><path d="${d}" class="wire-hit"/><path d="${d}" class="line"/></g>`;
  }).join("");
  const terminals=visible.flatMap(entry=>entry.terminals.map((t,i)=>{
    const lead=catalog[entry.part.type]?.leads?.[i];
    const name=t.portName,side=t.dir||1;
    const label=!name?"":t.vertical?text(0,side*23+4,name,"port-name"):
      text(side*14,-6,name,"port-name",side>0?"start":"end");
    return `<g transform="translate(${t.x} ${t.y})" class="terminal ${boundary.has(t.key)?"boundary":linked.has(t.key)?"linked":""} ${start===t.key?"start":""}" data-pin="${t.key}" tabindex="0" role="button" aria-label="${t.key.replace(":"," 단자 ")}${lead?" "+lead:""}${name?" "+esc(name):""}">
    <circle r="14" fill="transparent"/><circle class="port" r="5"/>${label}
    </g>`;
  })).join("");
  return {terminals,wires,selected,start,multi};
}
