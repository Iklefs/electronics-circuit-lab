import {validView,openWorkspace} from "./workspace.js";
import {historyEntry,historyDocument} from "./history.js";
import {FrameTrace,Trace,indexAt} from "./trace.js";
import {rowIndex,bankPath} from "./bank.js";
import {resolvePath} from "../simulation/repeat.js";
import test from "node:test";
import assert from "node:assert/strict";
import {examples, make, netlist, restore} from "./circuit.js";
import {layout} from "./viewport.js";
import {draw} from "./draw.js";
import {createSimulation,partAt} from "../simulation/index.js";

test("SCALE-01 off-screen ends keep crossing wires and connected terminal state",()=>{
  const doc=examples.blank();
  doc.parts=[make("resistor","R1",-8000,0),make("resistor","R2",8000,0),make("resistor","R3",0,8000)];
  doc.wires=[{id:"W1",a:"R1:1",b:"R2:0"},{id:"W2",a:"R2:1",b:"R3:1"}];
  const board=layout(doc);
  const overview=board.windowAt({x:0,y:0,k:.01},600,400);
  assert.equal(draw(overview,"R1").parts.length,0);
  const center=board.windowAt({x:0,y:0,k:1},600,400);
  assert.equal(center.visible.length,0);
  assert.deepEqual(center.wires.map(w=>w.wire.id),["W1"]);
  const right=board.windowAt({x:8000,y:0,k:1},600,400);
  assert.equal(right.visible.length,1);
  assert.ok(right.linked.has("R2:0"));
  doc.parts[0].x=7408;
  board.move(doc.parts[0]);
  assert.equal(board.endpoints.get("R1:1").x,7472);
  assert.equal(board.windowAt({x:0,y:0,k:1},600,400).wires.length,0);
});

