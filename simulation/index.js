import { SimulationError } from "./error.js";
import { compile, compileEvents, D, ns } from "./model.js";
import { nodeAt, partAt } from "./repeat.js";
import { commitWrites, initialCells, readMemory, sampleDevices } from "./storage.js";
import { plan } from "./plan.js";
import { settle, snapshot } from "./settle.js";

export { SimulationError, partAt };

export function voltage(frame, p, n) {
  const a = nodeAt(frame, p), b = nodeAt(frame, n);
  if (a?.volts == null || b?.volts == null || a.ref !== b.ref) return null;
  return new D(a.volts).minus(b.volts).toString();
}

// Round each absolute edge once. Rounding a period and accumulating it
// would change both pulse count and phase over a long replay.
function edgeTime(pulse, edge) {
  const at = new D(edge).times("5e8").div(pulse.frequency).round();
  if (!at.isFinite()) throw new SimulationError("NUMBER_RANGE", { part: pulse.id });
  return at;
}

function initial(model) {
  const values = new Map(), storage = new Map(), modes = new Map(), clocks = new Map();
  for (const part of model.coupled) {
    if (part.sequential) modes.set(part.id, "X".repeat(part.q.length));
    if (part.gate) modes.set(part.id, "X");
    if (part.type === "led") modes.set(part.id, false);
    if (part.type === "capacitor") storage.set(part.id, part.initial);
    if (part.type === "dc" || part.type === "switch") values.set(part.id, part.value);
    if (part.type === "pulse" || part.type === "clock") {
      values.set(part.id, part.initial ? part.high : part.low);
      clocks.set(part.id, { part, edge: 1n, at: edgeTime(part, 1n) });
    }
  }
  return { values, storage, modes, clocks, cells: initialCells(model.devices), cursor: 0, at: 0n };
}

function nextTime(model, state, end) {
  let at = model.events[state.cursor]?.at;
  if (state.storage.size) {
    const tick = (state.at / model.step + 1n) * model.step;
    if (at === undefined || tick < at) at = tick;
  }
  for (const clock of state.clocks.values()) {
    if (clock.at.lte(end) && (at === undefined || clock.at.lt(at))) {
      at = BigInt(clock.at.toFixed(0));
    }
  }
  return at;
}

function advanceInputs(model, state, at, input) {
  // First integrate to the left limit with old inputs. At an edge, hold the
  // capacitor voltage fixed while settling the entire batch of new inputs.
  let trial = { ...state, at };
  if (state.storage.size && at > state.at) {
    trial = settle(model, trial, new D(at - state.at).div("1e9"));
  }
  if (input) {
    trial.values = new Map(state.values);
    trial.clocks = new Map(state.clocks);
    for (const [id, clock] of state.clocks) {
      if (!clock.at.eq(at)) continue;
      const { part, edge } = clock;
      const level = part.initial ^ Number(edge % 2n);
      trial.values.set(id, level ? part.high : part.low);
      trial.clocks.set(id, { part, edge: edge + 1n, at: edgeTime(part, edge + 1n) });
    }
    while (model.events[trial.cursor]?.at === at) {
      const { id, value } = model.events[trial.cursor++];
      trial.values.set(id, value);
    }
  }
  return trial;
}

// Restrict the copied result, never the network or its event stream.
function project(frame, observe) {
  if (observe === undefined) return frame;
  function select(keys, read) {
    if (!Array.isArray(keys)) throw new SimulationError("INVALID_PROBE");
    return Object.fromEntries(keys.map(path => {
      const value = typeof path === "string" && read(frame, path);
      if (!value) throw new SimulationError("INVALID_PROBE", { path });
      return [path, value];
    }));
  }
  if (!observe || (!observe.parts && !observe.nodes)) throw new SimulationError("INVALID_PROBE");
  return { engine: frame.engine, revision: frame.revision, atNs: frame.atNs, partial: true,
    parts: select(observe.parts ?? [], partAt), nodes: select(observe.nodes ?? [], nodeAt) };
}

