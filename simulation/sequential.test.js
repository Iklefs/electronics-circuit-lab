import { readFileSync } from "node:fs";
import Decimal from "decimal.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, voltage } from "./index.js";

const power = {vcc:"v", gnd:"g"};
const voltageSource = (id, value) => ({id, type:"dc", p:id, n:"g", value});
const clk = { id:"clk", type:"clock", p:"clk", n:"g", frequency:"1 kHz" };
const flip = (id,d,q,initial="0") => ({id,type:"dff",d,q,clock:"clk",initial,...power});
const doc = (...parts) => ({schema:1,revision:"state-test",ground:"g",
  parts:[voltageSource("v","5 V"), clk, ...parts]});
const input = (id,value,atNs,order=0) => ({id,value,atNs,order});
const pins = bits => [...bits].map(bit => bit === "0" ? "g" : "v");
const ram = {id:"M", type:"ram", address:["a"], d:["data","v"], q:["p","q"],
  clock:"clk", write:"we", words:{"0":"01","1":"10"}, ...power};

test("CPU-01 same-edge swap is simultaneous, independent of component order and optimization", () => {
  const c = doc(flip("A","b","a","1"),flip("B","a","b"));
  for (const optimize of [true,false]) {
    for (const reversed of [false,true]) {
      const sim = createSimulation({...c,parts:reversed ? [...c.parts].reverse() : c.parts}, {optimize});
      const trace = [sim.current, ...sim.stepClock("clk"), ...sim.stepClock("clk")];
      assert.deepEqual(trace.map(f => f.parts.A.value + f.parts.B.value), ["10","01","01","10","10"]);
      assert.deepEqual(trace.map(f=>f.parts.clk.cycles), ["0","0","1","1","2"]);
      assert.equal(trace[1].parts.A.sample.data, "0");
      assert.equal(trace[1].parts.B.sample.data, "1");
      assert.equal(sim.current.parts.A.edges,"2");
      assert.equal(sim.stats.reusedFrames,0);
    }
  }
});

test("SIM-04 initial HIGH is not an edge and fractional clock stepping has no phase drift", () => {
  const c = doc(flip("A","v","a"), {...flip("B","v","b"),edge:"falling"});
  c.parts[1] = {...clk, initial:1, frequency:"3 Hz"};
  const stepped = createSimulation(c);
  assert.equal(stepped.current.parts.A.value,"0");
  const frames = Array.from({length:9},()=>stepped.stepClock("clk")).flat();
  assert.equal(frames[0].parts.B.value,"1");
  assert.equal(frames[0].parts.A.value,"0");
  assert.equal(frames[1].parts.A.value,"1");
  assert.equal(frames.at(-1).atNs,"3000000000");
  assert.deepEqual(frames,createSimulation(c).advanceTo("3000000000"));
  assert.throws(()=>stepped.stepClock("A"),{code:"INVALID_CLOCK"});
});

test("SIM-04 same-instant data settles first, holds between edges and reset overrides enable", () => {
  const c = doc(voltageSource("data","0"),voltageSource("en","5"),voltageSource("rst","0"),
    {id:"R",type:"register", d:["data","g","data","v"],q:["q3","q2","q1","q0"],
      initial:"0000",clock:"clk",enable:"en",reset:"rst",...power});
  c.events = [input("data","5","500000"),input("data","0","650000"),
    input("en","0","1500000"),input("rst","5","2500000")];
  const sim = createSimulation(c);
  const trace = sim.advanceTo("3000000");
  assert.deepEqual(trace.map(f=>f.parts.R.value),["1011","1011","1011","1011","1011","0000","0000"]);
  assert.equal(trace[0].parts.R.sample.data,"1011");
  assert.equal(trace[1].parts.R.sample,null);
  assert.equal(trace[3].parts.R.sample.enable,0);
  assert.equal(trace[5].parts.R.sample.reset,1);
  assert.deepEqual(trace,createSimulation(JSON.parse(JSON.stringify(sim.document))).advanceTo("3000000"));
});

test("SIM-02 storage outputs drive actual loads, inputs in the threshold gap stay X", () => {
  const c = doc(voltageSource("data","5"),flip("A","data","o"),
    {id:"load",type:"resistor",p:"o",n:"g",value:"1 kΩ"});
  const s = createSimulation(c);
  const [set] = s.stepClock("clk");
  assert.ok(Math.abs(+voltage(set,"o","g")-5000/1025)<1e-12);
  assert.equal(set.parts.A.outputs[0].drive,1);
  const amps = set.parts.A.outputs[0].amps;
  assert.ok(Math.abs(+amps - 5/1025) < 1e-12);
  assert.ok(new Decimal(amps).minus(set.parts.load.amps).abs().lt("1e-42"));
  s.stepClock("clk",[input("data","2.5 V","1250000")]);
  assert.equal(s.current.parts.A.value,"X");
  assert.equal(s.current.parts.load.amps,null);
});

