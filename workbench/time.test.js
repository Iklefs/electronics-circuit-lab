import test from "node:test";
import assert from "node:assert/strict";
import {createSimulation} from "../simulation/index.js";
import {examples, netlist, restore} from "./circuit.js";
import {Trace,indexAt} from "./trace.js";
import {createRunner} from "./runner.js";

test("SIM-01 RC editor values and initial voltage survive file round trips",()=>{
  for(const initial of ["0","2"]) {
    const doc=examples.rc();
    doc.parts.find(p=>p.id==="C1").initial=initial;
    const copy=restore(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(copy,doc);
    const sim=createSimulation(netlist(copy,"rc").model);
    sim.advanceTo("50000000");
    sim.advanceTo("100000000");
    assert.ok(Math.abs(Number(sim.current.parts.C1.volts)-(initial==="0"?3.161:3.896))<0.01);
  }
});

test("SIM-03 pulse frequency, high and low remain exact through editor and solver",()=>{
  for(const [value,half] of [["0.01","50000000000"],["1 k","500000"]]) {
    const doc=examples.pulse();
    Object.assign(doc.parts[0],{value,low:"−2",high:"3.30"});
    const copy=restore(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(copy,doc);
    const sim=createSimulation(netlist(copy,"pulse").model);
    assert.equal(sim.current.parts.P1.volts,"3.3");
    assert.equal(sim.advanceTo(half)[0].parts.P1.volts,"-2");
  }
});


test("SIM-04 trace preserves all 1200 edges at 10 Hz for different display intervals",()=>{
  const doc=examples.pulse();
  for(const interval of [40,160]) {
    const {model,nets}=netlist(doc,"pulse");
    const sim=createSimulation(model);
    const trace=new Trace(sim.current,doc.parts);
    for(let ms=interval;ms<=60000;ms+=interval) {
      for(const sample of sim.samplesUntil(String(ms*1e6))) trace.append(sample);
    }
    const signal=trace.signal(doc.parts[0],nets);
    assert.equal(signal.edges,1200);
    assert.equal(signal.times.length,1201);
    signal.times.forEach((at,i)=>{
      assert.equal(at,i*50000000);
      assert.equal(signal.volts(i),i%2?"0":"5");
    });
    assert.equal(indexAt(signal.times,49999999),0);
    assert.equal(trace.read(50000000).parts.P1.volts,"0");
    assert.equal(trace.read(100000000).parts.P1.volts,"5");
    assert.equal(trace.read(150000000).parts.P1.volts,"0");
    const probe=trace.signal(doc.parts.at(-1),nets);
    assert.equal(probe.volts(indexAt(probe.times,150000000)),"0");
  }
});

test("SIM-04 streaming accepts only samples for the active circuit and acknowledges pause",()=>{
  const workers=[],received=[];
  class FakeWorker {
    constructor(){workers.push(this);}
    postMessage(msg){this.message=msg;}
    terminate(){this.closed=true;}
    send(type,revision){this.onmessage({data:{type,revision,frame:revision,frames:[revision],targetNs:"50"}});}
  }
  const runner=createRunner(FakeWorker,f=>received.push(f),frames=>{received.push(...frames);return true;},t=>received.push(t));
  runner.run({revision:"a"});
  workers[0].send("ready","a");
  runner.advance(50,[]);
  workers[0].send("samples","a");
  assert.deepEqual(workers[0].message,{type:"ack",pause:true});
  runner.run({revision:"b"});
  workers[0].send("samples","a");
  workers[0].send("complete","a");
  workers[1].send("ready","b");
  runner.advance(50,[]);
  workers[1].send("samples","a");
  workers[1].send("samples","b");
  workers[1].send("complete","b");
  assert.deepEqual(received,["a","a","b","b",50]);
});

test("SIM-01 invalid capacitance and pulse resolution are diagnosed with a part ID",()=>{
  const rc=examples.rc(),pulse=examples.pulse();
  rc.parts.find(p=>p.id==="C1").value="0";
  pulse.parts[0].value="0";
  assert.throws(()=>createSimulation(netlist(rc,"r").model),{code:"ZERO_CAPACITANCE",part:"C1"});
  assert.throws(()=>createSimulation(netlist(pulse,"p").model),{code:"PULSE_RESOLUTION",part:"P1"});
  pulse.parts[0].high="1e-";
  assert.throws(()=>restore(pulse));
});
