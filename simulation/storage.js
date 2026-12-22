import { SimulationError } from "./error.js";
import { product, requireAddress } from "./model.js";

// Reserve guard digits when comparing an electrical solution to a threshold.
export const compare = (a, b) => a.toSD(36).cmp(b.toSD(36));

export function readPin(part, pin, reading, supply = reading.difference(part.vcc, part.gnd)) {
  const volts = reading.difference(pin, part.gnd);
  if (!supply?.gt(0)) return { volts, level: "X", reason: "supply" };
  if (volts === null) {
    const reason = reading.nodes.get(pin).value === null ? "unknown-driver" : "no-reference";
    return { volts, level: "X", reason };
  }
  if (compare(volts, product(supply, part.low, part.id)) <= 0) return { volts, level: 0 };
  if (compare(volts, product(supply, part.high, part.id)) >= 0) return { volts, level: 1 };
  return { volts, level: "X", reason: "threshold" };
}

export function initialCells(devices) {
  return new Map(devices.map(part => [part.id, {
    value: part.initial, writes: part.type === "ram" ? new Map() : null, edges: 0n, clock: null, sample: null,
  }]));
}

function wordAt(part, cell, address) {
  if (address === null) return "X".repeat(part.q.length);
  if (cell.pending?.address === address) return cell.pending.value;
  return cell.writes?.get(address) ?? part.words.get(address) ?? part.defaultWord;
}

export function readMemory(model, state, id, address) {
  const part = model.byId.get(id);
  if (!part?.address) throw new SimulationError("NOT_MEMORY", { part: id });
  return wordAt(part, state.cells.get(id), requireAddress(part, address));
}

function readAddress(part, reading) {
  const bits = part.address.map(pin => readPin(part, pin, reading).level).join("");
  return bits.includes("X") ? null : BigInt("0b" + bits).toString();
}

// Reading and driving the bus is combinational. It never clocks a device.
export function readBus(part, cell, reading) {
  const address = part.address ? readAddress(part, reading) : undefined;
  const value = part.address ? wordAt(part, cell, address) : cell.value;
  const supply = reading.difference(part.vcc, part.gnd);
  const enabled = part.outputEnable ? readPin(part, part.outputEnable, reading, supply).level : 1;
  let drive = value;
  if (!supply?.gt(0) || enabled === "X") drive = "X".repeat(value.length);
  else if (enabled === 0) drive = "Z".repeat(value.length);
  return { address, value, supply, drive };
}

// Unknown controls preserve the bits common to both possible outcomes.
function select(control, yes, no) {
  if (control === 1) return yes;
  if (control === 0) return no;
  return [...yes].map((bit, i) => bit === no[i] ? bit : "X").join("");
}

function capture(part, cell, reading) {
  const level = pin => readPin(part, pin, reading).level;
  const data = part.d.map(level).join("");
  const next = { ...cell, edges: cell.edges + 1n };
  if (part.address) {
    const write = level(part.write);
    const address = readAddress(part, reading);
    if (write !== 0 && address === null) {
      throw new SimulationError("UNKNOWN_WRITE_ADDRESS", { part: part.id });
    }
    const old = wordAt(part, cell, address);
    const value = select(write, data, old);
    if (value !== old) next.pending = { address, value };
    next.sample = { data, address, write, previous: old, stored: value };
  } else {
    const enable = part.enable ? level(part.enable) : 1;
    const reset = part.reset ? level(part.reset) : 0;
    next.value = select(reset, "0".repeat(data.length), select(enable, data, cell.value));
    next.sample = { data, enable, reset, previous: cell.value, stored: next.value };
  }
  return next;
}

// Every device sees the same settled, pre-edge reading. A derived clock can
// then trigger another batch at this same timestamp, but never an infinite loop.
export function sampleDevices(model, state, settle) {
  if (!model.devices.length) return state;
  const cells = new Map();
  for (const [id, cell] of state.cells) cells.set(id, { ...cell, sample: null });
  let trial = { ...state, cells };
  while (true) {
    let changed = false;
    for (const part of model.devices) {
      if (!part.clock) continue;
      const prev = cells.get(part.id);
      const clock = readPin(part, part.clock, trial.reading).level;
      const trigger = part.edge === "rising" ? 1 : 0;
      const edge = prev.clock === 1 - trigger && clock === trigger;
      if (edge && prev.sample) {
        throw new SimulationError("MULTIPLE_CLOCK_EDGES", { part: part.id });
      }
      const next = edge ? capture(part, prev, trial.reading) : prev;
      next.clock = clock;
      cells.set(part.id, next);
      if (edge && (next.value !== prev.value || next.pending)) changed = true;
    }
    if (!changed) return trial;
    // Voltage stored in capacitors is held across a zero-time transition.
    trial = settle(model, trial, null);
  }
}

// RAM writes stay in a one-word overlay until all readings and probes
// succeed. The common case never copies the entire memory on an edge.
export function commitWrites(state) {
  for (const cell of state.cells.values()) {
    if (!cell.pending) continue;
    cell.writes.set(cell.pending.address, cell.pending.value);
    delete cell.pending;
  }
}