test("CPU-01 RAM samples the old bus and updates the visible word only after the edge", () => {
  const c = doc(voltageSource("a","0"),voltageSource("data","5"),voltageSource("we","5"),
    ram,flip("reader","p","previous"));
  const s = createSimulation(c);
  assert.equal(s.current.parts.M.value,"01");
  const [first] = s.stepClock("clk");
  assert.equal(first.parts.reader.value,"0");
  assert.equal(first.parts.M.value,"11");
  assert.equal(first.parts.M.sample.address,"0");
  assert.equal(s.readMemory("M","0"),"11");
  const trace = s.stepClock("clk",[input("a","5","1100000"),input("we","0","1200000")]);
  assert.equal(trace[0].parts.M.value,"10");
  assert.equal(trace[0].parts.M.address,"1");
  assert.equal(s.readMemory("M","1"),"10");
  assert.equal(s.current.parts.reader.value,"1");
  const replay = createSimulation(s.document);
  replay.advanceTo("2000000");
  assert.deepEqual(replay.current,s.current);
  assert.equal(replay.readMemory("M","0"),"11");
  assert.deepEqual(c.parts.find(p=>p.id==="M").words,{"0":"01","1":"10"});
});

test("CPU-01 ROM uses exact sparse addresses and high impedance output enable", () => {
  const last = String((1n<<80n)-1n);
  const c = doc(voltageSource("oe","0"),{id:"ROM",type:"rom",address:pins("1".repeat(80)),
    words:{[last]:"10"},q:["o1","o0"],outputEnable:"oe",...power},
    {id:"pull",type:"resistor",p:"o0",n:"v",value:"10 kΩ"});
  const s = createSimulation(c);
  assert.equal(s.readMemory("ROM",last),"10");
  assert.equal(s.readMemory("ROM","0"),"XX");
  assert.equal(s.current.parts.ROM.address,last);
  assert.equal(s.current.parts.ROM.drive,"ZZ");
  assert.equal(voltage(s.current,"o0","g"),"5");
  s.advanceTo("1",[input("oe","5","1")]);
  assert.equal(s.current.parts.ROM.drive,"10");
  assert.ok(+voltage(s.current,"o0","g") < 0.02);
  assert.throws(()=>s.readMemory("ROM",String(1n<<80n)),{code:"INVALID_ADDRESS"});
});

test("REL-01 ambiguous write address cannot corrupt RAM or partially commit another register", () => {
  const c = doc({...ram,address:["floating"],d:["v","v"],write:"v"},flip("A","v","o"));
  const s = createSimulation(c);
  const before = s.current;
  for (let i=0;i<2;++i) {
    assert.throws(()=>s.advanceTo("500000"),{code:"UNKNOWN_WRITE_ADDRESS",part:"M",atNs:"500000"});
    assert.deepEqual(s.current,before);
    assert.equal(s.readMemory("M","0"),"01");
  }
});

test("CPU-01 reject incompatible widths, illegal words, unsupported edges and read-only writes", () => {
  for (const [part,code] of [
    [{...ram, d:["v"]},"INVALID_WIDTH"],
    [{...ram, words:{"2":"10"}},"INVALID_ADDRESS"],
    [{...ram, words:{"0":"0Z"}},"INVALID_WORD"],
    [{...ram, type:"rom"},"READ_ONLY"],
    [{...flip("A","v","o"),edge:"any"},"INVALID_EDGE"],
    [flip("A","v","o","10"),"INVALID_WORD"],
  ]) assert.throws(()=>createSimulation(doc(part)),{code});
});

const accumulator = () => JSON.parse(readFileSync(new URL("./examples/accumulator.json", import.meta.url)));
const bits4 = n => n.toString(2).padStart(4, "0");

test("CPU-01 all 256 unsigned 4-bit sums and carries are stored at the same edge", () => {
  const c = accumulator();
  const reg = c.parts.find(p => p.id === "ACC");
  const rom = c.parts.find(p => p.id === "B");
  for (let a=0; a<16; a++) {
    for (let b=0; b<16; b++) {
      reg.initial = bits4(a);
      rom.words["0"] = bits4(b);
      const sim = createSimulation(c);
      const [edge] = sim.stepClock("CLK");
      const expected = bits4((a + b) % 16);
      assert.equal(edge.parts.ACC.sample.previous, bits4(a));
      assert.equal(edge.parts.ACC.value, expected);
      assert.equal(edge.parts.C.value, String((a+b)>>4));
      assert.equal(edge.parts.RAM.value, expected);
      assert.equal(sim.readMemory("RAM","0"),expected);
    }
  }
});

