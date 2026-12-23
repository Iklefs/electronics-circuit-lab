import test from "node:test";
import assert from "node:assert/strict";
import {createSimulation} from "../simulation/index.js";
import {examples,netlist,restore} from "./circuit.js";
import {potential,levelOf} from "./draw.js";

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
