import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSimulation, voltage } from "./index.js";

const example = () => JSON.parse(readFileSync(new URL("./examples/button.json", import.meta.url)));
const dc = (id, p, value, n = "g") => ({ id, type: "dc", p, n, value });
const r = (id, p, n, value = "1 kΩ") => ({ id, type: "resistor", p, n, value });
const gate = (type, inputs) => ({ id: "U", type, vcc: "v", gnd: "g", out: "o", inputs });
const rail = dc("s", "v", "5 V");
const doc = (...parts) => ({ schema: 1, revision: "a", ground: "g", parts });
const start = (...parts) => createSimulation(doc(...parts)).current;
function near(value, target, tolerance = 1e-12) {
  assert.notEqual(value, null);
  assert.ok(Math.abs(Number(value) - target) <= tolerance, value + " vs " + target);
}

test("SIM-01 series divider, local voltage and disconnected reference", () => {
  const s = start(rail, r("a", "v", "mid"), r("b", "mid", "g"), dc("separate", "x", "1 V", "y"));
  near(voltage(s, "mid", "g"), 2.5);
  near(s.parts.a.amps, 0.0025);
  near(s.parts.s.amps, -0.0025);
  near(voltage(s, "x", "y"), 1);
  assert.deepEqual(voltage(s, "mid", "x"), null);
  assert.deepEqual(voltage(s, "mid", "absent"), null);
});

test("SIM-01/04 RC follows the analytical solution regardless of display requests", () => {
  for (const initial of [0, 2]) {
    const circuit = doc(rail, r("a", "v", "mid"),
      { id: "C", type: "capacitor", p: "mid", n: "g", value: "100 µF", initial: initial + " V" });
    const sim = createSimulation(circuit);
    near(sim.current.parts.C.volts, initial);
    const first = sim.advanceTo("50000000");
    const second = sim.advanceTo("100000000");
    const one = createSimulation(circuit).advanceTo("100000000");
    assert.deepEqual(first.concat(second), one);
    near(sim.current.parts.C.volts, 5 - (5 - initial) / Math.E, 0.01);
  }
});

test("SIM-02 load, input thresholds and indeterminate driver", () => {
  for (const [v, drive] of [["1.5", 0], ["2.5", "X"], ["3.5", 1]]) {
    const s = start(rail, dc("input", "i", v), gate("buf", ["i"]), r("load", "o", "g"));
    assert.equal(s.parts.U.drive, drive);
    if (drive === "X") {
      assert.equal(s.parts.U.inputs[0].reason, "threshold");
      assert.equal(s.parts.U.volts, null);
      assert.equal(s.parts.load.amps, null);
    } else near(s.parts.U.volts, drive * 5 * 1000 / 1025);
  }
});

test("SIM-02 Z does not hide the pull-up voltage", () => {
  const s = start(rail, gate("tri", ["v", "g"]), r("up", "v", "o"));
  assert.equal(s.parts.U.drive, "Z");
  near(s.parts.U.volts, 5);
  near(s.parts.U.amps, 0);
});

test("SIM-02/LAB-02 the chip boundary adds neither delay nor loading", () => {
  const chip = example();
  const flat = example();
  flat.parts.splice(1, 1, r("R1", "vcc", "in", "10 kΩ"),
    { ...gate("not", ["in"]), id: "U1", vcc: "vcc", out: "out" });
  function trace(circuit, id) {
    const sim = createSimulation(circuit);
    return [sim.current, ...sim.advanceTo("20000000")].map(s =>
      [s.atNs, s.parts[id], s.parts.D1]);
  }
  const frames = trace(chip, "U2/U1");
  assert.deepEqual(frames, trace(flat, "U1"));
  assert.deepEqual(frames.map(f => f[1].drive), [0, 1, 0]);
  near(frames[1][2].amps, 3 / (25 + 330 + 10));
  chip.parts.find(p => p.id === "R2").value = "1 kΩ";
  const dim = trace(chip, "U2/U1")[1][2];
  near(dim.amps, 3 / 1035);
  assert.ok(+dim.relativeLight < +frames[1][2].relativeLight);
});

test("SIM-03 SI notation, extreme exponents, negative resistance and short", () => {
  for (const [v, resistance] of [["1e400 V", "1e403 Ω"], ["1e-400 V", "1e-397 Ω"],
    ["4.7 V", "4.7 kΩ"], ["4.7", "4.7e3 Ω"], ["4.7", "4700 Ω"]]) {
    const circuit = doc(dc("S", "v", v), r("R", "v", "g", resistance));
    const sim = createSimulation(JSON.parse(JSON.stringify(circuit)));
    near(sim.current.parts.R.amps, 0.001);
    assert.deepEqual(sim.document, circuit);
  }
  const negative = start(rail, r("a", "v", "g", "−1 kΩ"));
  near(negative.parts.a.amps, -0.005);
  near(negative.parts.a.watts, -0.025);
  const series = start(rail, r("a", "v", "m", "0 Ω"), r("b", "m", "g"));
  near(series.parts.a.amps, 0.005);
  near(series.parts.a.volts, 0);
  assert.throws(() => start(rail, r("a", "v", "g", "0 Ω")), { code: "VOLTAGE_CONFLICT" });
});