test("CPU-01 edit and restore the low sum gate, then replay recorded changes to the ROM address", () => {
  const c = accumulator();
  const low = c.parts.find(p => p.id === "sum0");
  for (const [gate, result] of [["xor","0100"],["or","0101"],["xor","0100"]]) {
    low.type = gate;
    const sim = createSimulation(c);
    assert.equal(sim.stepClock("CLK")[0].parts.ACC.value, result);
  }
  const s = createSimulation(c);
  const first = s.stepClock("CLK");
  const second = s.stepClock("CLK", [input("select","5","1500000")]);
  assert.equal(s.readMemory("RAM","0"),"0100");
  assert.equal(s.readMemory("RAM","1"),"0110");
  const saved = JSON.parse(JSON.stringify(s.document));
  assert.deepEqual([...first,...second], createSimulation(saved,{optimize:false}).advanceTo("2000000"));
});

test("CPU-01 clocks derived from stored outputs settle in a later batch at the same timestamp", () => {
  const c = doc({...flip("B","a","b"),clock:"a"}, flip("A","v","a"));
  const sim = createSimulation(c);
  const [edge] = sim.stepClock("clk");
  assert.equal(edge.parts.B.value,"1");
  assert.equal(edge.parts.B.edges,"1");
  assert.equal(edge.atNs,"500000");
  assert.equal(sim.current.parts.B.edges,"1");
});

test("SIM-04 an indeterminate clock cannot invent an edge, an uncertain enable preserves equal bits", () => {
  const c = doc(voltageSource("manual","0"),voltageSource("unknown","2.5"),
    {id:"R",type:"register", d:pins("1010"), q:["q3","q2","q1","q0"], initial:"1100",
      clock:"manual",enable:"unknown",...power});
  c.events = ["2.5","5","0","5"].map((v,i) => input("manual",v,String(i+1)));
  const trace = createSimulation(c).advanceTo("4");
  assert.deepEqual(trace.map(f => f.parts.R.clock),["X",1,0,1]);
  assert.deepEqual(trace.map(f => f.parts.R.edges),["0","0","0","1"]);
  assert.equal(trace.at(-1).parts.R.value,"1XX0");
});

test("REL-01 a post-edge electrical conflict rolls back pending RAM, edge counts and history", () => {
  const c = doc({...flip("forced","v","g"),resistance:"0 Ω"},
    {...ram, address:["g"], d:["v","v"], write:"v"});
  const sim = createSimulation(c);
  const before = sim.current;
  assert.throws(()=>sim.stepClock("clk"), {code:"VOLTAGE_CONFLICT",atNs:"500000"});
  assert.equal(sim.readMemory("M","0"),"01");
  assert.deepEqual(sim.current,before);
});

test("LAB-02 identical RAM models in two chip instances never share writes", () => {
  const c = doc(...["left","right"].map((id,i) => ({
    id,type:"chip",model:"cell",pins:{v:"v",g:"g",clk:"clk",we:i?"g":"v"},
  })));
  c.chips = [{id:"cell",ports:["v","g","clk","we"],
    parts:[{...ram,address:["g"],d:["v","v"]}]}];
  const s = createSimulation(c);
  s.stepClock("clk");
  assert.equal(s.readMemory("left/M","0"),"11");
  assert.equal(s.readMemory("right/M","0"),"01");
});

test("SIM-04 stepping from mid-cycle preserves the selected clock phase and other events", () => {
  const c = doc(voltageSource("data","0"),flip("A","data","o"));
  c.events = [input("data","5","1200000")];
  const s = createSimulation(c);
  s.advanceTo("250000");
  assert.equal(s.clockTargetNs("clk"),"1250000");
  assert.deepEqual(s.stepClock("clk").map(f=>f.atNs),["500000","1000000","1200000"]);
  assert.equal(s.current.parts.A.value,"0");
  s.stepClock("clk");
  assert.equal(s.current.parts.A.value,"1");
});

test("SIM-04 a register transition does not integrate a capacitor for a second time", () => {
  const c = doc(flip("A","v","o"),{id:"R",type:"resistor",p:"o",n:"m",value:"975 Ω"},
    {id:"C",type:"capacitor",p:"m",n:"g",value:"1 µF"});
  c.stepNs = "250000";
  const [,edge,after] = createSimulation(c).stepClock("clk");
  assert.equal(edge.parts.C.volts, "0");
  assert.ok(Math.abs(+edge.parts.C.amps-0.005) < 1e-12);
  assert.ok(Math.abs(+after.parts.C.volts-1) < 1e-12);
});
