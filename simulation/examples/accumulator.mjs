import { readFileSync } from "node:fs";
import { createSimulation } from "../index.js";

const circuit = JSON.parse(readFileSync(new URL("./accumulator.json", import.meta.url)));
const sim = createSimulation(circuit);
const rows = [];
for (let i = 0; i < 13; ++i) {
  const [edge] = sim.stepClock("CLK");
  const { ACC, B, C } = edge.parts;
  rows.push({
    "클록": ACC.edges,
    "이전 값": ACC.sample.previous,
    "더할 값": B.value,
    "결과": ACC.value,
    "십진수": parseInt(ACC.value, 2),
    "자리올림": C.value,
    "RAM[0]": sim.readMemory("RAM", "0"),
  });
}
console.table(rows);
