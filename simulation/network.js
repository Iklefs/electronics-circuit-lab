import { SimulationError } from "./error.js";
import { zero, product, quotient } from "./model.js";

// Combine ideal voltage constraints before solving KCL. Keep the spanning
// trees to recover switch, short-circuit and source currents afterwards.
function supernodes(nets, branches) {
  const edges = new Map();
  function connect(from, to, branch, sign) {
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push({ to, branch, sign });
  }
  for (const b of branches) {
    if (!b.r.isZero()) continue;
    connect(b.p, b.n, b, -1);
    connect(b.n, b.p, b, 1);
  }
  const group = new Map();
  const offset = new Map();
  const tree = [];
  const redundant = new Set();
  const visited = new Set();
  for (const root of nets) {
    if (group.has(root)) continue;
    group.set(root, root);
    offset.set(root, zero);
    const queue = [root];
    for (const from of queue) {
      for (const edge of edges.get(from) ?? []) {
        const { to, branch, sign } = edge;
        if (visited.has(branch)) continue;
        visited.add(branch);
        const value = offset.get(from).plus(branch.emf.times(sign));
        if (group.has(to)) {
          if (!value.eq(offset.get(to))) {
            throw new SimulationError("VOLTAGE_CONFLICT", {
              part: branch.id, nets: [from, to], expected: String(offset.get(to)), actual: String(value),
            });
          }
          redundant.add(root);
        } else {
          group.set(to, root);
          offset.set(to, value);
          tree.push({ from, ...edge });
          queue.push(to);
        }
      }
    }
  }
  return { group, offset, tree, redundant };
}

// Sparse Gaussian elimination with partial pivoting. Column membership avoids
// scanning all rows when eliminating one node of a long chain.
function factorize(rows) {
  const columns = new Map();
  for (const row of rows.values()) {
    for (const key of row.a.keys()) {
      if (!columns.has(key)) columns.set(key, new Set());
      columns.get(key).add(row);
    }
  }
  const pivots = [];
  for (const key of rows.keys()) {
    let pivot;
    const column = columns.get(key);
    for (const row of column ?? []) {
      if (!pivot || row.a.get(key).abs().gt(pivot.a.get(key).abs())) pivot = row;
    }
    if (!pivot || pivot.a.get(key).isZero()) {
      throw new SimulationError("SINGULAR_NETWORK", { net: key });
    }
    const factor = pivot.a.get(key);
    for (const k of pivot.a.keys()) columns.get(k).delete(pivot);
    pivot.a.delete(key);
    const lower = [];
    pivots.push({ key, rowId: pivot.id, upper: pivot.a, factor, lower });
    for (const row of column) {
      const m = quotient(row.a.get(key), factor);
      row.a.delete(key);
      if (m.isZero()) continue;
      lower.push([row.id, m]);
      for (const [k, v] of pivot.a) {
        const updated = (row.a.get(k) ?? zero).minus(product(v, m));
        if (updated.isZero()) {
          row.a.delete(k);
          columns.get(k).delete(row);
        } else {
          row.a.set(k, updated);
          columns.get(k).add(row);
        }
      }
    }
    columns.delete(key);
  }
  return pivots;
}

// Apply the same elimination operations to a fresh right-hand side. The
// factors retain neither voltages nor the previous capacitor state.
function solve(rows, pivots) {
  for (const { rowId, lower } of pivots) {
    const pivot = rows.get(rowId);
    for (const [id, m] of lower) {
      const row = rows.get(id);
      row.b = row.b.minus(product(pivot.b, m));
    }
  }
  const result = new Map();
  for (let i = pivots.length - 1; i >= 0; i--) {
    const { key, rowId, upper, factor } = pivots[i];
    let rhs = rows.get(rowId).b;
    for (const [k, v] of upper) rhs = rhs.minus(product(v, result.get(k)));
    result.set(key, quotient(rhs, factor));
  }
  return result;
}

function adjacency(links) {
  const graph = new Map();
  for (const [a, b] of links) {
    if (!graph.has(a)) graph.set(a, []);
    if (!graph.has(b)) graph.set(b, []);
    graph.get(a).push(b);
    graph.get(b).push(a);
  }
  return graph;
}

function add(row, key, delta) {
  row.a.set(key, (row.a.get(key) ?? zero).plus(delta));
}