test("SIM-03 invalid text and units cannot silently become zero", () => {
  for (const value of ["1e-", "5 Ω", "", "NaN", "0xFF", "1e99999999999999999"]) {
    assert.throws(() => start(dc("S", "v", value)), { part: "S" });
  }
});

test("SIM-04 pulse edges are never sampled at frame time", () => {
  for (const [frequency, half] of [["10 Hz", 50000000], ["0.01 Hz", 50000000000], ["1 kHz", 500000]]) {
    const c = doc({ id: "p", type: "pulse", p: "v", n: "g", frequency, high: "5 V", low: "0 V" });
    const sim = createSimulation(c);
    const trace = [1, 2, 3, 4].flatMap(k => sim.advanceTo(String(k * half * 0.8)));
    assert.deepEqual(trace, createSimulation(c).advanceTo(String(half * 3.2)));
    assert.deepEqual(trace.map(s => [+s.atNs, +s.parts.p.volts]), [[half, 0], [2*half, 5], [3*half, 0]]);
  }
});

test("SIM-04 two XOR input events settle together independent of delivery order", () => {
  const c = doc(rail, dc("a", "a", "0"), dc("b", "b", "0"), gate("xor", ["a", "b"]));
  c.events = ["a", "b"].map((id, order) => ({ id, order, atNs: "7", value: "5 V" }));
  const s = createSimulation(c);
  const trace = s.advanceTo("10");
  assert.deepEqual(trace.map(f => f.parts.U.drive), [0]);
  c.events.reverse();
  assert.deepEqual(createSimulation(c).advanceTo("10"), trace);
});

test("REL-01 failed switch event leaves the last valid state intact", () => {
  const c = doc(rail, { id: "sw", type: "switch", p: "v", n: "g", closed: false });
  c.events = [{ id: "sw", order: 0, atNs: "1", value: true }];
  const sim = createSimulation(c);
  const before = sim.current;
  for (let i = 0; i < 2; i++) {
    assert.throws(() => sim.advanceTo("2"), { code: "VOLTAGE_CONFLICT", atNs: "1" });
    assert.deepEqual(sim.current, before);
  }
});

test("SCALE-01 long series circuit crosses legacy component and connection limits", () => {
  const parts = Array.from({length: 1000}, (_, i) =>
    r("r" + i, i ? "n" + i : "v", i === 999 ? "g" : "n" + (i + 1)));
  const s = start(rail, ...parts);
  near(s.parts.r999.amps, 5e-6);
  near(voltage(s, "n500", "g"), 2.5);
});

test("SIM-02 ratios that produce repeating conductances obey inclusive thresholds", () => {
  for (const [top, bottom, expected] of [["300", "700", 1], ["700", "300", 0],
    ["300.00000000000001", "700", "X"]]) {
    const s = start(rail, r("a", "v", "i", top), r("b", "i", "g", bottom), gate("buf", ["i"]));
    assert.equal(s.parts.U.drive, expected);
  }
});

test("SIM-02 series LEDs with an intermediate floating node can turn on together", () => {
  const led = { id: "D1", type: "led", p: "a", n: "m", forward: "2", resistance: "10", rating: "20 mA" };
  const circuit = doc(dc("s", "v", "0"), r("r", "v", "a"), led, { ...led, id: "D2", p: "m", n: "g" });
  circuit.events = [{ atNs: "5", order: 0, id: "s", value: "5" }];
  const sim = createSimulation(circuit);
  near(sim.current.parts.D1.amps, 0);
  const [s] = sim.advanceTo("5");
  near(s.parts.D1.amps, 1 / 1020);
  near(s.parts.D2.amps, 1 / 1020);
});

test("SIM-04 live batches can be recorded, replayed, and never applied retroactively", () => {
  const c = example();
  const events = c.events;
  c.events = [];
  const sim = createSimulation(c);
  const first = sim.advanceTo("10000000", events.slice(0,1));
  const last = sim.advanceTo("20000000", events.slice(1));
  assert.deepEqual(first.concat(last), createSimulation(example()).advanceTo("20000000"));
  assert.deepEqual(sim.document, example());
  assert.throws(() => sim.advanceTo("30000000", events), { code: "LATE_INPUT" });
  assert.deepEqual(sim.document, example());
});

test("REL-01 duplicate, malformed and late live events do not partly enter replay", () => {
  const c = example();
  const [press] = c.events;
  const sim = createSimulation(c);
  sim.advanceTo("5");
  assert.throws(() => sim.advanceTo("10", [press]), { code: "DUPLICATE_ORDER" });
  assert.throws(() => sim.advanceTo("10", [{...press, atNs: "6"}, {...press, value: 1}]),
    { code: "INVALID_EVENT" });
  assert.throws(() => sim.advanceTo("10", [{...press, atNs: "5"}]), { code: "LATE_INPUT" });
  assert.deepEqual(sim.document, c);
  const trace = sim.advanceTo("20000000", [{...press, atNs: "8"}]);
  assert.deepEqual(trace.map(s => s.atNs), ["8", "10000000", "20000000"]);
});

