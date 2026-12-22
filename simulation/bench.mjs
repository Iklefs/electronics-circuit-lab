import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cpus, platform, totalmem } from "node:os";
import { createSimulation } from "./index.js";

const dc = { id: "s", type: "dc", p: "v", n: "g", value: "5" };
const doc = parts => ({ schema: 1, revision: "bench", ground: "g", parts: [dc, ...parts] });

function sequence(n) {
  return doc(Array.from({ length: n }, (_, i) => ({
    type: "not", id: "U" + i, vcc: "v", gnd: "g", out: "n" + i,
    inputs: [i ? "n" + (i - 1) : "v"],
  })));
}

function ladder(n) {
  const circuit = doc([]);
  for (let i = 0; i < n; i++) {
    circuit.parts.push(
      { type: "resistor", id: "r"+i, p: i ? "n"+(i-1) : "v", n: "n"+i, value: "1 kΩ" },
      { type: "capacitor", id: "c"+i, p: "n"+i, n: "g", value: "1 µF" },
    );
  }
  return circuit;
}

function button() {
  const c = JSON.parse(readFileSync(new URL("./examples/button.json", import.meta.url)));
  c.events = Array.from({length:100}, (_, i) => ({
    id: "SW1", value: i % 2 === 0, atNs: String((i + 1) * 1000000), order: i,
  }));
  return c;
}

function compare(name, circuit, end) {
  function run(optimize) {
    const start = performance.now();
    const sim = createSimulation(circuit, { optimize });
    const frames = [sim.current, ...sim.advanceTo(end)];
    return { frames, ms: performance.now() - start, stats: sim.stats };
  }
  const expected = run(false).frames;
  assert.deepEqual(run(true).frames, expected);
  const reference = [], optimized = [];
  let stats;
  for (let i = 0; i < 5; i++) {
    for (const enabled of i % 2 ? [true, false] : [false, true]) {
      const result = run(enabled);
      assert.deepEqual(result.frames, expected);
      (enabled ? optimized : reference).push(result.ms);
      if (enabled) stats = result.stats;
    }
  }
  const median = values => Number(values.sort((a,b) => a-b)[2].toFixed(2));
  console.log(name, { frames: expected.length, referenceMs: median(reference),
    optimizedMs: median(optimized), ...stats });
}

// Four levels of ten children around one XOR cell give 10,000 gates.
// The second input of each cell is high, so every cell inverts its input.
function nestedChain() {
  const ports = ["v", "g", "a", "z"];
  const chips = [{ id: "L0", ports, parts: [
    { id:"U", type:"xor", inputs:["a","v"], gnd:"g", vcc:"v", out:"z" },
  ] }];
  for (let level = 1; level <= 4; level++) {
    chips.push({ id: "L" + level, ports, parts: Array.from({length: 10}, (_, i) => ({
      id: "c" + i, type: "chip", model: "L" + (level - 1),
      pins: { v: "v", g: "g", a: i ? "n" + (i - 1) : "a", z: i === 9 ? "z" : "n" + i },
    })) });
  }
  const circuit = doc([
    { id: "clk", type: "pulse", frequency: "1 kHz", p: "a", n: "g", low: "0", high: "5" },
    { id: "top", type: "chip", model: "L4", pins: { a:"a", z:"z", v:"v", g:"g" } },
  ]);
  return { ...circuit, chips };
}

function verifyClocks() {
  const circuit = nestedChain();
  const first = "top/c0/c0/c0/c0/U", last = "top/c9/c9/c9/c9/U";
  const observe = { parts: [first, last], nodes: ["z"] };
  const t0 = performance.now();
  const sim = createSimulation(circuit, { observe });
  const t1 = performance.now();
  const restored = createSimulation(JSON.parse(JSON.stringify(sim.document)), { observe });
  assert.equal(sim.stats.directGates, 10000);
  assert.deepEqual(sim.current, restored.current);
  const trace = sim.samplesUntil("10000000000");
  const start = performance.now();
  for (let cycle = 1; cycle <= 10000; cycle++) {
    const pair = restored.advanceTo(String(cycle * 1000000));
    assert.equal(pair.length, 2);
    for (const [bit, frame] of pair.entries()) {
      assert.deepEqual(trace.next().value, frame);
      assert.equal(frame.atNs, String((2 * cycle - 1 + bit) * 500000));
      assert.equal(frame.parts[first].drive, 1 - bit);
      assert.equal(frame.parts[last].drive, bit);
      assert.equal(frame.nodes.z.volts, String(bit * 5));
    }
  }
  assert.ok(trace.next().done);
  console.log("10,000 XOR × 10,000 clocks", { edges: 20000,
    loadMs: Math.round(t1 - t0), replayAndComparisonMs: Math.round(performance.now() - start),
    ...sim.stats });
}

console.log(process.version, platform(), cpus()[0].model, Math.round(totalmem()/2**20), "MiB");
compare("button × 100", button(), "100000000");
compare("NOT × 160", sequence(160), "0");
compare("RC × 100", ladder(100), "12500000");
verifyClocks();

// The same two clock levels must produce different data over time. Verify
// the stored values on every edge against an independent arithmetic result.
function verifyStorage() {
  const doc = JSON.parse(readFileSync(new URL("./examples/accumulator.json", import.meta.url)));
  const observe = { parts: ["ACC", "RAM", "C", "CLK"] };
  const sim = createSimulation(doc, {observe});
  const copy = createSimulation(JSON.parse(JSON.stringify(sim.document)), {observe});
  const trace = sim.samplesUntil("10000000000");
  const start = performance.now();
  for (let i = 1; i <= 10000; i++) {
    const frames = copy.stepClock("CLK");
    assert.equal(frames.length, 2);
    const expected = ((i + 3) % 16).toString(2).padStart(4, "0");
    for (const frame of frames) {
      assert.deepEqual(trace.next().value, frame);
      assert.equal(frame.parts.ACC.value, expected);
      assert.equal(frame.parts.ACC.edges, String(i));
      assert.equal(frame.parts.C.value, expected === "0000" ? "1" : "0");
      assert.equal(frame.parts.RAM.value, expected);
      assert.equal(sim.readMemory("RAM", "0"), expected);
    }
    assert.equal(frames[1].parts.CLK.cycles, String(i));
  }
  assert.ok(trace.next().done);
  assert.equal(sim.stats.reusedFrames, 0);
  console.log("4-bit accumulator × 10,000 clocks", {
    edges: 20000, replayAndComparisonMs: Math.round(performance.now() - start), ...sim.stats,
  });
}

verifyStorage();