test("SCALE-01 shared NOT definition, private last buffer and exact decimal positions",()=>{
  const doc=examples.repeat();
  const copy=restore(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(copy,doc);
  const bank=copy.parts.find(p=>p.type==="repeat");
  const last=BigInt(bank.count)-1n;
  assert.equal(last,999999999999999999999999n);
  for(const bit of [false,true]) {
    copy.parts[0].bit=bit;
    const {model}=netlist(copy,"bank");
    const frame=createSimulation(model).current;
    assert.equal(Object.keys(frame.parts).length,4);
    const levels=[0n,last-1n,last].map(i=>partAt(frame,`B1/${i}/U`).drive);
    assert.deepEqual(levels,bit?[0,0,1]:[1,1,0]);
  }
  for(const count of ["01","0",1e24,"1e24","2"]) {
    bank.count=count;
    assert.throws(()=>restore(copy));
  }
});

test("SCALE-01 exact item and wire counts around the former limits survive the editor and solve",()=>{
  for(const [type,n] of [["resistor",30],["not",48],["resistor",256]]) {
    for(const delta of [-1,0,1]) {
      const doc=examples.blank(),logic=type==="not";
      const source=make(logic?"input":"dc",logic?"IN1":"V1",-1000000,0);
      doc.parts.push(source);
      const link=(a,b)=>doc.wires.push({id:"W"+(doc.wires.length+1),a,b});
      const ref=logic?"U":"R";
      const count=n+delta;
      for(let i=1;i<count;i++) {
        const item=make(type,ref+i,i*192,0);
        doc.parts.push(item);
        link(source.id+":0",item.id+":0");
        if(!logic) link(source.id+":1",item.id+":1");
      }
      for(let i=1;doc.wires.length<2*n+delta;i++) {
        for(let j=i+1;j<count && doc.wires.length<2*n+delta;j++) link(ref+i+":0",ref+j+":0");
      }
      const copy=restore(JSON.parse(JSON.stringify(doc)));
      assert.deepEqual(copy,doc);
      assert.equal(copy.parts.length,count);
      assert.equal(copy.wires.length,2*n+delta);
      const frame=createSimulation(netlist(copy,"limits").model).current;
      for(let i=1;i<count;i++) assert.equal(frame.parts[ref+i].volts,"5");
    }
  }
});

test("SCALE-01 33 distinct chip definitions and instances retain port wiring through engine export",()=>{
  const doc=examples.repeat();
  const {model}=netlist(doc,"chips");
  model.parts=model.parts.filter(p=>p.type!=="repeat");
  const [inverter,buffer]=model.chips;
  model.chips=Array.from({length:33},(_,i)=>({...structuredClone(i%2?buffer:inverter),id:"chip"+i}));
  model.chips.forEach(({id},i)=>model.parts.push({id:"X"+i,type:"chip",model:id,
    pins:{a:"IN1:0",v:"rail",g:"g",z:"out"+i}}));
  const sim=createSimulation(model);
  const copy=JSON.parse(JSON.stringify(sim.document));
  assert.deepEqual(copy,model);
  const frame=createSimulation(copy).current;
  assert.deepEqual(frame,sim.current);
  for(let i=0;i<33;i++) assert.equal(frame.parts["X"+i+"/U"].drive,1-i%2);
});

test("SCALE-01 bank row numbers are exact, position changes use the correct recorded channel",()=>{
  const doc=examples.repeat(),bank=doc.parts[1];
  for(const invalid of ["0","01","1e2",1,"-1",bank.count+"0"]) assert.throws(()=>rowIndex(invalid,bank.count));
  doc.parts[0]=make("pulse","P1",-160,0);
  doc.wires[0].a="P1:0";
  const {model,nets}=netlist(doc,"repeat");
  const sim=createSimulation(model);
  const trace=new Trace(sim.current,doc.parts);
  trace.append(sim.advanceTo("50000000")[0]);
  for(const position of ["1",String(BigInt(bank.count)-1n),bank.count]) {
    const path=bankPath(bank,position);
    const id=resolvePath(trace.read(0),path);
    const signal=trace.signal({id},nets);
    assert.deepEqual(signal.times,[0,5e7]);
    for(const i of [0,1]) {
      const frame=trace.read(signal.times[i]);
      assert.equal(signal.volts(i),partAt(frame,path).volts);
      assert.equal(partAt(frame,path).drive,position===bank.count?1-i:i);
    }
  }
});

test("PERF-02 cached state stream matches every reference frame, including input changes and slot reuse",()=>{
  const doc=examples.logic();
  doc.parts[0]=make("pulse","P1",-160,0);
  doc.wires[0].a="P1:0";
  const {model,nets}=netlist(doc,"compare");
  const sim=createSimulation(model);
  const stream=sim.compactStream();
  const trace=new FrameTrace(sim.current,doc.parts);
  const ref=createSimulation(model,{optimize:false});
  const expected=[ref.current];
  let replacements=0;
  for(let i=1;i<=5;i++) {
    const events=i%2?[]:[{atNs:String(i*2e8-1),id:"IN2",value:i===2?"5 V":"0 V",order:i}];
    const end=String(i*2e8);
    expected.push(...ref.advanceTo(end,events));
    for(const packet of stream(end,events)) {
      if(packet.frame) replacements++;
      trace.append(packet);
    }
  }
  assert.ok(replacements>=3 && replacements<expected.length/2);
  const probe=trace.signal(doc.parts.at(-1),nets);
  for(const frame of expected) {
    const t=Number(frame.atNs);
    assert.deepEqual(trace.read(t),frame);
    assert.equal(probe.volts(indexAt(probe.times,t)),frame.parts.U1.volts);
  }
  assert.equal(trace.edges,20);
  assert.equal(createSimulation(netlist(examples.rc(),"rc").model).compactStream(),undefined);
});

test("SCALE-01 fixed trace window releases old samples without dropping the left boundary or cumulative count",()=>{
  const doc=examples.pulse();
  const {model,nets}=netlist(doc,"trace");
  for(const compact of [true,false]) {
    const sim=createSimulation(model);
    const trace=compact?new FrameTrace(sim.current,doc.parts):new Trace(sim.current,doc.parts);
    const stream=compact?sim.compactStream():sim.samplesUntil;
    for(const frame of stream("3000000000")) {
      trace.append(frame);
      trace.retain(125e6);
    }
    const signal=trace.signal(doc.parts[0],nets);
    assert.equal(signal.edges,60);
    assert.deepEqual(signal.times,[2850e6,2900e6,2950e6,3000e6]);
    assert.equal(trace.start,2875e6);
    assert.equal(trace.read(trace.start).parts.P1.volts,"0");
    trace.retain(Infinity);
    assert.equal(trace.start,2875e6);
  }
});

test("REL-01 large edit histories store only changed ranges, validate both directions after restart",()=>{
  const view={autoFit:false,camera:{x:0,y:0,k:.0005},selected:"B1",position:"1000000000000000000000000"};
  assert.ok(validView(view));
  assert.equal(validView({...view,position:"1e24"}),false);
  const records=new Map();
  const storage={getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value)};
  const doc=examples.blank();
  for(let i=1;i<=300;i++) doc.parts.push(make("resistor","R"+i,i*192,0));
  const first=structuredClone(doc);
  doc.parts[104].x+=16;
  const last=structuredClone(doc);
  last.parts.splice(30,1);
  last.wires.push({id:"W1",a:"R1:0",b:"R300:1"});
  const history={past:[historyEntry(doc,{doc:first})],future:[historyEntry(doc,{doc:last})]};
  assert.ok(JSON.stringify(history).length<600);
  const ws=openWorkspace(storage);
  ws.save(doc,null,history);
  const restored=openWorkspace(storage);
  assert.deepEqual(historyDocument(restored.current.doc,restored.history.past[0]),first);
  assert.deepEqual(historyDocument(restored.current.doc,restored.history.future[0]),last);
  const key=ws.current.key,record=JSON.parse(records.get(key));
  record.history.past[0].delta.parts.start=400;
  storage.setItem(key,JSON.stringify(record));
  const damaged=openWorkspace(storage);
  assert.ok(damaged.historyDamaged);
  assert.deepEqual(damaged.current.doc,doc);
  assert.deepEqual(damaged.history,{past:[],future:[]});
});
