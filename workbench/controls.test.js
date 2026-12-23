import test from "node:test";
import assert from "node:assert/strict";
import {createSimulation} from "../simulation/index.js";
import {examples,netlist,restore} from "./circuit.js";
import {packageParts,project} from "./modules.js";
import {layout} from "./viewport.js";
import {draw,wireSignals,potential,levelOf} from "./draw.js";

test("wire colors use exact logic thresholds and require a common reference",()=>{
  const volts=["1.5","1.500000000000000001","3.499999999999999999","3.5","5"];
  const nodes={g:{ref:"g",volts:"0"}},nets=new Map([["reference","g"]]);
  const wires=volts.map((v,i)=>{
    nodes[i]={ref:i===4?"floating":"g",volts:v};
    nets.set("P"+i,i);
    return {wire:{a:"P"+i}};
  });
  assert.equal(wireSignals(wires,{nodes},nets),"0XX1X");
  assert.equal(wireSignals(wires,null,nets),"");
});

test("momentary button inside a chip updates both sides of its output wire",()=>{
  const doc=examples.button();
  packageParts(doc,["PB1"],"button");
  const wires=layout(project(doc)).windowAt({x:0,y:0,k:1},900,600).wires;
  for(const down of [false,true,false]) {
    const {model,nets}=netlist(doc,"1",new Set(down?["PB1"]:[]));
    const frame=createSimulation(model).current;
    assert.equal(wireSignals(wires,frame,nets),down?"11100":"10000");
  }
});

test("overview batches wires by logical state and can return to neutral",()=>{
  const doc=examples.divider(),{model,nets}=netlist(doc,"1");
  const frame=createSimulation(model).current;
  const scene=layout(doc).windowAt({x:0,y:0,k:.1},500,500);
  const signals=wireSignals(scene.wires,frame,nets);
  assert.equal(signals,"1XX00");
  const colored=draw(scene,null,frame,nets,null,undefined,undefined,signals);
  for(const s of ["1","0","X"]) assert.ok(colored.wires.includes('data-signal="'+s+'"'));
  assert.doesNotMatch(draw(scene,null).wires,/data-signal/);
});

function measure(doc,down=false) {
  const {model,nets}=netlist(doc,"1",new Set(down?["PB1"]:[]));
  const frame=createSimulation(model).current;
  return {current:Number(frame.parts.D1.amps),volts:Number(potential(frame,nets,"VM1:0")),
    tone:levelOf(potential(frame,nets,"BZ1:0"))};
}
test("PART-01 momentary contact powers both outputs without modifying the design",()=>{
  const doc=examples.light(), original=structuredClone(doc);
  assert.deepEqual(measure(doc),{current:0,volts:0,tone:"0"});
  const active=measure(doc,true);
  assert.equal(active.tone,"1");
  assert.ok(Math.abs(active.current-3/340)<1e-9);
  assert.ok(Math.abs(active.volts-(2+10*active.current))<1e-8);
  assert.deepEqual(doc,original);
  assert.equal(measure(doc).current,0);
});
test("PART-01 dial and illumination change the operating point and round trip",()=>{
  const doc=examples.light();
  const dial=doc.parts.find(p=>p.type==="dial"), light=doc.parts.find(p=>p.type==="light");
  dial.setting=100;
  assert.ok(Math.abs(measure(doc,true).current-3/1340)<1e-9);
  light.setting=0;
  assert.ok(Math.abs(measure(doc,true).current-3/11340)<1e-9);
  assert.deepEqual(restore(JSON.parse(JSON.stringify(doc))),doc);
  for(const bad of [-1,101,0.4,null,"50",undefined]) {
    dial.setting=bad;
    assert.throws(()=>restore(doc));
  }
});
