import {catalog} from "./catalog.js";

// Chips are a view over physical parts. The solver, traces and saved wires
// always address the original terminals, including inside nested chips.
export const owner=pin=>pin.split(":")[0];
export const faceTypes=["input","switch","led","probe","button","dial","light","buzzer","meter","dff","register","rom","clock"];
export const roles=["입력","출력","양방향","전원","접지"];
const gates=new Set(["and","or","not","xor","repeat","dff","register","rom","clock"]);
const objects=doc=>doc.groups?[...doc.parts,...doc.groups]:doc.parts;

export function allocator(doc) {
  const used=new Set([...objects(doc),...doc.wires].map(p=>p.id)),next=new Map();
  return prefix=>{
    let n=next.get(prefix)??1;
    while(used.has(prefix+n)) n++;
    used.add(prefix+n);
    next.set(prefix,n+1);
    return prefix+n;
  };
}

export function descendants(doc,ids) {
  const result=new Set(ids);
  const groups=new Map(doc.groups?.map(g=>[g.id,g]));
  for(const id of result) for(const child of groups.get(id)?.members??[]) result.add(child);
  return result;
}

export function parentOf(doc,id) {
  return doc.groups?.find(g=>g.members.includes(id))?.id??null;
}

export function physical(doc,pin) {
  const group=doc.groups?.find(g=>g.id===owner(pin));
  return group?group.ports[Number(pin.split(":")[1])].pin:pin;
}

function connectivity(wires) {
  const parent=new Map();
  const root=k=>{
    while(parent.has(k)) {
      const p=parent.get(k);
      if(parent.has(p)) parent.set(k,parent.get(p));
      k=p;
    }
    return k;
  };
  const join=({a,b})=>{
    const x=root(a),y=root(b);
    if(x!==y) parent.set(y,x);
    return x!==y;
  };
  for(const wire of wires) join(wire);
  return {root,join};
}

export function project(doc,scope=null) {
  if(!doc.groups?.length) return doc;
  const group=doc.groups.find(g=>g.id===scope);
  const inside=group?new Set(group.members):null;
  const hidden=new Set(doc.groups.flatMap(g=>g.members));
  const parts=objects(doc).filter(p=>inside?inside.has(p.id):!hidden.has(p.id));
  const mapping=new Map();
  for(const p of parts) {
    if(p.type!=="chip") {mapping.set(p.id,{id:p.id,map:pin=>pin});continue;}
    const ids=descendants(doc,p.members);
    const {root}=connectivity(doc.wires.filter(w=>ids.has(owner(w.a))&&ids.has(owner(w.b))));
    const ports=new Map(p.ports.map(({pin},i)=>[root(pin),p.id+":"+i]));
    const entry={id:p.id,map:pin=>ports.get(root(pin))};
    for(const id of ids) mapping.set(id,entry);
  }
  const wires=[];
  for(const wire of doc.wires) {
    const left=mapping.get(owner(wire.a)),right=mapping.get(owner(wire.b));
    if(!left || !right || left===right && left.id!==owner(wire.a)) continue;
    const a=left.map(wire.a),b=right.map(wire.b);
    if(!a || !b) throw Error("Missing chip port");
    wires.push({...wire,a,b});
  }
  if(!group) return {parts,wires};
  // Name the inner terminals even when the signal exits via a nested chip.
  const ports=new Map();
  for(const {pin,name} of group.ports) {
    const key=mapping.get(owner(pin))?.map(pin);
    if(key) ports.set(key,name);
  }
  return {parts,wires,ports};
}

function kind(parts) {
  const digital=parts.some(p=>gates.has(p.type)||p.type==="input"||p.type==="probe");
  const analog=parts.some(p=>!gates.has(p.type)&&!["input","probe","junction","ground"].includes(p.type));
  return digital?(analog?"혼합 신호":"디지털"):"아날로그";
}

