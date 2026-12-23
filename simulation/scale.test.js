import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSimulation, partAt, voltage } from "./index.js";

const rail = { id: "s", type: "dc", p: "v", n: "g", value: "5 V" };
const input = { ...rail, id: "a", p: "a", value: "0" };
const gate = (id, type, inputs, out) => ({ id, type, inputs, out, gnd: "g", vcc: "v" });
const doc = (...parts) => ({ schema: 1, revision: "scale", ground: "g", parts: [rail, input, ...parts],
  events: ["5", "0", "5", "0"].map((value, order) => ({ id: "a", value, order, atNs: String(order + 1) })) });

function chain(length) {
  return doc(...Array.from({ length }, (_, i) => gate("U" + i, "not",
    [i ? "n" + (i - 1) : "a"], "n" + i)).reverse());
}

function compareRuns(circuit) {
  const ref = createSimulation(circuit, { optimize: false });
  const sim = createSimulation(circuit);
  assert.deepEqual(sim.current, ref.current);
  assert.deepEqual(sim.advanceTo("4"), ref.advanceTo("4"));
  return sim;
}

test("PERF-02 unloaded gates in reverse document order match the electrical solver", () => {
  const sim = compareRuns(chain(32));
  assert.equal(sim.stats.directGates, 32);
  assert.equal(sim.stats.reusedFrames, 3);
});

test("PERF-02 keep loaded, feedback and multiple drivers in the electrical network", () => {
  const c = doc(
    gate("U", "buf", ["a"], "o"),
    { id: "R", type: "resistor", p: "o", n: "g", value: "1 kΩ" },
    gate("L", "not", ["o"], "l"),
    gate("U1", "not", ["f"], "f"),
    gate("A", "buf", ["v"], "bus"),
    gate("B", "buf", ["g"], "bus"),
    gate("D", "buf", ["bus"], "d"));
  const sim = compareRuns(c);
  assert.equal(sim.stats.directGates, 2);
  assert.equal(sim.stats.reusedFrames, 0);
  assert.equal(sim.current.parts.D.drive, "X");
  assert.equal(sim.current.parts.U1.drive, "X");
});

test("PERF-02 Z, ambiguous inputs, unconnected pins and repeated fanout match", () => {
  const c = doc(gate("T", "tri", ["v", "a"], "bus"),
    gate("A", "and", ["bus", "bus"], "a1"), gate("B", "xor", ["a1", "a1"], "b"),
    gate("C", "or", ["b", "floating"], "out"));
  const s = compareRuns(c);
  assert.equal(s.stats.directGates, 4);
  assert.equal(s.current.parts.A.inputs[0].reason, "no-reference");
});

test("PERF-02 cached readings are isolated from consumers, changes, and other runs", () => {
  const c = doc(gate("U", "and", ["v", "a"], "o"));
  const a = createSimulation(c);
  const frame = a.advanceTo("1")[0];
  frame.parts.U.inputs[0].volts = "invalid";
  const trace = a.advanceTo("4");
  assert.equal(trace[1].parts.U.inputs[0].volts, "5");
  assert.deepEqual(trace.map(f => f.atNs), ["2", "3", "4"]);
  for (const [type, bit] of [["and",0], ["or",1], ["and",0]]) {
    c.parts[2].type = type;
    const s = createSimulation(c);
    assert.equal(s.current.parts.U.drive, bit);
    assert.equal(s.stats.reusedFrames, 0);
  }
});

const bank = () => JSON.parse(readFileSync(new URL("./examples/repeat.json", import.meta.url)));
test("SCALE-01 10^24 virtual modules, exact positions and last-instance edit survive replay", () => {
  const c = bank();
  const sim = createSimulation(c);
  const count = 10n ** 24n;
  const positions = [0n, count - 2n, count - 1n];
  const frames = [sim.current, ...sim.advanceTo("1000000")];
  const saved = JSON.stringify(sim.document);
  assert.equal(saved, JSON.stringify(c));
  const restored = createSimulation(JSON.parse(saved));
  assert.deepEqual([restored.current, ...restored.advanceTo("1000000")], frames);
  for (const [i, frame] of frames.entries()) {
    assert.equal(frame.repeats.bank.count, String(count));
    assert.equal(Object.keys(frame.parts).length, 4);
    const bits = positions.map(n => partAt(frame, "bank/" + n + "/U").drive);
    assert.deepEqual(bits, i ? [0, 0, 1] : [1, 1, 0]);
    for (const [j, n] of positions.entries()) {
      assert.equal(voltage(frame, "bank/" + n + "/OUT", "g"), String(5 * bits[j]));
    }
    assert.equal(voltage(frame, "bank/" + count + "/OUT", "g"), null);
    assert.equal(partAt(frame, "bank/01/U"), undefined);
  }
});

test("SCALE-01 default instance skips edits, externally loaded outputs stay independent", () => {
  const c = bank();
  const group = c.parts[2];
  group.count = "4";
  group.overrides = [
    {index:"0", pins: { OUT:"loaded" }},
    {index:"2", pins: { IN:"v" }},
    {index:"3", model:"buffer"},
  ];
  c.parts.push({id: "r", type: "resistor", p: "loaded", n: "g", value: "1000"});
  const s = createSimulation(c);
  const flat = structuredClone(c);
  flat.parts.splice(2, 1, ...["loaded", "out1", "out2", "out3"].map((out,i) =>
    gate("T" + i, i === 3 ? "buf" : "not", [i === 2 ? "v" : "a"], out)));
  const r = createSimulation(flat, {optimize:false});
  const reference = [r.current, ...r.advanceTo("1000000")];
  for (const [i, f] of [s.current, ...s.advanceTo("1000000")].entries()) {
    assert.equal(f.repeats.bank.representative, "1");
    for (let j = 0; j < 4; ++j) {
      assert.deepEqual(partAt(f, "bank/" + j + "/U"), reference[i].parts["T"+j]);
    }
    assert.deepEqual(f.parts.r, reference[i].parts.r);
    assert.deepEqual(f.parts.s, reference[i].parts.s);
  }
});

