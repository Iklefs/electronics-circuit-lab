import {restore} from "./circuit.js";

const legacy="circuit-lab:workspace:1";
const slots=["circuit-lab:workspace:2:a","circuit-lab:workspace:2:b"];
const bookmark="circuit-lab:view:2";

export function validView(view) {
  const c=view?.camera;
  return c && [c.x,c.y,c.k].every(Number.isFinite) && c.k>=0.05 && c.k<=4 &&
    typeof view.autoFit==="boolean" && (view.selected==null || typeof view.selected==="string");
}

function read(key,raw) {
  const data=JSON.parse(raw);
  if(key===legacy) return {key,seq:0,doc:restore(data),view:null};
  const {seq,time,doc,view}=data;
  if(!Number.isSafeInteger(seq)||seq<1||!Number.isFinite(new Date(time).getTime())) throw Error("record");
  return {key,seq,time,doc:restore(doc),view:validView(view)?view:null};
}

// A single setItem commits a snapshot. Never write into the most recent
// readable slot. Keep the original release's storage key read-only.
export function openWorkspace(storage) {
  const raw=new Map(slots.map(k=>[k,storage.getItem(k)]));
  const records=[];
  let damaged=false;
  function inspect(key,value) {
    if(value===null) return;
    try {records.push(read(key,value));} catch {damaged=true;}
  }
  raw.forEach((value,key)=>inspect(key,value));
  if(records.length<2) inspect(legacy,storage.getItem(legacy));
  records.sort((a,b)=>b.seq-a.seq);
  const [current,previous]=records;
  if(current) {
    try {
      const last=JSON.parse(storage.getItem(bookmark));
      if(last?.seq===current.seq && last.time===current.time && validView(last.view)) current.view=last.view;
    } catch { /* optional UI state never invalidates circuit data */ }
  }

  return {
    current,previous,damaged,
    remember(view) {
      if(!this.current) return;
      const {seq,time}=this.current;
      storage.setItem(bookmark,JSON.stringify({seq,time,view}));
    },
    save(doc,view) {
      // Detect changes already written by another tab before rotating slots.
      for (const [key,value] of raw) {
        if(storage.getItem(key)!==value) throw new DOMException("Newer workspace","ConflictError");
      }
      const key=this.current?.key===slots[0]?slots[1]:slots[0];
      const next=JSON.stringify({seq:(this.current?.seq??0)+1,time:Date.now(),doc,view});
      const checked=read(key,next);
      storage.setItem(key,next);
      raw.set(key,next);
      this.previous=this.current;
      this.current=checked;
      this.damaged=false;
    },
  };
}
