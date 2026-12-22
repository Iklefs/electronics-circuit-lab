import { SimulationError } from "./error.js";
import { D } from "./model.js";

// A gate input in lab-1 draws no current. Starting at unloaded leaves,
// peel a driver only after ALL consumers of its output have been peeled.
// Shared drivers, supplies, passive terminals and feedback stay coupled.
export function unloadedOrder(parts, ground) {
  const blocked = new Set([ground]);
  const drivers = new Map();
  const consumers = new Map();
  for (const part of parts) {
    if (part.sequential) {
      // Supply and asynchronous read paths affect the electrical solve.
      // Clock, data and synchronous control pins only sample its final result.
      for (const pin of [part.vcc, part.gnd, part.outputEnable, ...part.q, ...(part.address ?? [])]) {
        blocked.add(pin);
      }
      continue;
    }
    if (!part.gate) {
      blocked.add(part.p);
      blocked.add(part.n);
      continue;
    }
    blocked.add(part.gnd);
    blocked.add(part.vcc);
    if (drivers.has(part.out) || !part.resistance.gt(0)) blocked.add(part.out);
    drivers.set(part.out, part);
    for (const pin of part.inputs) consumers.set(pin, (consumers.get(pin) ?? 0) + 1);
  }

  const order = [];
  for (const [out, driver] of drivers) {
    if (!blocked.has(out) && !consumers.has(out)) order.push(driver);
  }
  for (const gate of order) {
    for (const pin of gate.inputs) {
      const remaining = consumers.get(pin) - 1;
      consumers.set(pin, remaining);
      if (remaining === 0 && !blocked.has(pin) && drivers.has(pin)) order.push(drivers.get(pin));
    }
  }
  return order.reverse();
}

export function plan(model, optimize) {
  const order = optimize || model.repeats.size ? unloadedOrder(model.parts, model.ground) : [];
  if (model.repeats.size) {
    const unloaded = new Set(order);
    for (const part of model.parts) {
      const [name, index] = part.id.split("/", 2);
      const repeat = model.repeats.get(name);
      if (!repeat || index !== repeat.representative) continue;
      // Only a private, acyclic, unloaded output can stand for many copies.
      if (!unloaded.has(part) || !part.out.startsWith(name + "/" + index + "/")) {
        throw new SimulationError("UNSAFE_REPEAT", { part: part.id });
      }
    }
  }
  const direct = optimize ? order : [];
  const removed = new Set(direct);
  const coupled = model.parts.filter(p => !removed.has(p));
  for (const gate of direct) model.nets.delete(gate.out);
  // Explicit allowlist. New stateful or nonlinear models must opt in separately.
  const stateless = new Set(["resistor", "dc", "pulse", "switch"]);
  const reusable = optimize && coupled.every(p => stateless.has(p.type));
  // At a fixed, positive step, only the right-hand side changes in a
  // network of fixed resistors, capacitors and ideal voltage sources.
  const fixed = new Set(["resistor", "dc", "pulse", "capacitor"]);
  const linear = optimize && model.capacitors.size && coupled.every(p => fixed.has(p.type))
    ? { seconds: new D(model.step).div("1e9"), factors: null, hits: 0 } : null;
  return { ...model, coupled, direct, reusable, linear };
}
