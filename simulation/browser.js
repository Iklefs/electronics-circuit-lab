// The worker instance identifies a run, even after reopening the same revision.
export function createRunner(receive) {
  let active;
  function stop() {
    active?.terminate();
    active = undefined;
  }
  return {
    load(document, options) {
      stop();
      const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
      active = worker;
      worker.onmessage = async ({ data }) => {
        if (active !== worker) return;
        try {
          await receive(data);
        } finally {
          if (data.type === "samples" && active === worker) worker.postMessage({ type: "ack" });
        }
      };
      worker.onerror = event => {
        if (active !== worker) return;
        stop();
        receive({ type: "error", revision: document?.revision,
          diagnostic: { code: "WORKER_FAILURE", message: event.message } });
      };
      worker.postMessage({ type: "load", document, options });
    },
    advanceTo(targetNs, events = []) {
      if (!active) throw new Error("NOT_LOADED");
      active.postMessage({ type: "advance", targetNs, events });
    },
    readMemory(id, address) {
      if (!active) throw new Error("NOT_LOADED");
      active.postMessage({ type: "read", id, address });
    },
    stepClock(id, events = []) {
      if (!active) throw new Error("NOT_LOADED");
      active.postMessage({ type: "step", id, events });
    },
    stop,
  };
}