// Every conducting branch obeys Vp - Vn = emf + I*r. Each disconnected
// island receives its own local reference, never a fictitious ground tie.
export function network(model, branches, unknown, ledLinks, linear) {
  const cached = linear?.factors;
  const { group, offset, tree, redundant } = supernodes(model.nets, branches);
  const loads = branches.filter(b => !b.r.isZero());
  const links = loads.map(b => [group.get(b.p), group.get(b.n)]);
  const graph = adjacency(links);
  const roots = new Set(group.values());
  const references = new Map();
  const rows = new Map();
  for (const root of roots) {
    if (references.has(root)) continue;
    references.set(root, root);
    const queue = [root];
    for (const a of queue) {
      for (const b of graph.get(a) ?? []) {
        if (references.has(b)) continue;
        references.set(b, root);
        rows.set(b, { id: b, a: cached ? null : new Map(), b: zero });
        queue.push(b);
      }
    }
  }
  const conductance = cached?.conductance ?? new Map();
  for (const b of loads) {
    const p = group.get(b.p), n = group.get(b.n);
    if (p === n) continue;
    const g = cached ? conductance.get(b.id) : b.r.pow(-1);
    if (linear && !cached) conductance.set(b.id, g);
    if (!g.isFinite() || g.isZero()) throw new SimulationError("NUMBER_RANGE", { part: b.id });
    const bias = product(b.emf.minus(offset.get(b.p)).plus(offset.get(b.n)), g, b.id);
    for (const [a, other] of [[p, n], [n, p]]) {
      const row = rows.get(a);
      if (!row) continue;
      if (!cached) {
        add(row, a, g);
        if (rows.has(other)) add(row, other, g.neg());
      }
      row.b = a === p ? row.b.plus(bias) : row.b.minus(bias);
    }
  }
  const pivots = cached?.pivots ?? factorize(rows);
  const bases = solve(rows, pivots);
  if (cached) linear.hits++;
  else if (linear) linear.factors = { pivots, conductance };
  // X is not Z. Suppress voltages affected by an unresolved output, even
  // through a passive load or an LED that could turn on. Ideal rails stay fixed.
  const uncertain = new Set();
  if (unknown.length) {
    const paths = adjacency(links.concat(ledLinks.map(([p, n]) => [group.get(p), group.get(n)])));
    const fixed = group.get(model.ground);
    const queue = unknown.map(n => group.get(n));
    for (const a of queue) {
      if (a === fixed || uncertain.has(a)) continue;
      uncertain.add(a);
      for (const b of paths.get(a) ?? []) queue.push(b);
    }
  }
  const nodes = new Map();
  for (const [name, root] of group) {
    const value = offset.get(name).plus(bases.get(root) ?? zero);
    if (!value.isFinite()) throw new SimulationError("NUMBER_RANGE", { net: name });
    nodes.set(name, { ref: references.get(root), value: uncertain.has(root) ? null : value });
  }
  function difference(p, n) {
    const a = nodes.get(p), b = nodes.get(n);
    if (a.ref !== b.ref || a.value === null || b.value === null) return null;
    return a.value.minus(b.value);
  }

  const currents = new Map();
  const balance = new Map();
  const magnitude = new Map();
  const ambiguous = new Set(redundant);
  for (const net of unknown) {
    if (group.get(net) === model.ground) ambiguous.add(model.ground);
  }
  function collect(net, amps, scale) {
    balance.set(net, (balance.get(net) ?? zero).plus(amps));
    magnitude.set(net, (magnitude.get(net) ?? zero).plus(scale));
  }
  for (const b of loads) {
    const v = difference(b.p, b.n);
    if (v === null) {
      currents.set(b.id, null);
      ambiguous.add(group.get(b.p));
      ambiguous.add(group.get(b.n));
      continue;
    }
    const amps = quotient(v.minus(b.emf), b.r, b.id);
    currents.set(b.id, amps);
    // Bound cancellation error in (Vp - Vn - emf) / r using its operands.
    // A fixed ampere floor would hide real residuals in small-signal circuits.
    const scale = nodes.get(b.p).value.abs().plus(nodes.get(b.n).value.abs())
      .plus(b.emf.abs()).div(b.r.abs());
    collect(b.p, amps, scale);
    collect(b.n, amps.neg(), scale);
  }
  for (const { from, to, branch, sign } of tree.reverse()) {
    const amps = balance.get(to) ?? zero;
    currents.set(branch.id, ambiguous.has(group.get(to)) ? null : amps.times(-sign));
    collect(from, amps, magnitude.get(to) ?? zero);
  }
  for (const root of roots) {
    if (ambiguous.has(root)) continue;
    const residual = balance.get(root) ?? zero;
    if (residual.abs().gt((magnitude.get(root) ?? zero).times("1e-38"))) {
      throw new SimulationError("UNBALANCED_CURRENT", { net: root, residual: String(residual), scale: String(magnitude.get(root)) });
    }
  }
  return { nodes, currents, difference };
}