test("SCALE-01 reject unsafe shared loads, ambiguous indices and recursive groups", () => {
  for (const count of [0, "0", "01", "1.2", "-1", 1e24, "1e24"]) {
    const c = bank();
    c.parts[2].count = count;
    assert.throws(() => createSimulation(c), {code:"INVALID_REPEAT_COUNT"});
  }
  for (const index of ["1000000000000000000000000","-1","0.1",3,"999999999999999999999999"]) {
    const c = bank();
    c.parts[2].overrides.push({index});
    assert.throws(() => createSimulation(c), {code:"INVALID_REPEAT_INDEX"});
  }
  const c = bank();
  c.parts[2].pins.OUT = "shared";
  assert.throws(() => createSimulation(c), {code:"UNSAFE_REPEAT"});
  const d = bank();
  d.chips[0].parts.push({type:"resistor", id:"r", p:"OUT", n:"GND", value:"1000"});
  assert.throws(() => createSimulation(d), {code:"UNSAFE_REPEAT"});
  const e = bank();
  e.chips[0].parts = [e.parts[2]];
  assert.throws(() => createSimulation(e), {code:"NESTED_REPEAT"});
});

function ladder(size, initial) {
  const c = doc();
  c.events = [{ atNs: "325000", order: 0, id: "s", value: "4" }];
  for (let i = 0; i < size; ++i) {
    c.parts.push({ id: "R" + i, type: "resistor", p: i ? "n" + (i - 1) : "v", n: "n" + i, value: "1 kΩ" },
      { id: "C" + i, type: "capacitor", p: "n" + i, n: "g", value: "1 µF", initial });
  }
  return c;
}

test("PERF-02 RC factor reuse preserves all samples including sub-step edges and initial state", () => {
  for (const initial of ["0 V", "2 V"]) {
    const c = ladder(12, initial);
    const ref = createSimulation(c, {optimize:false});
    const sim = createSimulation(c);
    assert.deepEqual(sim.current, ref.current);
    assert.deepEqual(sim.advanceTo("2500000"), ref.advanceTo("2500000"));
    assert.equal(sim.stats.reusedFrames, 0);
    assert.equal(ref.stats.reusedFactors, 0);
    assert.ok(sim.stats.reusedFactors > 0);
  }
});

test("PERF-02 switching a branch invalidates linearity assumptions, without stale charge", () => {
  const c = ladder(5, "1 V");
  c.parts.push({ id:"switch",type:"switch",p:"v",n:"shunt",closed:false },
    { id:"load",type:"resistor", p:"shunt",n:"n4", value:"100 Ω" });
  c.events.push({ id:"switch",atNs:"700000",order:1,value:true });
  const sim = createSimulation(c);
  const ref = createSimulation(c,{optimize:false});
  assert.deepEqual(sim.advanceTo("2000000"),ref.advanceTo("2000000"));
  assert.equal(sim.stats.reusedFactors, 0);
});

test("SCALE-01 selected channels keep all pulse edges, including virtual addresses", () => {
  const c = bank();
  c.parts[1] = { id:"a", type:"pulse", p:"a", n:"g", high:"5", low:"0", frequency:"10 Hz" };
  c.events = [];
  const observe = {parts:["bank/42/U"],nodes:["bank/42/OUT", "g"]};
  const sim = createSimulation(c, {observe});
  const reference = createSimulation(c, {optimize:false});
  const full = [reference.current, ...reference.advanceTo("160000000")];
  const trace = [sim.current, ...sim.advanceTo("160000000")];
  assert.deepEqual(trace.map(f => f.atNs), ["0","50000000","100000000","150000000"]);
  trace.forEach((f, i) => {
    assert.equal(f.partial, true);
    assert.deepEqual(Object.keys(f.parts), observe.parts);
    assert.deepEqual(Object.keys(f.nodes), observe.nodes);
    assert.deepEqual(f.parts["bank/42/U"], partAt(full[i],"bank/42/U"));
    assert.equal(voltage(f,"bank/42/OUT","g"), voltage(full[i],"bank/42/OUT","g"));
  });
  assert.throws(() => createSimulation(c, {observe:{parts:["bank/42/typo"]}}), {code:"INVALID_PROBE"});
  assert.throws(() => createSimulation(c, {observe:{nodes:["unknown"]}}), {code:"INVALID_PROBE"});
  assert.deepEqual(sim.document,c);
});

test("PERF-02 an unchanged RC step may repeat only until the next pulse or input",()=>{
  const circuit={schema:1,revision:"steady",ground:"g",parts:[
    rail,{id:"r",type:"resistor",p:"v",n:"mid",value:"1 kΩ"},
    {id:"c",type:"capacitor",p:"mid",n:"g",value:"100 µF",initial:"5 V"},
    {id:"p",type:"pulse",p:"out",n:"g",frequency:"400 Hz",high:"5 V",low:"0 V"},
  ],events:[{id:"s",atNs:"2360000",order:0,value:"0 V"}]};
  const sim=createSimulation(circuit);
  const reference=createSimulation(circuit,{optimize:false});
  assert.deepEqual(sim.advanceTo("5000000"),reference.advanceTo("5000000"));
  assert.ok(sim.stats.reusedFrames>0);
  assert.ok(Number(sim.current.parts.c.volts)<5);
});
