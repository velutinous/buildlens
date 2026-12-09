// Dependency-graph analysis: what entered or left the module graph, which
// import pulled it in, and the path from an entry point to it.

export function adjacency(graph) {
  const out = new Map();
  for (const e of graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  return out;
}

/** Shortest import path from any entry to target (BFS). */
export function shortestPath(graph, target, adj = adjacency(graph)) {
  const prev = new Map();
  const queue = [...graph.entries];
  const seen = new Set(queue);
  while (queue.length) {
    const cur = queue.shift();
    if (cur === target) {
      const path = [cur];
      let p = cur;
      while (prev.has(p)) {
        p = prev.get(p);
        path.unshift(p);
      }
      return path;
    }
    for (const e of adj.get(cur) || []) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      prev.set(e.to, cur);
      queue.push(e.to);
    }
  }
  return null;
}

/**
 * Diff two graphs and group added modules by the "frontier" edge that
 * introduced them: an edge in head from a module that existed in base to a
 * module that did not. Every added module is attributed to exactly one
 * frontier (the first that reaches it in BFS order), so totals do not
 * double count.
 */
export function diffGraphs(base, head) {
  const baseNames = new Set(base.nodes.map((n) => n.name));
  const headNames = new Set(head.nodes.map((n) => n.name));
  const added = head.nodes.filter((n) => !baseNames.has(n.name));
  const removed = base.nodes.filter((n) => !headNames.has(n.name));
  const edgeKey = (e) => `${e.from}\u0000${e.to}`;
  const baseEdges = new Set(base.edges.map(edgeKey));
  const headEdges = new Set(head.edges.map(edgeKey));
  const addedEdges = head.edges.filter((e) => !baseEdges.has(edgeKey(e)));
  const removedEdges = base.edges.filter((e) => !headEdges.has(edgeKey(e)));
  const addedSet = new Set(added.map((n) => n.name));
  const adj = adjacency(head);

  const frontiers = addedEdges.filter((e) => addedSet.has(e.to) && (baseNames.has(e.from) || !headNames.has(e.from)));
  // deterministic order: shallow importers first, then by name
  const depthOf = new Map(head.nodes.map((n) => [n.name, n.depth ?? 0]));
  frontiers.sort((a, b) => (depthOf.get(a.from) ?? 0) - (depthOf.get(b.from) ?? 0) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const owner = new Map();
  const groups = [];
  for (const f of frontiers) {
    if (owner.has(f.to)) {
      // still record the edge on the group that owns the target
      const g = groups[owner.get(f.to)];
      g.alsoVia.push({ from: f.from, loc: f.loc, request: f.request });
      continue;
    }
    const gi = groups.length;
    const members = [];
    const queue = [f.to];
    owner.set(f.to, gi);
    while (queue.length) {
      const cur = queue.shift();
      members.push(cur);
      for (const e of adj.get(cur) || []) {
        if (!addedSet.has(e.to) || owner.has(e.to)) continue;
        owner.set(e.to, gi);
        queue.push(e.to);
      }
    }
    groups.push({ from: f.from, to: f.to, loc: f.loc, request: f.request, type: f.type, modules: members, alsoVia: [] });
  }
  // added modules not reachable from any frontier (e.g. new entry points)
  const orphans = added.filter((n) => !owner.has(n.name)).map((n) => n.name);
  if (orphans.length) groups.push({ from: null, to: null, modules: orphans, alsoVia: [], note: 'added modules without an importer that existed in the baseline (new entry or unknown importer)' });
  const sizeOf = new Map(head.nodes.map((n) => [n.name, n.size || 0]));
  for (const g of groups) {
    g.path = g.to ? shortestPath(head, g.to, adj) : null;
    g.size = g.modules.reduce((a, name) => a + (sizeOf.get(name) || 0), 0);
  }
  return { added, removed, addedEdges, removedEdges, groups };
}

/** Map a module name ("./src/a.js", "./node_modules/x/y.js", "loader!./src/a.css") to a repo path. */
export function moduleFile(node) {
  if (node.resource) return node.resource;
  const name = node.name || '';
  const last = name.split('!').pop();
  const clean = last.replace(/^\.\//, '').split('?')[0].replace(/ \+ \d+ modules$/, '');
  return clean;
}

/** Package name for a node_modules path, or null for first-party code. */
export function packageOf(file) {
  const m = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file || '');
  return m ? m[1] : null;
}