// Suggest one port per electrical node. Unwired terminals are also offered
// so an isolated gate can be packaged before the surrounding circuit exists.
export function preview(doc,ids,markers=[]) {
  const set=descendants(doc,ids);
  const parts=doc.parts.filter(p=>set.has(p.id));
  const {root}=connectivity(doc.wires),used=new Set(),boundary=new Map(),rolesByNet=new Map();
  const expose=pin=>{
    const key=root(pin);
    if(!boundary.has(key)) boundary.set(key,new Set());
    boundary.get(key).add(pin);
  };
  for(const {a,b} of doc.wires) {
    used.add(a);used.add(b);
    const l=set.has(owner(a)),r=set.has(owner(b));
    if(l!==r) expose(l?a:b);
  }
  for(const p of doc.parts) {
    if(p.type==="ground") rolesByNet.set(root(p.id+":0"),"접지");
    if(p.type==="dc") {
      rolesByNet.set(root(p.id+":0"),"전원");
      rolesByNet.set(root(p.id+":1"),"접지");
    }
  }
  for(const p of parts) {
    const count=catalog[p.type].pins.length;
    for(let i=0;i<count;i++) {
      const pin=p.id+":"+i;
      if(!used.has(pin)) expose(pin);
      if(gates.has(p.type) && !rolesByNet.has(root(pin))) {
        rolesByNet.set(root(pin),p.type!=="repeat" && i>=(catalog[p.type].output??count-1)?"출력":"입력");
      }
    }
  }
  // External input sources and probes label the whole net, even through
  // junctions. Keep them out of the reusable circuit and its saved ports.
  const byNet=new Map();
  for(const p of markers) {
    const node=root(p.id+":0");
    if(!catalog[p.type]?.pinRole || set.has(p.id) || !boundary.has(node)) continue;
    if(!byNet.has(node)) byNet.set(node,[]);
    byNet.get(node).push(p);
  }
  const ports=Array.from(boundary,([node,taps])=>{
    const candidates=byNet.get(node)??[];
    const source=candidates.find(p=>p.caption?.trim())??candidates[0];
    const role=source?catalog[source.type].pinRole:rolesByNet.get(node)??"양방향";
    const pin=taps.values().next().value;
    return {pin,name:source?.caption?.trim(),role,taps:[...taps],required:used.has(pin),
      ...(source && {sources:candidates.map(p=>p.id)})};
  });
  const reserved=new Set(ports.map(p=>p.name)),counts=new Map();
  for(const port of ports) {
    if(port.name) continue;
    const base=({입력:"IN",출력:"OUT",양방향:"IO",전원:"VCC",접지:"GND"})[port.role];
    let n=counts.get(base)??0;
    do {port.name=++n===1?base:base+n;} while(reserved.has(port.name));
    counts.set(base,n);
  }
  if(byNet.size && ports.every(p=>p.role==="입력" || p.role==="출력")) {
    ports.sort((a,b)=>Number(a.role==="출력")-Number(b.role==="출력"));
  }
  return {kind:kind(parts),ports};
}

export function center(items) {
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const {x,y} of items) {
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  return {x:Math.round((left+right)/32)*16,y:Math.round((top+bottom)/32)*16};
}

export function packageParts(doc,ids,name,ports=preview(doc,ids).ports) {
  const chosen=new Set(ids);
  const items=objects(doc).filter(p=>chosen.has(p.id));
  if(!items.length || items.length!==ids.length || ids.some(id=>parentOf(doc,id))) throw Error("Invalid selection");
  const allocate=allocator(doc),id=allocate("U");
  const set=descendants(doc,ids);
  const {root:inner}=connectivity(doc.wires.filter(w=>set.has(owner(w.a)) && set.has(owner(w.b))));
  // If separate internal leads shared an external branch, keep them tied
  // to that one port even after detaching or copying the package.
  const bridges=[];
  for(const {pin,taps} of ports) {
    const joined=new Set([inner(pin)]);
    for(const other of taps) if(!joined.has(inner(other))) {
      const wire=allocate("W");
      bridges.push(wire);
      doc.wires.push({id:wire,a:pin,b:other});
      joined.add(inner(other));
    }
  }
  const group={id,type:"chip",name,...center(items),rotation:0,members:[...ids],
    ...(bridges.length && {bridges}),ports:ports.map(({pin,name,role})=>({pin,name,role}))};
  (doc.groups??=[]).push(group);
  return group;
}

export function unpack(doc,id) {
  const group=doc.groups.find(g=>g.id===id);
  if(group.bridges) {
    // Drop only redundant joins. A detached copy may rely on the bridge
    // for continuity after its original outside branch was left behind.
    const bridges=new Set(group.bridges);
    const {join}=connectivity(doc.wires.filter(w=>!bridges.has(w.id)));
    doc.wires=doc.wires.filter(w=>!bridges.has(w.id)||join(w));
  }
  doc.groups=doc.groups.filter(g=>g!==group);
  if(!doc.groups.length) delete doc.groups;
  return group.members;
}

export function extract(doc,ids) {
  const set=descendants(doc,ids);
  const parts=doc.parts.filter(p=>set.has(p.id));
  const wires=doc.wires.filter(w=>set.has(owner(w.a)) && set.has(owner(w.b)));
  const groups=doc.groups?.filter(g=>set.has(g.id));
  const face=doc.face?.filter(id=>set.has(id));
  return structuredClone({format:doc.format,name:doc.name,parts,wires,
    ...(groups?.length && {groups}),...(face?.length && {face})});
}

