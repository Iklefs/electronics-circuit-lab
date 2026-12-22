import test from "node:test";
import assert from "node:assert/strict";
import {examples} from "./circuit.js";
import {openWorkspace} from "./workspace.js";
import {createRunner} from "./runner.js";

function memory() {
  const data=new Map();
  return {
    data,
    getItem:key=>data.get(key)??null,
    setItem(key,value) {
      if(this.full) throw new DOMException("Storage full","QuotaExceededError");
      data.set(key,value);
    },
  };
}

test("REL-01 reads the original workspace without modifying it",()=>{
  const storage=memory();
  const original=examples.logic();
  storage.setItem("circuit-lab:workspace:1",JSON.stringify(original));
  const ws=openWorkspace(storage);
  assert.deepEqual(ws.current.doc,original);
  assert.equal(storage.data.size,1);
  ws.save(examples.led());
  assert.deepEqual(openWorkspace(storage).previous.doc,original);
});

test("REL-01 quota failure keeps both snapshots and retry saves the pending edit",()=>{
  const storage=memory(), ws=openWorkspace(storage);
  const doc=examples.led();
  ws.save(doc);
  doc.parts[1].value="1 k";
  ws.save(doc);
  doc.parts[1].value="−1.000e400";
  storage.full=true;
  assert.throws(()=>ws.save(doc),{name:"QuotaExceededError"});
  assert.equal(ws.current.doc.parts[1].value,"1 k");
  const fresh=openWorkspace(storage);
  assert.equal(fresh.current.doc.parts[1].value,"1 k");
  assert.equal(fresh.previous.doc.parts[1].value,"330");
  storage.full=false;
  ws.save(doc);
  assert.deepEqual(openWorkspace(storage).current.doc,doc);
  assert.equal(storage.data.size,2);
});

test("REL-01 a malformed newest slot falls back to the last verified circuit",()=>{
  for(const damage of [raw=>raw.slice(0,-30),raw=>{
    const record=JSON.parse(raw);
    record.doc.wires[0].a="V99:0";
    return JSON.stringify(record);
  }]) {
    const storage=memory(), ws=openWorkspace(storage);
    ws.save(examples.logic());
    ws.save(examples.led());
    const key=ws.current.key;
    storage.setItem(key,damage(storage.getItem(key)));
    const recovered=openWorkspace(storage);
    assert.ok(recovered.damaged);
    assert.deepEqual(recovered.current.doc,examples.logic());
    recovered.save(examples.blank());
    assert.deepEqual(openWorkspace(storage).previous.doc,examples.logic());
  }
});

test("UX-05 camera and selection are local and may be discarded independently",()=>{
  const storage=memory(), ws=openWorkspace(storage);
  const view={selected:"R1",camera:{x:32,y:48,k:1.5},autoFit:false};
  ws.save(examples.led(),view);
  assert.deepEqual(openWorkspace(storage).current.view,view);
  const key=ws.current.key, raw=JSON.parse(storage.getItem(key));
  raw.view.camera.k=0;
  storage.setItem(key,JSON.stringify(raw));
  assert.deepEqual(openWorkspace(storage).current.doc,examples.led());
  assert.equal(openWorkspace(storage).current.view,null);
});

test("REL-01 an outdated tab cannot replace a newer saved project",()=>{
  const storage=memory(), a=openWorkspace(storage), b=openWorkspace(storage);
  a.save(examples.led());
  assert.throws(()=>b.save(examples.blank()),{name:"ConflictError"});
  assert.deepEqual(openWorkspace(storage).current.doc,examples.led());
});

test("PERF-02 reuse idle worker but reject stale results, errors and responses after stop",()=>{
  const workers=[], results=[];
  class FakeWorker {
    constructor(){workers.push(this);}
    postMessage({document}) {this.revision=document.revision;}
    terminate(){this.dead=true;}
    reply(revision=this.revision) {this.onmessage({data:{type:"ready",revision,frame:{value:revision}}});}
  }
  const runner=createRunner(FakeWorker,(frame,error)=>results.push(frame?.value??error.code));
  runner.run({revision:"a"});
  workers[0].reply();
  runner.run({revision:"b"});
  assert.equal(workers.length,1);
  workers[0].reply("a");
  runner.run({revision:"c"});
  assert.ok(workers[0].dead);
  workers[0].reply();
  workers[0].onerror();
  workers[1].reply();
  runner.run({revision:"d"});
  workers[1].onmessage({data:{type:"error",revision:"d",diagnostic:{code:"VOLTAGE_CONFLICT"}}});
  runner.run({revision:"e"});
  runner.stop();
  workers.at(-1).reply();
  assert.deepEqual(results,["a","c","VOLTAGE_CONFLICT"]);
});

test("REL-01 both history stacks survive reopening without changing exported circuits",()=>{
  const storage=memory(), ws=openWorkspace(storage);
  const view={selected:"R1",camera:{x:-42,y:55,k:1.2},autoFit:false};
  const past=[{doc:examples.blank(),view:null},{doc:examples.led(),view}];
  const future=[{doc:examples.logic(),view:null}];
  const doc=examples.led();
  doc.parts[1].value="1.000e400";
  ws.save(doc,view,{past,future});
  const reopened=openWorkspace(storage);
  assert.deepEqual(reopened.current.doc,doc);
  assert.deepEqual(reopened.history,{past,future});
  storage.full=true;
  assert.throws(()=>reopened.save(examples.blank(),null,{past:[],future:[]}),{name:"QuotaExceededError"});
  assert.deepEqual(openWorkspace(storage).history,{past,future});
});

test("REL-01 malformed history cannot replace the current circuit or supply invalid undo steps",()=>{
  const storage=memory(), ws=openWorkspace(storage);
  ws.save(examples.led());
  ws.save(examples.logic(),null,{past:[{doc:examples.led(),view:null}],future:[]});
  const key=ws.current.key, raw=JSON.parse(storage.getItem(key));
  raw.history.past[0].doc.wires[0].a="R99:0";
  storage.setItem(key,JSON.stringify(raw));
  const reopened=openWorkspace(storage);
  assert.deepEqual(reopened.current.doc,examples.logic());
  assert.deepEqual(reopened.previous.doc,examples.led());
  assert.equal(reopened.historyDamaged,true);
  assert.deepEqual(reopened.history,{past:[],future:[]});
});

test("REL-01 existing two-slot saves open with empty stacks and keep the previous circuit",()=>{
  const storage=memory();
  for(const [key,seq,doc] of [["a",1,examples.logic()],["b",2,examples.led()]]) {
    storage.setItem("circuit-lab:workspace:2:"+key,JSON.stringify({seq,time:seq,doc}));
  }
  const ws=openWorkspace(storage);
  assert.deepEqual(ws.current.doc,examples.led());
  assert.deepEqual(ws.previous.doc,examples.logic());
  assert.deepEqual(ws.history,{past:[],future:[]});
});
