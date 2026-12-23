import { createSimulation, SimulationError } from "./index.js";

let simulation;
let revision;
let lastValidNs;
let batchSize;
let stream;
let interactive;
let acknowledge;
let requests = Promise.resolve();
const send = message => self.postMessage({ revision, ...message });

// Queue advance requests, but let acknowledgements through while computing.
// At most one result batch is in transit, even with a slow consumer.
self.onmessage = ({ data }) => {
  if (data.type === "ack") {
    acknowledge?.(data.pause);
    acknowledge = undefined;
  } else {
    requests = requests.then(() => handle(data));
  }
};

async function handle(data) {
  let frames = [];
  async function flush() {
    if (!frames.length) return;
    const received = new Promise(resolve => { acknowledge = resolve; });
    send({ type: "samples", frames });
    frames = [];
    return await received;
  }
  try {
    if (data.type === "load") {
      revision = data.document?.revision;
      simulation = stream = undefined;
      lastValidNs = undefined;
      simulation = createSimulation(data.document, data.options);
      lastValidNs = "0";
      const frame = simulation.current;
      // Approximate a message budget in component and node readings.
      const width = Object.keys(frame.parts).length + Object.keys(frame.nodes).length;
      batchSize = Math.max(1, Math.min(32, Math.floor(8192 / Math.max(1, width))));
      interactive = data.compact;
      const compact = interactive && simulation.compactStream();
      stream = compact || simulation.samplesUntil;
      if (compact) batchSize = 32;
      send({ type: "ready", frame, ...(compact && { compact: true }) });
    } else if (data.type === "read") {
      if (!simulation) throw new SimulationError("NOT_LOADED");
      const { id, address } = data;
      send({ type: "memory", id, address, value: simulation.readMemory(id, address), lastValidNs });
    } else if (data.type === "advance" || data.type === "step") {
      if (!simulation) throw new SimulationError("NOT_LOADED");
      let targetNs = data.type === "step" ? simulation.clockTargetNs(data.id) : data.targetNs;
      let batchStart = performance.now();
      for (const frame of stream(targetNs, data.events)) {
        frames.push(frame);
        lastValidNs = frame.atNs;
        // Yield control at a committed sample, even for very fast clocks.
        if (frames.length >= batchSize || frame.frame || (interactive && performance.now() - batchStart > 16)) {
          if (await flush()) {
            targetNs = lastValidNs;
            break;
          }
          batchStart = performance.now();
        }
      }
      await flush();
      send({ type: "complete", targetNs, lastValidNs });
    }
  } catch (error) {
    await flush();
    send({ type: "error", lastValidNs, diagnostic: error instanceof SimulationError
      ? { ...error } : { code: "WORKER_FAILURE", message: error.message } });
  }
}
