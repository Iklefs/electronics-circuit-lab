import { readFileSync } from "node:fs";
import { createSimulation, SimulationError } from "./index.js";

const [path = new URL("./examples/button.json", import.meta.url), targetNs = "20000000"] =
  process.argv.slice(2);

try {
  const simulation = createSimulation(JSON.parse(readFileSync(path, "utf8")));
  console.log(JSON.stringify(simulation.current));
  for (const frame of simulation.samplesUntil(targetNs)) console.log(JSON.stringify(frame));
} catch (error) {
  console.error(JSON.stringify(error instanceof SimulationError ? error : { message: error.message }));
  process.exitCode = 1;
}
