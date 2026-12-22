import { SimulationError } from "./error.js";
const integer = value => typeof value === "string" && /^(0|[1-9]\d*)$/.test(value);

// One actual chip for the common case, and one per exception. Never enumerate
// the range or pass its endpoints through a JS Number.
export function instances(part) {
  const { id, count, overrides = [] } = part;
  if (!integer(count) || count === "0") {
    throw new SimulationError("INVALID_REPEAT_COUNT", { part: id });
  }
  if (!Array.isArray(overrides)) throw new SimulationError("INVALID_OVERRIDES", { part: id });
  const limit = BigInt(count);
  const edits = new Map();
  for (const edit of overrides) {
    const index = edit?.index;
    if (!integer(index) || BigInt(index) >= limit || edits.has(index)) {
      throw new SimulationError("INVALID_REPEAT_INDEX", { part: id, index });
    }
    edits.set(index, edit);
  }
  let first = 0n;
  while (edits.has(String(first))) first++;
  const representative = first < limit ? String(first) : null;
  const indices = Object.fromEntries([...edits.keys()].map(i => [i, true]));
  if (representative !== null) edits.set(representative, {});
  const items = [...edits].map(([index, edit]) => ({
    id: index, type: "chip", model: edit.model ?? part.model,
    pins: { ...part.pins, ...edit.pins },
  }));
  return { meta: { count, representative, indices }, items };
}

export function resolvePath(frame, path) {
  if (!frame.repeats || typeof path !== "string") return path;
  const [name, index, ...suffix] = path.split("/");
  if (!suffix.length || !Object.hasOwn(frame.repeats, name)) return path;
  const { count, representative, indices } = frame.repeats[name];
  if (!integer(index) || BigInt(index) >= BigInt(count)) return undefined;
  if (Object.hasOwn(indices, index)) return path;
  return [name, representative, ...suffix].join("/");
}

export function partAt(frame, path) {
  const key = resolvePath(frame, path);
  return key !== undefined && Object.hasOwn(frame.parts, key) ? frame.parts[key] : undefined;
}

export function nodeAt(frame, path) {
  const key = resolvePath(frame, path);
  if (key === undefined || !Object.hasOwn(frame.nodes, key)) return undefined;
  const node = frame.nodes[key];
  // A floating private output has its own reference, even if its sample is shared.
  if (path !== key && node.ref === key) return { ...node, ref: path };
  return node;
}