export function createSimulation(document, { optimize = true, observe } = {}) {
  const probes = structuredClone(observe);
  const source = structuredClone(document);
  const model = plan(compile(source), optimize);
  const stats = { directGates: model.direct.length, reusedFrames: 0 };
  // Two local entries cover a recurring pulse without retaining a trace.
  // The model and input order are immutable over the lifetime of this run.
  const cache = new Map();
  let state = initial(model);
  let current;
  function commit(at) {
    try {
      const input = at === 0n || model.events[state.cursor]?.at === at ||
        [...state.clocks.values()].some(c => c.at.eq(at));
      // For a fixed linear network the next solve has the same right-hand
      // side only when every capacitor retained its exact decimal voltage.
      const regular = model.linear && !input && at - state.at === model.step;
      if (regular && state.unchanged) {
        state = { ...state, at };
        current = { ...current, atNs: String(at) };
        stats.reusedFrames++;
        return;
      }
      let next = advanceInputs(model, state, at, input);
      next.unchanged = regular && [...state.storage].every(([id, value]) =>
        value.eq(next.storage.get(id)) && value.isNegative() === next.storage.get(id).isNegative());
      const key = model.reusable ? [...next.values.values()].join(",") : null;
      let frame;
      if (cache.has(key)) {
        frame = { ...cache.get(key), atNs: String(at) };
        stats.reusedFrames++;
      } else {
        if (next.values !== state.values) next = settle(model, next, null);
        next = sampleDevices(model, next, settle);
        frame = project(snapshot(model, next), probes);
        if (model.devices.length) commitWrites(next);
        if (model.reusable) {
          if (cache.size === 2) cache.delete(cache.keys().next().value);
          cache.set(key, frame);
        }
      }
      state = next;
      current = frame;
    } catch (error) {
      if (error instanceof SimulationError) error.atNs = String(at);
      throw error;
    }
  }
  commit(0n);
  let horizon = 0n;
  function* samples(targetNs, events = []) {
    const end = ns(targetNs);
    if (end < horizon) throw new SimulationError("TIME_REVERSED");
    if (!Array.isArray(events)) throw new SimulationError("INVALID_EVENTS");
    if (events.length) {
      const recorded = structuredClone(events);
      const merged = compileEvents(recorded, model.byId, model.events.slice(state.cursor));
      if (merged[0].at <= horizon) throw new SimulationError("LATE_INPUT");
      model.events = merged;
      state.cursor = 0;
      source.events ??= [];
      for (const event of recorded) source.events.push(event);
    }
    while (horizon < end) {
      const at = nextTime(model, state, end);
      if (at === undefined || at > end) {
        horizon = end;
        break;
      }
      commit(at);
      horizon = at;
      yield current;
    }
  }
  function* samplesUntil(targetNs, events) {
    for (const frame of samples(targetNs, events)) yield structuredClone(frame);
  }
  // Private stream per consumer. Slot 0 is the snapshot at subscription.
  // Compare identities from the solver cache, never rounded measurements.
  // A changed state is sent in full before its slot can be referenced.
  function compactStream() {
    if (!model.reusable || state.clocks.size !== 1) return;
    const slots = [current.parts];
    let next = 1;
    return function* stream(targetNs, events) {
      for (const frame of samples(targetNs, events)) {
        const slot = slots.indexOf(frame.parts);
        if (slot >= 0) yield { atNs: frame.atNs, slot };
        else {
          const replaced = next;
          slots[replaced] = frame.parts;
          next = 1 - next;
          yield { atNs: frame.atNs, slot: replaced, frame: structuredClone(frame) };
        }
      }
    };
  }
  function clockTargetNs(id) {
    const clock = state.clocks.get(id);
    if (!clock) throw new SimulationError("INVALID_CLOCK", { part: id });
    // Carry the offset into the current half-period across two edges.
    // Adjacent rounded half-periods can differ by one nanosecond.
    const edgeAt = i => BigInt(edgeTime(clock.part, i).toFixed(0));
    const offset = horizon - edgeAt(clock.edge - 1n);
    const target = edgeAt(clock.edge + 1n) + offset;
    const following = edgeAt(clock.edge + 2n);
    return String(target < following ? target : following - 1n);
  }
  return {
    clockTargetNs,
    stepClock: (id, events) => [...samplesUntil(clockTargetNs(id), events)],
    readMemory: (id, address) => readMemory(model, state, id, address),
    get stats() { return { ...stats, reusedFactors: model.linear?.hits ?? 0 }; },
    get document() { return structuredClone(source); },
    get current() { return structuredClone(current); },
    samplesUntil, compactStream,
    advanceTo: (targetNs, events) => [...samplesUntil(targetNs, events)],
  };
}
