import { SimulationError } from "./error.js";
import { instances } from "./repeat.js";
import Decimal from "decimal.js";

// Keep arithmetic local to the engine so UI formatting cannot change the solver.
export const D = Decimal.clone({ precision: 48, rounding: Decimal.ROUND_HALF_EVEN });
export const zero = new D(0);

function check(ok, code, details) {
  if (!ok) throw new SimulationError(code, details);
}

// Decimal signals exponent overflow and underflow as Infinity or 0.
export function product(a, b, part) {
  const value = a.times(b);
  check(value.isFinite() && (!value.isZero() || a.isZero() || b.isZero()), "NUMBER_RANGE", { part });
  return value;
}

export function quotient(a, b, part) {
  const value = a.div(b);
  check(value.isFinite() && (!value.isZero() || a.isZero()), "NUMBER_RANGE", { part });
  return value;
}

const prefixes = new Map(Object.entries({
  p: -12, n: -9, µ: -6, μ: -6, u: -6, m: -3, "": 0, k: 3, M: 6, G: 9, T: 12,
}));

// Values in the original document remain untouched, including their notation.
export function quantity(text, unit, part) {
  const details = { part, text, unit };
  const match = typeof text === "string" && text.trim().replace(/^−/, "-")
    .match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([^\s]*)$/);
  check(match, "INVALID_NUMBER", details);
  const [, literal, suffix] = match;
  let scale = 0;
  if (suffix) {
    check(unit && suffix.endsWith(unit), "INVALID_UNIT", details);
    scale = prefixes.get(suffix.slice(0, -unit.length));
    check(scale !== undefined, "INVALID_UNIT", details);
  }
  const value = new D(literal).times("1e" + scale);
  const nonzero = /[1-9]/.test(literal.split(/[eE]/)[0]);
  check(value.isFinite() && (!nonzero || !value.isZero()), "NUMBER_RANGE", details);
  return value;
}

export function ns(value) {
  check(typeof value === "string" && /^\d+$/.test(value), "INVALID_TIME", { value });
  return BigInt(value);
}

const gates = new Map([["not", 1], ["buf", 1], ["and", 2], ["or", 2], ["xor", 2], ["tri", 2]]);
const validName = s => typeof s === "string" && s.trim() !== "" && !s.includes("/");

function indexed(list) {
  check(Array.isArray(list), "INVALID_LIST");
  const result = new Map();
  for (const item of list) {
    check(validName(item?.id) && !result.has(item.id), "INVALID_ID", { part: item?.id });
    result.set(item.id, item);
  }
  return result;
}

// A chip boundary only aliases nets. Names below it are instance-local.
function expand(doc, nets, repeats) {
  const chips = indexed(doc.chips ?? []);
  const active = new Set();
  const parts = [];
  const stack = [];
  function enter(list, path, pins) {
    const net = name => {
      check(validName(name), "INVALID_PIN", { path, pin: name });
      const id = pins.get(name) ?? path + name;
      nets.add(id);
      return id;
    };
    for (const item of [...indexed(list).values()].reverse()) stack.push({ item, path, net });
  }
  enter(doc.parts, "", new Map());
  while (stack.length) {
    const { item, path, net, leave, instance } = stack.pop();
    if (leave) {
      active.delete(leave);
      continue;
    }
    const id = path + item.id;
    const part = { ...item, id };
    if (part.type === "repeat") {
      check(!path, "NESTED_REPEAT", { part: id });
      check(chips.has(part.model), "INVALID_CHIP", { part: id });
      const { meta, items } = instances(part);
      repeats.set(id, meta);
      for (const child of items.reverse()) {
        stack.push({ item: child, path: id + "/", net, instance: true });
      }
    } else if (part.type === "chip") {
      const model = chips.get(part.model);
      check(model && !active.has(model.id), "INVALID_CHIP", { part: id });
      const { ports } = model;
      check(Array.isArray(ports) && new Set(ports).size === ports.length &&
        ports.every(p => validName(p) && Object.hasOwn(part.pins ?? {}, p)) &&
        Object.keys(part.pins ?? {}).length === ports.length, "INVALID_PORTS", { part: id });
      active.add(model.id);
      stack.push({ leave: model.id });
      const pins = new Map();
      for (const name of ports) {
        const target = part.pins[name];
        const node = instance && target === null ? id + "/" + name : net(target);
        pins.set(name, node);
        nets.add(node);
      }
      enter(model.parts, id + "/", pins);
    } else {
      parts.push(component(part, net));
    }
  }
  return parts;
}

