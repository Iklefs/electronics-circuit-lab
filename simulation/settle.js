import { SimulationError } from "./error.js";
import { zero, product, quotient } from "./model.js";
import { compare, readBus, readPin } from "./storage.js";
import { network } from "./network.js";

function logic(type, [a, b]) {
  switch (type) {
    case "buf": return a;
    case "not": return a === "X" ? "X" : 1 - a;
    case "and": return a === 0 || b === 0 ? 0 : a === 1 && b === 1 ? 1 : "X";
    case "or": return a === 1 || b === 1 ? 1 : a === 0 && b === 0 ? 0 : "X";
    case "xor": return a === "X" || b === "X" ? "X" : a ^ b;
    case "tri": return b === 0 ? "Z" : b === 1 ? a : "X";
  }
}

function readGate(gate, reading) {
  const supply = reading.difference(gate.vcc, gate.gnd);
  const inputs = gate.inputs.map(pin => readPin(gate, pin, reading, supply));
  return { supply, inputs, drive: supply?.gt(0) ? logic(gate.type, inputs.map(i => i.level)) : "X" };
}

function bitValue(bit) {
  return bit === "0" ? 0 : bit === "1" ? 1 : bit;
}

function evaluate(model, state, modes, seconds) {
  const branches = [], unknown = [], ledLinks = [], ledTrials = [];
  function driver(part, id, out, level) {
    if (level === "X") unknown.push(out);
    else if (level !== "Z") branches.push({
      id, p: level ? part.vcc : part.gnd, n: out, r: part.resistance, emf: zero,
    });
  }
  for (const part of model.coupled) {
    const { id, type, p, n } = part;
    const mode = modes.get(id);
    if (part.gate) {
      driver(part, id, part.out, mode);
      continue;
    }
    if (part.sequential) {
      part.q.forEach((out, i) => driver(part, part.drivers[i], out, bitValue(mode[i])));
      continue;
    }
    let r = zero, emf = zero;
    switch (type) {
      case "dc": case "pulse": case "clock": emf = state.values.get(id); break;
      case "resistor": r = part.resistance; break;
      case "switch": if (!state.values.get(id)) continue; break;
      case "capacitor":
        emf = state.storage.get(id);
        if (seconds) r = quotient(seconds, part.farads, id);
        break;
      case "led":
        ledLinks.push([p, n]);
        if (!mode) continue;
        r = part.resistance;
        emf = part.forward;
        break;
    }
    const branch = { id, p, n, r, emf };
    if (type === "led") ledTrials.push(branch);
    branches.push(branch);
  }
  // Pasting a partial circuit can leave a diode terminal completely open.
  // Its forward trial has no return path. Stamping the forward drop there
  // can introduce a spurious current from cancellation on a floating island.
  // Count all trial LEDs together so series strings can still conduct.
  if (ledTrials.length) {
    const connected = new Set(unknown), seen = new Set();
    for (const { p, n } of branches) {
      for (const pin of [p, n]) {
        if (seen.has(pin)) connected.add(pin);
        seen.add(pin);
      }
    }
    const open = new Set(ledTrials.filter(led => !connected.has(led.p) || !connected.has(led.n)));
    if (open.size) return network(model, branches.filter(b => !open.has(b)), unknown, ledLinks, null);
  }
  const linear = model.linear && seconds?.eq(model.linear.seconds) ? model.linear : null;
  return network(model, branches, unknown, ledLinks, linear);
}

