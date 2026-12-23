import test from "node:test";
import assert from "node:assert/strict";
import {createSimulation} from "../simulation/index.js";
import {examples,netlist,restore} from "./circuit.js";
import {capture,materials,measure,readRecord,replayModel,spice,waveCSV} from "./export.js";
import {Trace} from "./trace.js";

function result(doc,held=new Set()) {
  const {model,nets}=netlist(doc,"test",held);
  const frame=createSimulation(model).current;
  return {doc,nets,frame,held};
}

test("OUT-01/02 the floating bell input needs a pull-down, the real button guide gives 0 and 5 V",()=>{
  const signal=(doc,down)=>capture(result(doc,new Set(down?["PB1"]:[]))).measurements[3].volts;
  const doc=examples.bell();
  assert.equal(signal(doc,false),null);
  assert.equal(signal(doc,true),"5");
  doc.wires.push({id:"W5",a:"R1:1",b:"GND1:0"});
  for(const d of [restore(doc),examples.button()]) {
    assert.equal(signal(d,false),"0");
    assert.equal(signal(d,true),"5");
  }
  assert.match(materials(doc),/10 k Ω/);
  assert.match(materials(doc),/평상시 열림/);
});

test("OUT-03 ngspice values expand SI prefixes and unsupported parts are identified",()=>{
  const doc=examples.divider();
  assert.match(spice(doc).text,/R1 n1 n2 1000\nR2 n2 0 1000/);
  doc.parts[2].value="1 M";
  assert.match(spice(doc).text,/R2 n2 0 1000000/);
  doc.parts[2].value="0";
  assert.match(spice(doc).error,/R2/);
  assert.match(spice(examples.led()).error,/D1 LED.*SW1/);
  assert.equal(spice(examples.led()).text,undefined);
});

test("OUT-04 separate divider cases keep their original values and reproduce after JSON round trip",()=>{
  const doc=examples.divider();
  const cases=["1 k","2 k"].map(value=>{
    doc.parts[2].value=value;
    return capture(result(doc),value);
  });
  for(const [i,data] of cases.entries()) {
    const record=readRecord(JSON.parse(JSON.stringify(data)));
    const {model,nets}=replayModel(record);
    const m=measure(record.circuit,createSimulation(model).current,nets);
    assert.deepEqual(m,record.measurements);
    assert.ok(Math.abs(+m[3].volts-[2.5,3.333][i])<.005);
    assert.equal(record.circuit.parts[2].value,record.note);
  }
  assert.throws(()=>readRecord({...cases[0],events:[{id:"V1",atNs:"0",value:"0 V",order:0}]}));
});

test("OUT-04 restore initial input, timed events, selected waveform and measurements",()=>{
  const doc=examples.pulse();
  const input={type:"input",id:"IN1",bit:false,rotation:0,x:320,y:0};
  doc.parts.push(input);
  const {model,nets}=netlist(doc,"test");
  const sim=createSimulation(model);
  const trace=new Trace(sim.current,doc.parts);
  const cursor=100000000;
  for(const frame of sim.advanceTo(String(cursor),[{id:"IN1",value:"5 V",order:0,atNs:"1000"}])) trace.append(frame);
  input.bit=true;
  trace.bits.get("IN1").append(1000,{bit:true});
  const record=readRecord(capture({doc,frame:trace.read(cursor),trace,nets,cursor,item:input}));
  assert.equal(record.circuit.parts.at(-1).bit,false);
  const replay=createSimulation(replayModel(record).model);
  replay.advanceTo(record.atNs,record.events);
  assert.deepEqual(measure(doc,replay.current,nets),record.measurements);
  assert.deepEqual(record.wave,[[0,"0"],[1000,"5"],[cursor,"5"]]);
  assert.match(waveCSV(input.id,record.wave),/시각 \(ns\)/);
  trace.retain(100);
  assert.throws(()=>capture({doc,frame:sim.current,trace,nets,cursor}));
});