function component(part, net) {
  const { id, type } = part;
  const details = { part: id };
  const q = (value, unit) => quantity(value, unit, id);
  if (gates.has(type) || ["dff", "register", "ram", "rom"].includes(type)) {
    const low = q(part.low ?? "0.3", "");
    const high = q(part.high ?? "0.7", "");
    check(low.lt(high), "INVALID_THRESHOLDS", details);
    const io = { id, type, low, high, resistance: q(part.resistance ?? "25 Ω", "Ω") };
    if (!gates.has(type)) {
      return storageDevice(part, net, { ...io, vcc: net(part.vcc), gnd: net(part.gnd) });
    }
    check(Array.isArray(part.inputs) && part.inputs.length === gates.get(type), "INVALID_INPUTS", details);
    return { ...io, gate: true, inputs: part.inputs.map(net), out: net(part.out),
      vcc: net(part.vcc), gnd: net(part.gnd) };
  }
  const base = { id, type, p: net(part.p), n: net(part.n) };
  switch (type) {
    case "dc": return { ...base, value: q(part.value, "V") };
    case "resistor": return { ...base, resistance: q(part.value, "Ω") };
    case "switch":
      check(typeof part.closed === "boolean", "INVALID_SWITCH", details);
      return { ...base, value: part.closed };
    case "capacitor": {
      const farads = q(part.value, "F");
      check(!farads.isZero(), "ZERO_CAPACITANCE", details);
      return { ...base, farads, initial: q(part.initial ?? "0 V", "V") };
    }
    case "led": {
      const resistance = q(part.resistance, "Ω");
      const rating = q(part.rating, "A");
      check(resistance.gt(0) && rating.gt(0), "INVALID_LED_MODEL", details);
      return { ...base, resistance, rating, forward: q(part.forward, "V") };
    }
    case "clock": case "pulse": {
      const frequency = q(part.frequency, "Hz");
      check(frequency.gt(0) && frequency.lte("5e8"), "PULSE_RESOLUTION", details);
      if (type === "clock") {
        const initial = part.initial ?? 0;
        check(initial === 0 || initial === 1, "INVALID_CLOCK_LEVEL", details);
        return { ...base, frequency, initial, high: q(part.high ?? "5 V", "V"), low: q(part.low ?? "0 V", "V") };
      }
      return { ...base, frequency, initial: 1, high: q(part.high, "V"), low: q(part.low, "V") };
    }
    default: throw new SimulationError("UNKNOWN_MODEL", details);
  }
}

export function requireAddress(part, address) {
  check(typeof address === "string" && /^(0|[1-9]\d*)$/.test(address) &&
    BigInt(address).toString(2).length <= part.address.length, "INVALID_ADDRESS", {part: part.id, address});
  return address;
}

function storageDevice(part, net, io) {
  const { id, type } = part;
  const details = { part: id };
  function bus(pins) {
    check(Array.isArray(pins) && pins.length > 0, "INVALID_WIDTH", details);
    return pins.map(net);
  }
  const q = type === "dff" ? [net(part.q)] : bus(part.q);
  const word = bits => {
    check(typeof bits === "string" && bits.length === q.length && /^[01X]+$/.test(bits),
      "INVALID_WORD", details);
    return bits;
  };
  const optional = name => part[name] === undefined ? undefined : net(part[name]);
  const cell = { ...io, sequential: true, q, outputEnable: optional("outputEnable"),
    // No user component can share a path below this leaf.
    drivers: q.map((_, i) => id + "/Q" + i) };
  if (type === "rom") {
    check(["d", "write", "clock", "edge"].every(k => part[k] === undefined), "READ_ONLY", details);
  } else {
    cell.d = type === "dff" ? [net(part.d)] : bus(part.d);
    check(cell.d.length === q.length, "INVALID_WIDTH", details);
    cell.clock = net(part.clock);
    cell.edge = part.edge ?? "rising";
    check(["rising", "falling"].includes(cell.edge), "INVALID_EDGE", details);
  }
  if (type === "ram" || type === "rom") {
    cell.address = bus(part.address);
    if (type === "ram") cell.write = net(part.write);
    cell.defaultWord = word(part.defaultWord ?? "X".repeat(q.length));
    const words = part.words ?? {};
    check(typeof words === "object" && !Array.isArray(words), "INVALID_WORDS", details);
    cell.words = new Map(Object.entries(words).map(([address, bits]) =>
      [requireAddress(cell, address), word(bits)]));
  } else {
    cell.initial = word(part.initial ?? "X".repeat(q.length));
    cell.enable = optional("enable");
    cell.reset = optional("reset");
  }
  return cell;
}

export function compile(doc) {
  check(doc?.schema === 1 && validName(doc.ground) && typeof doc.revision === "string" &&
    doc.revision.trim(), "INVALID_DOCUMENT");
  const nets = new Set([doc.ground]);
  const repeats = new Map();
  const parts = expand(doc, nets, repeats);
  const byId = new Map(parts.map(p => [p.id, p]));
  const step = ns(doc.stepNs ?? "250000");
  check(step > 0n, "INVALID_STEP");
  const events = compileEvents(doc.events ?? [], byId);
  const capacitors = new Map(parts.filter(p => p.type === "capacitor").map(p => [p.id, p]));
  const devices = parts.filter(p => p.sequential);
  return { parts, byId, devices, capacitors, repeats, nets, events, step, ground: doc.ground, revision: doc.revision };
}

export function compileEvents(input, byId, pending = []) {
  check(Array.isArray(input), "INVALID_EVENTS");
  const events = input.map(e => {
    const part = byId.get(e?.id);
    check(Number.isSafeInteger(e?.order) && e.order >= 0 &&
      (part?.type === "dc" || (part?.type === "switch" && typeof e.value === "boolean")),
      "INVALID_EVENT", { part: e?.id });
    return { at: ns(e.atNs), order: e.order, id: e.id,
      value: part.type === "dc" ? quantity(e.value, "V", e.id) : e.value };
  }).concat(pending).sort((a, b) => a.at === b.at ? a.order - b.order : a.at < b.at ? -1 : 1);
  for (let i = 1; i < events.length; ++i) {
    check(events[i].at !== events[i-1].at || events[i].order !== events[i-1].order,
      "DUPLICATE_ORDER", { atNs: String(events[i].at) });
  }
  return events;
}