// Solve every trial against the same capacitor history. Commit only after
// all logic outputs and piecewise-linear LED regions agree simultaneously.
export function settle(model, state, seconds) {
  const seen = new Set();
  // Start with all LED paths present. Opening every junction of a series
  // string first would leave its middle node floating even under forward bias.
  let modes = new Map(state.modes);
  for (const p of model.coupled) if (p.type === "led") modes.set(p.id, true);
  while (true) {
    const key = [...modes.values()].join(",");
    if (seen.has(key)) {
      throw new SimulationError("NON_CONVERGENCE", { parts: [...modes.keys()] });
    }
    seen.add(key);
    const reading = evaluate(model, state, modes, seconds);
    const gates = new Map(), next = new Map();
    for (const part of model.coupled) {
      if (part.gate) {
        const gate = readGate(part, reading);
        gates.set(part.id, gate);
        next.set(part.id, gate.drive);
      } else if (part.sequential) {
        const bus = readBus(part, state.cells.get(part.id), reading);
        next.set(part.id, bus.drive);
      } else if (part.type === "led") {
        const v = reading.difference(part.p, part.n);
        next.set(part.id, v !== null && compare(v, part.forward) > 0);
      }
    }
    // A newly established gate drive can energize an entire LED string.
    if ([...next].some(([id, value]) => typeof value !== "boolean" && modes.get(id) !== value)) {
      for (const p of model.coupled) if (p.type === "led") next.set(p.id, true);
    }
    if ([...next].every(([id, value]) => modes.get(id) === value)) {
      const storage = new Map();
      for (const id of state.storage.keys()) {
        const part = model.capacitors.get(id);
        const volts = reading.difference(part.p, part.n);
        if (volts === null) throw new SimulationError("UNKNOWN_CAPACITOR_STATE", { part: id });
        storage.set(id, volts);
      }
      // No current flows into a downstream logic input. A driven, unloaded
      // output therefore has exactly the potential of the selected rail.
      for (const part of model.direct) {
        const gate = readGate(part, reading);
        gates.set(part.id, gate);
        const { drive } = gate;
        const driven = drive === 1 || drive === 0;
        reading.nodes.set(part.out, driven
          ? reading.nodes.get(drive ? part.vcc : part.gnd)
          : { ref: part.out, value: drive === "Z" ? zero : null });
        if (driven) reading.currents.set(part.id, zero);
      }
      return { ...state, modes, storage, reading, gates };
    }
    modes = next;
  }
}

function string(value) {
  if (value == null) return null;
  if (!value.isFinite()) throw new SimulationError("NUMBER_RANGE");
  return value.toString();
}

function storedReading(part, state) {
  const cell = state.cells.get(part.id);
  const { address, value, supply, drive } = readBus(part, cell, state.reading);
  const outputs = part.q.map((pin, i) => ({
    drive: bitValue(drive[i]),
    volts: string(state.reading.difference(pin, part.gnd)),
    amps: drive[i] === "Z" ? "0" : string(state.reading.currents.get(part.drivers[i])),
  }));
  const result = { value, drive, supply: string(supply), outputs };
  if (part.address) result.address = address;
  if (part.clock) Object.assign(result, { clock: cell.clock, edges: String(cell.edges), sample: cell.sample });
  return result;
}

export function snapshot(model, state) {
  const { reading, gates, at, modes } = state;
  const nodes = Object.fromEntries([...reading.nodes].map(([net, { ref, value }]) =>
    [net, { ref, volts: string(value) }]));
  const parts = Object.fromEntries(model.parts.map(part => {
    const { id, type, p, n } = part;
    if (part.sequential) return [id, storedReading(part, state)];
    const gate = gates.get(id);
    const volts = gate ? reading.difference(part.out, part.gnd) : reading.difference(p, n);
    let amps = reading.currents.get(id) ?? null;
    if (gate) {
      if (gate.drive === "Z") amps = zero;
      return [id, { drive: gate.drive, supply: string(gate.supply), volts: string(volts),
        amps: string(amps), inputs: gate.inputs.map(i => ({ ...i, volts: string(i.volts) })) }];
    }
    if (type === "switch" && !state.values.get(id)) amps = zero;
    const extra = {};
    if (type === "clock") {
      const edges = state.clocks.get(id).edge - 1n;
      extra.cycles = String(edges / 2n);
      extra.level = part.initial ^ Number(edges % 2n);
    }
    if (type === "led") {
      if (!modes.get(id) && reading.nodes.get(p).value && reading.nodes.get(n).value) amps = zero;
      extra.relativeLight = string(amps && quotient(amps, part.rating, id));
      extra.overRating = amps?.gt(part.rating) ?? null;
    }
    return [id, { volts: string(volts), amps: string(amps),
      watts: string(amps && volts ? product(amps, volts, id) : null), ...extra }];
  }));
  const frame = { engine: "lab-1", revision: model.revision, atNs: String(at), nodes, parts };
  if (model.repeats.size) frame.repeats = Object.fromEntries(model.repeats);
  return frame;
}
