import test from "node:test";
import assert from "node:assert/strict";
import {createSimulation} from "../simulation/index.js";
import {catalog,examples,make,netlist,restore} from "./circuit.js";
import {project,unpack} from "./modules.js";
import {Trace} from "./trace.js";
import {capture,measure,readRecord,replayModel} from "./export.js";

const run=doc=>createSimulation(netlist(restore(doc),"test").model);
const press=(id="PB1",at=1)=>[true,false].map((value,i)=>({id,value,atNs:String(at+i),order:0}));
const result=doc=>{
  const sim=run(doc);
  sim.advanceTo("300000000",press());
  return sim.current.parts;
};
test("CPU-01 a regular workbench JSON runs the wired READ, ADD and OUT sequence",()=>{
  const doc=examples.cpu();
  assert.equal(doc.format,"circuit-lab/1");
  assert.ok(doc.parts.every(p=>catalog[p.type]));
  const sim=run(doc);
  const frames=sim.advanceTo("300000000",press());
  const values=frames.filter(f=>f.parts.CLK1.level===1).map(({parts:p})=>
    [p.FF1.value+p.FF2.value,p.REG2.value,p.REG1.value,p.REG3.value]);
  assert.deepEqual(values,[["01","0001","0011","0011"],["10","0001","0100","0011"],["00","0001","0100","0100"]]);
  assert.ok(+sim.current.parts.D5.amps>0);
  assert.equal(sim.current.parts.U24.volts,"5");
  sim.stepClock("CLK1");
  assert.equal(sim.current.parts.U24.volts,"0");
  assert.equal(sim.current.parts.REG3.value,"0100");
  const second=run(doc);
  second.advanceTo("2",press());
  for(let i=0;i<3;i++) second.stepClock("CLK1");
  assert.equal(second.current.parts.REG3.value,"0100");
});

test("CPU-01 program ROM and gate edits affect separate paths, carry is independent",()=>{
  const doc=examples.cpu(),part=id=>doc.parts.find(p=>p.id===id);
  assert.equal(result(doc).REG3.value,"0100");
  part("ROM2").words[1]=2;
  assert.equal(result(doc).REG3.value,"0101");
  part("ROM2").words[1]=1;
  part("U1").type="or";
  assert.equal(result(doc).REG3.value,"0101");
  part("U1").type="xor";
  assert.equal(result(doc).REG3.value,"0100");
  part("REG1").seed=15;
  const parts=result(doc);
  assert.equal(parts.REG3.value,"0000");
  assert.equal(parts.FF3.value,"1");
});
test("CPU-01 B wraps the lamp index, one held button generates one command",()=>{
  const doc=examples.cpu();
  doc.parts.find(p=>p.id==="REG1").seed=7;
  const sim=run(doc);
  sim.advanceTo("800000000",[press("PB2")[0]]);
  assert.equal(sim.current.parts.REG3.value,"1001");
  assert.ok(+sim.current.parts.D2.amps>0);
  assert.equal(sim.current.parts.D1.amps,"0");
});
test("CPU-01 unplugging the clock disconnects the package and restoring its wire resumes operation",()=>{
  const doc=examples.cpu();
  const top=project(doc);
  const chip=top.parts.find(p=>p.name==="4비트 CPU");
  const clock=top.wires.find(w=>w.a==="CLK1:0" && w.b.startsWith(chip.id+":"));
  const i=doc.wires.findIndex(w=>w.id===clock.id);
  const [wire]=doc.wires.splice(i,1);
  assert.equal(result(doc).REG3.value,"0011");
  doc.wires.splice(i,0,wire);
  assert.equal(result(doc).REG3.value,"0100");
  unpack(doc,chip.id);
  unpack(doc,doc.groups.find(g=>g.name==="4비트 ALU").id);
  assert.equal(result(doc).REG3.value,"0100");
});
test("CPU-01 inner pin names and component spacing survive unfolding all five packages",()=>{
  const doc=examples.cpu();
  const alu=doc.groups.find(g=>g.name==="4비트 ALU");
  assert.equal(project(doc,alu.id).ports.get("U1:2"),"s0");
  while(doc.groups) unpack(doc,doc.groups.at(-1).id);
  for(const [i,a] of doc.parts.entries()) for(const b of doc.parts.slice(i+1)) {
    assert.ok(Math.abs(a.x-b.x)>=144 || Math.abs(a.y-b.y)>=144,a.id+" overlaps "+b.id);
  }
  assert.equal(result(doc).REG3.value,"0100");
});
test("OUT-04 button trace through a CPU round trips in the ordinary experiment book",()=>{
  const doc=examples.cpu();
  const {model,nets}=netlist(doc,"record");
  const sim=createSimulation(model);
  const trace=new Trace(sim.current,doc.parts.map(p=>p.type==="button"?{...p,bit:false}:p));
  for(const f of sim.advanceTo("300000000",press())) trace.append(f);
  for(const e of press()) trace.bits.get(e.id).append(+e.atNs,{bit:e.value});
  const record=readRecord(capture({doc,nets,frame:sim.current,trace,cursor:300000000,
    item:{id:"REG3:7",a:"REG3:7",label:"REG3 · Q2"}}));
  assert.equal(record.wave.at(-1)[1],"5");
  const replay=createSimulation(replayModel(record).model);
  replay.advanceTo(record.atNs,record.events);
  assert.deepEqual(measure(doc,replay.current,nets),record.measurements);
});
test("CPU-01 storage parts work in a blank circuit, invalid addresses and register seeds are rejected",()=>{
  for(const type of ["rom","dff","register","clock"]) {
    const doc=examples.blank();
    doc.parts.push(make(type,catalog[type].ref+"1",0,0));
    assert.deepEqual(restore(doc),doc);
    if(type==="clock") continue;
    if(type==="rom") doc.parts[0].words[16]=0;
    else doc.parts[0].seed=type==="dff"?2:16;
    assert.throws(()=>restore(doc));
  }
});
