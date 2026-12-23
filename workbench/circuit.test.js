import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "../simulation/index.js";
import { checkedValue, examples, make, netlist, pins, restore, route } from "./circuit.js";
import { format, levelOf, potential } from "./draw.js";

const run = doc => {
  const { model, nets } = netlist(doc, "1");
  return { frame:createSimulation(model).current, nets };
};

test("closing and opening the LED example changes the measured current", () => {
  const doc = examples.led();
  const { frame } = run(doc);
  assert.equal(format(frame.parts.R1.amps, "A"), "8.82 mA");
  assert.equal(format(frame.parts.R1.volts, "V"), "2.91 V");
  assert.equal(frame.parts.D1.overRating, false);
  doc.parts.find(p=>p.id==="R1").value="100";
  assert.equal(run(doc).frame.parts.D1.overRating, true);
  doc.parts.find(p=>p.id==="SW1").bit=false;
  assert.equal(run(doc).frame.parts.D1.amps, "0");
});

test("SI prefixes and exponent notation survive saving and reopening", () => {
  for (const input of ["1000","1e3","1 k","1k","1 kΩ","1 k Ω"]) {
    const doc=examples.led();
    doc.parts[1].value=checkedValue(input,"Ω");
    const reopened=restore(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(reopened,doc);
    assert.equal(format(run(reopened).frame.parts.R1.amps,"A"),"2.97 mA");
  }
  for (const value of ["","∞","1e-","1 A","3 V","5ΩΩ"]) {
    assert.throws(()=>checkedValue(value,"Ω"));
  }
});

test("moving or rotating parts cannot join nets or change the result", () => {
  const doc=examples.led();
  const original=run(doc);
  for (const p of doc.parts) Object.assign(p,{x:0,y:0,rotation:3});
  assert.deepEqual(run(doc),original);
  doc.wires.shift();
  assert.equal(run(doc).frame.parts.R1.amps,"0");
});

test("the first source defines the reference in a simple two-part loop", () => {
  const doc=examples.blank();
  doc.parts=[make("dc","V1",0,0),make("resistor","R1",176,-144)];
  doc.wires=[{id:"W1",a:"V1:0",b:"R1:0"},{id:"W2",a:"V1:1",b:"R1:1"}];
  const {frame,nets}=run(doc);
  assert.equal(potential(frame,nets,"V1:1"),"0");
  assert.equal(format(frame.parts.R1.amps,"A"),"15.15 mA");
  const [v,r]=doc.parts.map(pins);
  for (let i=0;i<2;i++) {
    const path=route(v[i],r[i]);
    assert.ok((path[1].y-v[i].y)*v[i].dir>0);
    assert.ok((path.at(-2).x-r[i].x)*r[i].dir>0);
    assert.ok(path.slice(1).every((p,j)=>p.x===path[j].x||p.y===path[j].y));
  }
});

test("stacked gates with two shared inputs have distinct wire paths",()=>{
  const a=pins(make("xor","U1",0,0)),b=pins(make("and","U2",0,160));
  const tracks=[0,1].map(i=>route(a[i],b[i]));
  assert.ok(tracks.every(path=>path.length===4 && path[1].x<path[0].x));
  assert.notEqual(tracks[0][1].x,tracks[1][1].x);
});

test("probe shows AND truth table and unknown for a disconnected output", () => {
  const doc=examples.logic();
  for (const a of [false,true]) for (const b of [false,true]) {
    doc.parts[0].bit=a;
    doc.parts[1].bit=b;
    const {frame,nets}=run(doc);
    assert.equal(levelOf(potential(frame,nets,"OUT1:0")),a&&b?"1":"0");
  }
  doc.wires.pop();
  const {frame,nets}=run(doc);
  assert.equal(levelOf(potential(frame,nets,"OUT1:0")),"X");
});

test("imports reject invalid types, ids, duplicate wires and missing pins", () => {
  for (const edit of [
    d=>d.parts[0].type=["dc"],
    d=>d.parts[0].id="VNO1",
    d=>d.parts[0].rotation=7,
    d=>d.wires.push({id:"W6",a:"R1:0",b:"V1:0"}),
    d=>d.wires[0].a="V1:9",
    d=>d.wires[0].a="R1:0",
    d=>d.parts[3].bit="false",
  ]) {
    const doc=examples.led();
    edit(doc);
    assert.throws(()=>restore(doc));
  }
});

test("SIM-03 extreme and signed values survive editor file round trips",()=>{
  const doc=examples.blank();
  doc.parts=[make("dc","V1",0,0),make("resistor","R1",176,-144)];
  doc.wires=[{id:"W1",a:"V1:0",b:"R1:0"},{id:"W2",a:"V1:1",b:"R1:1"}];
  for(const [volts,ohms,amps] of [
    ["1e400","1e403","0.001"],["1e-400","1e-397","0.001"],["5","−1 k","-0.005"],
  ]) {
    doc.parts[0].value=volts;
    doc.parts[1].value=ohms;
    const copy=restore(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(copy,doc);
    assert.equal(run(copy).frame.parts.R1.amps,amps);
  }
  doc.parts[1].value="0";
  assert.throws(()=>run(doc),{code:"VOLTAGE_CONFLICT"});
  doc.parts.push(make("resistor","R2",352,0,{value:"1 k"}));
  doc.wires[1].b="R2:1";
  doc.wires.push({id:"W3",a:"R1:1",b:"R2:0"});
  const {frame}=run(doc);
  assert.equal(frame.parts.R1.volts,"0");
  assert.equal(frame.parts.R1.amps,"0.005");
});

test("PERF-02 re-evaluates the same input after gate and divider edits",()=>{
  const logic=examples.logic();
  for(const [type,output] of [["and",0],["or",1],["and",0]]) {
    logic.parts[2].type=type;
    assert.equal(run(logic).frame.parts.U1.drive,output);
  }
  const doc=examples.blank();
  doc.parts=[make("dc","V1",0,0),make("resistor","R1",176,-144,{value:"1 k"}),
    make("resistor","R2",352,0,{value:"1 k"})];
  doc.wires=[{id:"W1",a:"V1:0",b:"R1:0"},{id:"W2",a:"R1:1",b:"R2:0"},{id:"W3",a:"R2:1",b:"V1:1"}];
  for(const [r,volts] of [["1 k",2.5],["2 k",3.333],["1 k",2.5]]) {
    doc.parts[2].value=r;
    const {model}=netlist(doc,"1");
    const reference=createSimulation(model,{optimize:false}).current;
    const actual=run(doc).frame;
    assert.deepEqual(actual,reference);
    assert.ok(Math.abs(Number(actual.parts.R2.volts)-volts)<=0.005);
  }
});
