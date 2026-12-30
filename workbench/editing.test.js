import test from "node:test";
import assert from "node:assert/strict";
import {make,examples,restore,netlist,pins} from "./circuit.js";
import {createSimulation} from "../simulation/index.js";
import {packageParts,unpack,extract,insert,project,removeParts,moveParts,physical,preview,rotateParts} from "./modules.js";
const run=doc=>createSimulation(netlist(doc,"sample").model).current;
const round=doc=>restore(JSON.parse(JSON.stringify(doc)));

test("LAB-02 mixed pull-up and inverter preserve every reading, 0/1/X and branches across folding",()=>{
  for(const input of [0,5,2.5]) {
    const doc=examples.mixed();
    doc.parts.find(p=>p.id==="SW1").bit=input===0;
    if(input===2.5) {
      doc.parts.push(make("dc","V2",0,256,{value:"2.5"}));
      doc.wires.push({id:"W20",a:"V2:0",b:"U1:0"},{id:"W21",a:"V2:1",b:"GND1:0"});
    }
    const baseline=run(doc);
    assert.equal(baseline.parts.U1.inputs[0].level,input===2.5?"X":input/5);
    assert.equal(baseline.parts.U1.drive,input===2.5?"X":1-input/5);
    const ids=["R1","U1"],suggestion=preview(doc,ids);
    assert.equal(suggestion.kind,"혼합 신호");
    const chip=packageParts(doc,ids,"반전 <칩>",suggestion.ports);
    assert.equal(chip.id,"U2");
    assert.equal(chip.ports.length,3);
    assert.equal(pins(chip).length,3);
    assert.equal(project(doc).parts.some(p=>p.id==="R1"),false);
    assert.deepEqual(project(doc,chip.id).parts.map(p=>p.id),ids);
    assert.deepEqual(run(round(doc)),baseline);
    unpack(doc,chip.id);
    assert.deepEqual(run(round(doc)),baseline);
  }
});

test("LAB-02 copies and nested chips have independent identities, wiring and truth tables",()=>{
  const doc=examples.logic();
  const chip=packageParts(doc,["U1"],"AND");
  const nested=packageParts(doc,[chip.id],"중첩");
  const template=round(extract(doc,[nested.id]));
  const next=examples.blank();
  const copies=[insert(next,template,0,0)[0],insert(next,template,0,192)[0]];
  const gates=next.parts.map(p=>p.id);
  assert.notEqual(gates[0],gates[1]);
  for(let i=0;i<4;i++) {
    next.parts.push(make("input","IN"+(i+1),-160,i*96));
    const group=next.groups.find(g=>g.id===copies[i>>1]);
    const port=group.ports.findIndex(p=>p.pin===gates[i>>1]+":"+i%2);
    assert.ok(port>=0);
    next.wires.push({id:"W"+(i+1),a:"IN"+(i+1)+":0",b:physical(next,group.id+":"+port)});
  }
  for(let bits=0;bits<16;bits++) {
    for(let i=0;i<4;i++) next.parts[i+2].bit=!!(bits&(1<<i));
    const result=run(round(next));
    gates.forEach((id,i)=>assert.equal(result.parts[id].drive,Number((bits>>(2*i)&3)===3)));
  }
  removeParts(next,[copies[0]]);
  assert.equal(round(next).wires.length,2);
  assert.equal(next.groups.length,2);
});

test("UX-04 copies keep relative positions and internal wires only, rotate and move together",()=>{
  const doc=examples.led();
  const bundle=extract(doc,["R1","D1"]);
  assert.equal(bundle.wires.length,1);
  const ids=insert(doc,bundle,0,320);
  assert.deepEqual(ids,["R2","D2"]);
  assert.deepEqual(doc.wires.at(-1),{id:"W6",a:"R2:1",b:"D2:0"});
  const before=structuredClone(doc);
  for(let i=0;i<4;i++) rotateParts(doc,ids);
  assert.deepEqual(doc,before);
  moveParts(doc,ids,16,-32);
  assert.equal(doc.parts.at(-1).x,before.parts.at(-1).x+16);
  assert.deepEqual(round(doc),doc);
});

test("LAB-02 malformed chip trees and hidden external connections fail file validation",()=>{
  const original=examples.mixed();
  packageParts(original,["R1","U1"],"칩");
  for(const edit of [
    g=>g.members.push(g.id),g=>g.members.push("R1"),g=>g.ports.pop(),
    g=>g.ports[0].pin="R2:0",g=>g.ports[0].role="bad",g=>g.id="U1",
  ]) {
    const doc=structuredClone(original);
    edit(doc.groups[0]);assert.throws(()=>round(doc));
  }
});