export function insert(doc,source,dx,dy) {
  const copy=structuredClone(source),allocate=allocator(doc);
  const ids=new Map(objects(copy).map(p=>[p.id,allocate(p.id.replace(/\d+$/,""))]));
  for(const w of copy.wires) ids.set(w.id,allocate("W"));
  const rename=pin=>ids.get(owner(pin))+":"+pin.split(":")[1];
  const top=project(copy).parts.map(p=>ids.get(p.id));
  for(const p of objects(copy)) {
    p.id=ids.get(p.id);p.x+=dx;p.y+=dy;
    if(p.type==="chip") {
      p.members=p.members.map(id=>ids.get(id));
      if(p.bridges) p.bridges=p.bridges.map(id=>ids.get(id));
      for(const port of p.ports) port.pin=rename(port.pin);
    }
  }
  for(const p of copy.parts) doc.parts.push(p);
  for(const w of copy.wires) doc.wires.push({id:ids.get(w.id),a:rename(w.a),b:rename(w.b)});
  for(const g of copy.groups??[]) (doc.groups??=[]).push(g);
  for(const id of copy.face??[]) (doc.face??=[]).push(ids.get(id));
  return top;
}

export function removeParts(doc,ids) {
  const set=descendants(doc,ids);
  doc.parts=doc.parts.filter(p=>!set.has(p.id));
  doc.wires=doc.wires.filter(w=>!set.has(w.id)&&!set.has(owner(w.a))&&!set.has(owner(w.b)));
  if(doc.groups) doc.groups=doc.groups.filter(g=>!set.has(g.id));
  if(doc.face) doc.face=doc.face.filter(id=>!set.has(id));
  if(!doc.groups?.length) delete doc.groups;
  if(!doc.face?.length) delete doc.face;
}

export function moveParts(doc,ids,dx,dy) {
  const set=descendants(doc,ids);
  for(const p of objects(doc)) if(set.has(p.id)) {p.x+=dx;p.y+=dy;}
}
export function rotateParts(doc,ids) {
  const set=descendants(doc,ids);
  const items=objects(doc).filter(p=>set.has(p.id));
  const {x,y}=items.find(p=>p.id===ids[0]);
  for(const p of items) {
    [p.x,p.y]=[x-(p.y-y),y+(p.x-x)];
    p.rotation=(p.rotation+1)%4;
  }
}

export function restoreModules(doc,data,terminals) {
  const invalid=()=>{throw Error("Invalid chip or face");};
  if(data.face!==undefined) {
    const allowed=new Set(doc.parts.filter(p=>faceTypes.includes(p.type)).map(p=>p.id));
    if(!Array.isArray(data.face)||new Set(data.face).size!==data.face.length ||
        data.face.some(id=>!allowed.has(id))) invalid();
    doc.face=data.face.slice();
  }
  if(data.groups===undefined) return doc;
  if(!Array.isArray(data.groups)) invalid();
  const known=new Set(doc.parts.map(p=>p.id)),children=new Set();
  // The file stores children before their parents. Forward references and
  // cycles cannot enter the view tree or the editable copy.
  doc.groups=data.groups.map(({id,type,name,x,y,rotation,members,ports,bridges})=>{
    if(type!=="chip" || typeof id!=="string" || !/^U[1-9]\d*$/.test(id) || known.has(id) ||
       typeof name!=="string" || !name.trim() || ![x,y].every(Number.isSafeInteger) ||
       ![0,1,2,3].includes(rotation) || !Array.isArray(members) || !members.length || !Array.isArray(ports)) invalid();
    for(const child of members) {
      if(!known.has(child)||children.has(child)) invalid();
      children.add(child);
    }
    known.add(id);
    if(bridges!==undefined && !Array.isArray(bridges)) invalid();
    return {id,type,name,x,y,rotation,members:members.slice(),...(bridges && {bridges:bridges.slice()}),ports:ports.map(({pin,name,role})=>{
      if(!terminals.has(pin)||typeof name!=="string"||!name.trim()||!roles.includes(role)) invalid();
      return {pin,name,role};
    })};
  });
  const wires=new Map(doc.wires.map(w=>[w.id,w]));
  for(const g of doc.groups) {
    const ids=descendants(doc,g.members);
    for(const key of g.bridges??[]) {
      const wire=wires.get(key);
      if(!wire || !ids.has(owner(wire.a)) || !ids.has(owner(wire.b))) invalid();
      wires.delete(key);
    }
    if(g.ports.some(p=>!ids.has(owner(p.pin))) ||
        new Set(g.ports.map(p=>p.name)).size!==g.ports.length ||
        new Set(g.ports.map(p=>p.pin)).size!==g.ports.length) invalid();
    project(doc,g.id);
  }
  project(doc);
  return doc;
}
