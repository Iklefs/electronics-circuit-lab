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
