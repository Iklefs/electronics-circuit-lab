import {historyEntry,historyDocument} from "./history.js";
import {restore} from "./circuit.js";

const legacy="circuit-lab:workspace:1";
const slots=["circuit-lab:workspace:2:a","circuit-lab:workspace:2:b"];
const bookmark="circuit-lab:view:2";
const conflict=()=>new DOMException("Newer workspace","ConflictError");

export function validView(view) {
  const c=view?.camera;
  return c && [c.x,c.y,c.k].every(Number.isFinite) && c.k>=1e-14 && c.k<=4 &&
    (view.position===undefined || typeof view.position==="string" && /^[1-9]\d*$/.test(view.position)) &&
    typeof view.autoFit==="boolean" && (view.selected==null || typeof view.selected==="string");
}

function read(key,raw) {
  const data=JSON.parse(raw);
  if(key===legacy) return {key,seq:0,doc:restore(data),view:null};
  const {seq,time,doc,view,history}=data;
  if(!Number.isSafeInteger(seq)||seq<1||!Number.isFinite(new Date(time).getTime())) throw Error("record");
  return {key,seq,time,doc:restore(doc),view:validView(view)?view:null,history};
}

function readHistory(history,current) {
  function stack(entries) {
    if(!Array.isArray(entries)) throw Error("history");
    let base=current;
    const result=[];
    for(let i=entries.length-1;i>=0;i--) {
      const entry=entries[i];
      const doc=restore(historyDocument(base,entry));
      const view=validView(entry.view)?entry.view:null;
      result.push(historyEntry(base,{doc,view}));
      base=doc;
    }
    return result.reverse();
  }
  return {past:stack(history.past),future:stack(history.future)};
}

function localSlots(storage) {
  return new Map(slots.map(k=>[k,storage.getItem(k)]));
}

// Never rotate into the latest readable slot. Keep legacy data read-only.
export function openWorkspace(storage,journal) {
  const raw=journal?.records??localSlots(storage);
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
  let history={past:[],future:[]},historyDamaged=false;
  if(current) {
    if(current.history!==undefined) {
      try {history=readHistory(current.history,current.doc);} catch {historyDamaged=true;}
    }
    try {
      const last=JSON.parse(storage.getItem(bookmark));
      if(last?.seq===current.seq && last.time===current.time && validView(last.view)) current.view=last.view;
    } catch { /* optional UI state never invalidates circuit data */ }
  }
  for(const record of records) delete record.history;

  return {
    current,previous,damaged,history,historyDamaged,durable:!!journal,
    remember(view) {
      if(!this.current) return;
      const {seq,time}=this.current;
      storage.setItem(bookmark,JSON.stringify({seq,time,view}));
    },
    save(doc,view,history) {
      const key=this.current?.key===slots[0]?slots[1]:slots[0];
      const seq=(this.current?.seq??0)+1,time=Date.now();
      const checked={key,seq,time,doc:restore(doc),view:validView(view)?view:null};
      const next=JSON.stringify({seq,time,doc,view,history});
      const publish=()=>{
        raw.set(key,next);
        this.previous=this.current;
        this.current=checked;
        this.damaged=false;
      };
      if(journal) return journal.commit(key,next).then(publish);
      for (const [name,value] of raw) {
        if(storage.getItem(name)!==value) throw conflict();
      }
      storage.setItem(key,next);
      publish();
    },
  };
}

// localStorage can acknowledge edits before the browser flushes them to disk.
// Compare the generation and write the new slot in one transaction.
// The first commit also copies the older local snapshot, if any.
export async function openBrowserWorkspace() {
  const storage=localStorage;
  if(!window.indexedDB) return openWorkspace(storage);
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open("circuit-lab:workspace",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("snapshots");
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{
      request.onsuccess=()=>request.result.close();
      reject(Error("Storage blocked"));
    };
    request.onsuccess=()=>resolve(request.result);
  });
  db.onversionchange=()=>db.close();
  const read=db.transaction("snapshots").objectStore("snapshots");
  const requests=slots.map(key=>read.get(key));
  const generation=read.get("generation");
  await completed(read.transaction);
  let expected=generation.result;
  if(expected!==undefined && (!Number.isSafeInteger(expected)||expected<1)) throw Error("generation");
  const records=expected===undefined?localSlots(storage):
    new Map(slots.map((key,i)=>[key,requests[i].result??null]));

  async function commit(key,next) {
    const transaction=db.transaction("snapshots","readwrite",{durability:"strict"});
    const store=transaction.objectStore("snapshots");
    const check=store.get("generation");
    let failure;
    check.onsuccess=()=>{
      try {
        if(check.result!==expected) throw conflict();
        if(expected===undefined) {
          for(const [name,value] of records) {
            if(storage.getItem(name)!==value) throw conflict();
            if(name!==key && value!==null) store.put(value,name);
          }
        }
        store.put(next,key);
        store.put((expected??0)+1,"generation");
      } catch(error) {failure=error;transaction.abort();}
    };
    try {await completed(transaction);} catch(error) {throw failure??error;}
    expected=(expected??0)+1;
  }
  return openWorkspace(storage,{records,commit});
}

function completed(transaction) {
  return new Promise((resolve,reject)=>{
    transaction.oncomplete=()=>resolve();
    transaction.onabort=()=>reject(transaction.error??new DOMException("Write aborted","AbortError"));
  });
}