test("LAB-02 nested instances have independent internal nets and reject recursion", () => {
  const inner = { id: "divider", ports: ["p", "n"], parts: [r("a","p","m"), r("b","m","n")] };
  const outer = { id: "outer", ports: ["x", "y"],
    parts: [{ id: "d", type: "chip", model: "divider", pins: { p: "x", n: "y" } }] };
  const c = doc(rail, dc("s2", "v2", "12"),
    { id: "A", type: "chip", model: "outer", pins: { x: "v", y: "g" } },
    { id: "B", type: "chip", model: "outer", pins: { x: "v2", y: "g" } });
  c.chips = [outer, inner];
  const s = createSimulation(c).current;
  near(voltage(s, "A/d/m", "g"), 2.5);
  near(voltage(s, "B/d/m", "g"), 6);
  outer.parts = [c.parts[2]];
  assert.throws(() => createSimulation(c), {code:"INVALID_CHIP"});
});

test("SIM-04 input edges preserve capacitor voltage and precede the next integration", () => {
  const c = doc(dc("s", "v", "0"), r("r", "v", "m"),
    { id: "c", type: "capacitor", p: "m", n: "g", value: "100 uF" });
  c.events = [{ id: "s", atNs: "125000", order: 0, value: "5 V" }];
  const [edge, after] = createSimulation(c).advanceTo("250000");
  near(edge.parts.c.volts, 0);
  near(edge.parts.c.amps, 0.005);
  near(after.parts.c.volts, 5 * 0.000125 / 0.100125);
});

test("SIM-03/REL-01 circuit edits and frame mutations cannot change an active run", () => {
  const c = example();
  const sim = createSimulation(c);
  c.parts[0].value = "0";
  sim.document.events.length = 0;
  sim.current.parts.D1.amps = "1";
  near(sim.current.parts.D1.amps, 0);
  assert.deepEqual(sim.document, example());
  assert.equal(sim.advanceTo("10000000")[0].parts["U2/U1"].drive, 1);
});

test("SIM-02 two opposite drivers produce a measurable voltage and an uncertain input", () => {
  const s = start(rail, { ...gate("buf", ["v"]), id:"high" },
    { ...gate("buf", ["g"]), id:"low" }, { ...gate("not", ["o"]), out:"x" });
  near(voltage(s, "o", "g"), 2.5);
  near(s.parts.high.amps, 0.1);
  near(s.parts.low.amps, -0.1);
  assert.equal(s.parts.U.drive, "X");
});

test("SIM-02 load above LED rating remains measurable", () => {
  const c = example();
  c.parts.find(p => p.id === "R2").value = "5 Ω";
  const {D1} = createSimulation(c).advanceTo("10000000")[0].parts;
  near(D1.amps, 0.075);
  near(D1.relativeLight, 3.75);
  assert.equal(D1.overRating, true);
});

test("SIM-04 zero-delay oscillation after releasing an input is diagnosed, not committed", () => {
  const c = doc(rail, gate("not", ["o"]), { id:"sw", type:"switch", p:"o", n:"g", closed:true });
  c.events = [{ id:"sw", value:false, order:0, atNs:"1000" }];
  const sim = createSimulation(c);
  assert.throws(() => sim.advanceTo("1000"), {code:"NON_CONVERGENCE",atNs:"1000"});
  assert.equal(sim.current.atNs, "0");
  assert.equal(sim.current.parts.U.drive, 1);
});

test("SIM-04 long pulse run has no cumulative rounding drift", () => {
  const c = doc({ id: "p", type: "pulse", p: "v", n: "g", frequency: "3 Hz", high: "5 V", low: "0 V" });
  const frames = createSimulation(c).advanceTo("60000000000");
  assert.equal(frames.length, 360);
  frames.forEach((s, i) => assert.equal(+s.atNs, Math.round((i + 1) * 1e9 / 6)));
});

test("PERF-01 static circuits publish no new samples while idle", () => {
  const sim = createSimulation(doc(rail, r("a", "v", "m"), r("b", "m", "g")));
  assert.deepEqual(sim.advanceTo("30000000000"), []);
  near(voltage(sim.current, "m", "g"), 2.5);
});

test("SIM-04 control order wins for repeated changes at one instant", () => {
  const c = doc(rail);
  c.events = [2,0,1].map(order => ({ id:"s", atNs:"0", order, value: String(order) }));
  near(createSimulation(c).current.parts.s.volts, 2);
});

test("SIM-03 arithmetic outside the decimal range must not silently become zero", () => {
  assert.throws(() => start(dc("s", "v", "1e-9000000000000000 V"),
    r("R", "v", "g", "1e9000000000000000 Ω")), { code: "NUMBER_RANGE", part: "R" });
});