test("LAB-02 a pasted resistor and LED stay open until both external ends are wired",()=>{
  const doc=examples.mixed();
  const initial=run(doc);
  insert(doc,extract(doc,["R2","D1"]),-160,160);
  const copy=run(doc);
  assert.equal(copy.parts.D2.amps,"0");
  assert.equal(copy.parts.R3.amps,"0");
  assert.deepEqual(copy.parts.D1,initial.parts.D1);
  doc.wires.push({id:"W10",a:"R3:0",b:"V1:0"},{id:"W11",a:"D2:1",b:"GND1:0"});
  assert.ok(Math.abs(Number(run(doc).parts.D2.amps)-3/340)<1e-12);
});

test("LAB-02 two internal leads sharing an outside node become one port and unpack losslessly",()=>{
  const doc=examples.logic();
  doc.wires[1].a="IN1:0";
  const original=round(doc);
  const chip=packageParts(doc,["U1"],"두 입력을 묶은 AND");
  assert.equal(chip.ports.length,2);
  const reopened=round(doc);
  const copy=examples.blank();
  const [id]=insert(copy,extract(doc,[chip.id]),0,0);
  assert.equal(round(copy).wires.length,1);
  unpack(copy,id);
  assert.equal(round(copy).wires.length,1);
  unpack(reopened,chip.id);
  assert.deepEqual(reopened,original);
});

test("LAB-02 outer face and embedded switches survive reuse without coupling their state",()=>{
  const doc=examples.led();
  doc.face=["SW1","D1"];
  const group=packageParts(doc,doc.parts.map(p=>p.id),"램프");
  const both=examples.blank();
  const template=extract(doc,[group.id]);
  insert(both,template,0,0);insert(both,template,0,448);
  assert.deepEqual(round(both).face,["SW1","D1","SW2","D2"]);
  both.parts.find(p=>p.id==="SW2").bit=false;
  const m=run(round(both));
  assert.ok(Number(m.parts.D1.amps)>.008);
  assert.equal(m.parts.D2.amps,"0");
  removeParts(both,[both.groups[0].id]);
  assert.deepEqual(round(both).face,["SW2","D2"]);
  both.face.push("R2");
  assert.throws(()=>round(both));
});

test("LAB-02 selected logic terminals name the connected chip pins and stay outside copies",()=>{
  const doc=examples.logic();
  const io=doc.parts.filter(p=>p.type!=="and");
  io[0].caption=" 시작 ";io[1].caption="B";io[2].caption="결과 <1>";
  doc.wires.reverse();
  const initial=run(doc);
  const {ports}=preview(doc,["U1"],io);
  const chip=packageParts(doc,["U1"],"조건",ports);
  assert.deepEqual(chip.ports,[
    {pin:"U1:1",name:"B",role:"입력"},
    {pin:"U1:0",name:"시작",role:"입력"},
    {pin:"U1:2",name:"결과 <1>",role:"출력"},
  ]);
  assert.deepEqual(run(round(doc)),initial);
  assert.deepEqual(round(extract(doc,[chip.id])).parts.map(p=>p.type),["and"]);
  assert.deepEqual(round(doc).groups[0].ports,chip.ports);
  unpack(doc,chip.id);
  assert.equal(round(doc).parts.at(-1).caption,"결과 <1>");
  assert.equal(preview(doc,["U1"]).ports.find(p=>p.pin==="U1:0").name,"IN2");
});

test("LAB-02 I/O tags follow branches, preserve automatic names and ignore disconnected markers",()=>{
  const doc=examples.logic();
  doc.parts[0].caption="IN2";
  doc.parts[1].caption="  ";
  const branch=make("junction","J1",-112,-80);
  const extra=make("probe","OUT2",192,112,{caption:"미연결"});
  doc.parts.push(branch,extra);
  doc.wires[0].a="J1:0";
  doc.wires.push({id:"W4",a:"IN1:0",b:"J1:0"});
  const {ports}=preview(doc,["U1"],[doc.parts[0],doc.parts[1],extra]);
  assert.deepEqual(ports.map(p=>p.name),["IN2","IN","OUT"]);
  doc.parts[0].caption="IN";
  assert.deepEqual(preview(doc,["U1"],[doc.parts[0]]).ports.map(p=>p.name),["IN","IN2","OUT"]);
  doc.wires[1].a="J1:0";
  const shared=preview(doc,["U1"],[doc.parts[0]]).ports;
  assert.equal(shared.length,2);
  assert.deepEqual(shared[0].taps,["U1:0","U1:1"]);
  assert.equal(shared[0].name,"IN");
});

test("LAB-02 selected input and output define direction on a passive chip",()=>{
  const doc=examples.logic();
  doc.parts[2]=make("resistor","R1",0,0);
  doc.wires=[{id:"W1",a:"OUT1:0",b:"R1:1"},{id:"W2",a:"R1:0",b:"IN1:0"}];
  const {ports}=preview(doc,["R1"],[doc.parts[0],doc.parts[3]]);
  assert.deepEqual(ports.map(p=>[p.pin,p.role]),[["R1:0","입력"],["R1:1","출력"]]);
});
