/**
 * lib.mjs - pure-ish library for the `bpmn` skill.
 *
 * The CLI (bpmn-tool.mjs) is a thin wrapper that formats/exits; all the
 * mechanics live here as functions that take/return data so they can be tested
 * directly. The model does the semantic reasoning; this code does the
 * deterministic layout/validation/lint work.
 */
import * as moddlePkg from 'bpmn-moddle';

// bpmn-moddle has shipped both a default and a named export across versions.
const BpmnModdle = moddlePkg.BpmnModdle || moddlePkg.default || moddlePkg;

export const shortType = (el) => (el && el.$type ? el.$type.replace(/^bpmn:/, '') : '');
// Prefix-agnostic local name (DI elements use the bpmndi: prefix).
export const localName = (el) => (el && el.$type ? el.$type.split(':').pop() : '');
export const isFlowNode = (el) => typeof el.$instanceOf === 'function' && el.$instanceOf('bpmn:FlowNode');
export const isSubProcess = (el) => /SubProcess$|Transaction$|AdHocSubProcess$/.test(shortType(el));

function eventTrigger(el) {
  const defs = el.eventDefinitions || [];
  if (!defs.length) return null;
  return defs.map((d) => shortType(d).replace(/EventDefinition$/, '')).join('+');
}

export function label(el) {
  if (!el) return '(none)';
  const name = el.name ? JSON.stringify(el.name) : '(unnamed)';
  let kind = shortType(el);
  const trig = el.eventDefinitions ? eventTrigger(el) : null;
  if (trig) kind += `:${trig}`;
  return `${name} [${kind} #${el.id}]`;
}

export async function parseBpmn(xml) {
  const moddle = new BpmnModdle();
  const { rootElement: defs, warnings } = await moddle.fromXML(xml);
  return { defs, warnings: warnings || [], moddle };
}

// --- Summarize ---

function categorize(container) {
  const out = {
    start: [], end: [], intermediate: [], boundary: [],
    activities: [], gateways: [], subprocesses: [], flows: [], data: [], other: [],
  };
  for (const el of container.flowElements || []) {
    const t = shortType(el);
    if (t === 'SequenceFlow') out.flows.push(el);
    else if (t === 'BoundaryEvent') out.boundary.push(el);
    else if (t === 'StartEvent') out.start.push(el);
    else if (t === 'EndEvent') out.end.push(el);
    else if (/Event$/.test(t)) out.intermediate.push(el);
    else if (/Gateway$/.test(t)) out.gateways.push(el);
    else if (t === 'SubProcess' || t === 'Transaction' || t === 'AdHocSubProcess') out.subprocesses.push(el);
    else if (/Task$/.test(t) || t === 'CallActivity') out.activities.push(el);
    else if (/^Data/.test(t)) out.data.push(el);
    else out.other.push(el);
  }
  return out;
}

function laneOf(container) {
  const map = {};
  for (const ls of container.laneSets || []) {
    for (const lane of ls.lanes || []) {
      for (const ref of lane.flowNodeRef || []) map[ref.id] = lane.name || lane.id;
    }
  }
  return map;
}

const flowEndpoint = (ref) => (!ref ? '?' : ref.name ? JSON.stringify(ref.name) : `#${ref.id}`);

function summarizeContainer(container, lines, indent = '') {
  const cat = categorize(container);
  const lanes = laneOf(container);
  const tag = (el) => (lanes[el.id] ? `  {lane: ${lanes[el.id]}}` : '');
  const section = (title, items, fmt) => {
    if (!items.length) return;
    lines.push(`${indent}${title}:`);
    for (const el of items) lines.push(`${indent}  - ${fmt(el)}`);
  };
  section('Start events', cat.start, (el) => label(el) + tag(el));
  section('Activities', cat.activities, (el) => label(el) + tag(el));
  section('Gateways', cat.gateways, (el) => {
    const dir = el.gatewayDirection ? ` (${el.gatewayDirection})` : '';
    return label(el) + dir + tag(el);
  });
  section('Intermediate events', cat.intermediate, (el) => label(el) + tag(el));
  section('Boundary events', cat.boundary, (el) => {
    const host = flowEndpoint(el.attachedToRef);
    const interrupting = el.cancelActivity === false ? 'non-interrupting' : 'interrupting';
    return `${label(el)} attached to ${host} (${interrupting})`;
  });
  section('End events', cat.end, (el) => label(el) + tag(el));
  section('Data', cat.data, (el) => label(el));
  section('Other', cat.other, (el) => label(el));
  if (cat.flows.length) {
    lines.push(`${indent}Sequence flows:`);
    for (const f of cat.flows) {
      const cond = f.conditionExpression && f.conditionExpression.body
        ? `  [condition: ${f.conditionExpression.body}]` : '';
      const name = f.name ? ` ("${f.name}")` : '';
      lines.push(`${indent}  - ${flowEndpoint(f.sourceRef)} -> ${flowEndpoint(f.targetRef)}${name}${cond}`);
    }
  }
  for (const sp of cat.subprocesses) {
    lines.push(`${indent}Sub-process ${label(sp)}:`);
    summarizeContainer(sp, lines, indent + '    ');
  }
}

function categorizeIds(container) {
  const c = categorize(container);
  const ids = (arr) => arr.map((e) => ({ id: e.id, name: e.name || null, type: shortType(e) }));
  return {
    start: ids(c.start), end: ids(c.end), intermediate: ids(c.intermediate),
    boundary: ids(c.boundary), activities: ids(c.activities), gateways: ids(c.gateways),
    subprocesses: ids(c.subprocesses), data: ids(c.data),
    flows: c.flows.map((f) => ({
      id: f.id, name: f.name || null,
      source: f.sourceRef && f.sourceRef.id, target: f.targetRef && f.targetRef.id,
      condition: f.conditionExpression && f.conditionExpression.body,
    })),
  };
}

export async function summarizeJson(xml) {
  const { defs } = await parseBpmn(xml);
  const processes = (defs.rootElements || []).filter((r) => shortType(r) === 'Process');
  return { processes: processes.map((p) => ({ id: p.id, name: p.name || null, ...categorizeIds(p) })) };
}

export async function summarizeText(xml) {
  const { defs, warnings } = await parseBpmn(xml);
  const processes = (defs.rootElements || []).filter((r) => shortType(r) === 'Process');
  const collaboration = (defs.rootElements || []).find((r) => shortType(r) === 'Collaboration');
  const lines = [];
  if (collaboration) {
    lines.push('Collaboration:');
    for (const p of collaboration.participants || []) {
      const ref = p.processRef ? `#${p.processRef.id}` : '(no process)';
      lines.push(`  - Pool ${JSON.stringify(p.name || p.id)} -> process ${ref}`);
    }
    for (const mf of collaboration.messageFlows || []) {
      lines.push(`  - Message flow: ${flowEndpoint(mf.sourceRef)} -> ${flowEndpoint(mf.targetRef)}`);
    }
    lines.push('');
  }
  for (const proc of processes) {
    const exec = proc.isExecutable ? 'executable' : 'non-executable';
    lines.push(`Process ${JSON.stringify(proc.name || proc.id)} #${proc.id} (${exec})`);
    summarizeContainer(proc, lines, '  ');
    lines.push('');
  }
  if (warnings && warnings.length) {
    lines.push(`Parse warnings: ${warnings.length}`);
    for (const w of warnings) lines.push(`  ! ${w.message}`);
  }
  return lines.join('\n').trimEnd();
}

// --- Lint ---

const gwFamily = (t) =>
  t === 'ParallelGateway' ? 'AND'
  : t === 'ExclusiveGateway' ? 'XOR'
  : t === 'InclusiveGateway' ? 'OR'
  : t === 'EventBasedGateway' ? 'EVENT'
  : null;

function buildGraph(proc) {
  const nodes = new Map();
  const out = new Map();
  const inc = new Map();
  const outEdges = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  const collect = (c) => {
    for (const el of c.flowElements || []) {
      if (shortType(el) === 'SequenceFlow') {
        const s = el.sourceRef && el.sourceRef.id;
        const t = el.targetRef && el.targetRef.id;
        if (s && t) { push(out, s, t); push(inc, t, s); push(outEdges, s, el); }
      } else {
        nodes.set(el.id, el);
        if (el.flowElements) collect(el);
      }
    }
  };
  collect(proc);
  return { nodes, out, inc, outEdges };
}

function nearestDivergingUpstream(startId, out, inc, nodes) {
  const seen = new Set([startId]);
  const q = [...(inc.get(startId) || [])];
  while (q.length) {
    const id = q.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const el = nodes.get(id);
    if (el && /Gateway$/.test(shortType(el)) && (out.get(id) || []).length > 1) return id;
    for (const p of inc.get(id) || []) q.push(p);
  }
  return null;
}

// Per-container structural checks: reachability, dead ends, missing start/end.
// Worked per container (not flattened) because sequence flows never cross a
// sub-process boundary, so its inner nodes have their own start/reachability.
function structuralFindings(container, findings, isTop) {
  const nodes = new Map();
  const outE = new Map();
  const inE = new Map();
  const attach = new Map();
  for (const el of container.flowElements || []) if (shortType(el) !== 'SequenceFlow' && isFlowNode(el)) nodes.set(el.id, el);
  for (const el of container.flowElements || []) {
    if (shortType(el) !== 'SequenceFlow') continue;
    const s = el.sourceRef && el.sourceRef.id;
    const t = el.targetRef && el.targetRef.id;
    if (s && t) {
      if (!outE.has(s)) outE.set(s, []);
      outE.get(s).push(t);
      if (!inE.has(t)) inE.set(t, []);
      inE.get(t).push(s);
    }
  }
  for (const el of nodes.values()) {
    if (shortType(el) === 'BoundaryEvent' && el.attachedToRef) {
      const h = el.attachedToRef.id;
      if (!attach.has(h)) attach.set(h, []);
      attach.get(h).push(el.id);
    }
  }
  const starts = [...nodes.values()].filter((n) => shortType(n) === 'StartEvent');
  const ends = [...nodes.values()].filter((n) => shortType(n) === 'EndEvent');
  const where = isTop ? '' : ` (in sub-process #${container.id})`;

  if (isTop && nodes.size && !starts.length) {
    findings.push(`NO START: the process has no start event${where}. Nothing tells the engine where to begin. Fix: add a start event.`);
  }
  if (isTop && nodes.size && !ends.length) {
    findings.push(`NO END: the process has no end event${where}. Tokens have nowhere to finish. Fix: add an end event for each outcome.`);
  }

  if (starts.length) {
    const seen = new Set();
    const q = starts.map((s) => s.id);
    while (q.length) {
      const id = q.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      for (const t of outE.get(id) || []) q.push(t);
      for (const b of attach.get(id) || []) q.push(b);
    }
    for (const [id, el] of nodes) {
      if (shortType(el) === 'StartEvent') continue;
      if (!seen.has(id)) findings.push(`UNREACHABLE: ${label(el)}${where} has no path from a start event, so it never executes. Fix: connect it with a sequence flow or remove it.`);
    }
  }

  for (const [id, el] of nodes) {
    if (shortType(el) === 'EndEvent') continue;
    if (!(outE.get(id) || []).length) findings.push(`DEAD END: ${label(el)}${where} has no outgoing sequence flow, so the token stops there. Fix: connect it onward or end the branch with an end event.`);
  }

  // Implicit split: a non-gateway node with several outgoing flows fans out in
  // parallel without saying so. Make the intent explicit with a gateway.
  for (const [id, el] of nodes) {
    if (/Gateway$/.test(shortType(el))) continue;
    const n = (outE.get(id) || []).length;
    if (n > 1) findings.push(`IMPLICIT SPLIT: ${label(el)}${where} has ${n} outgoing flows but is not a gateway, so it splits the token implicitly. Fix: route the branches through a parallel or exclusive gateway.`);
  }

  // Misdirected events: a start event should have no incoming, an end event no outgoing.
  for (const [id, el] of nodes) {
    if (shortType(el) === 'StartEvent' && (inE.get(id) || []).length) findings.push(`MISDIRECTED EVENT: start event ${label(el)}${where} has an incoming sequence flow; a start event only begins the process. Fix: remove the incoming flow or use an intermediate event.`);
    if (shortType(el) === 'EndEvent' && (outE.get(id) || []).length) findings.push(`MISDIRECTED EVENT: end event ${label(el)}${where} has an outgoing sequence flow; an end event terminates a path. Fix: remove the outgoing flow or use an intermediate event.`);
  }

  // Boundary events may only attach to activities (task / sub-process / call activity).
  const isActivity = (t) => /Task$/.test(t) || t === 'CallActivity' || /SubProcess$|Transaction$|AdHocSubProcess$/.test(t);
  for (const [, el] of nodes) {
    if (shortType(el) !== 'BoundaryEvent' || !el.attachedToRef) continue;
    const host = nodes.get(el.attachedToRef.id);
    if (host && !isActivity(shortType(host))) findings.push(`BAD BOUNDARY: boundary event ${label(el)}${where} is attached to a ${shortType(host)}, not an activity. Boundary events can only attach to tasks, sub-processes, or call activities.`);
  }

  // Lane membership: if the process uses lanes, every node should be in one.
  const lanes = (container.laneSets || []).flatMap((ls) => ls.lanes || []);
  if (lanes.length) {
    const assigned = new Set();
    for (const lane of lanes) for (const ref of lane.flowNodeRef || []) assigned.add(ref.id);
    for (const [id, el] of nodes) {
      if (shortType(el) === 'BoundaryEvent') continue; // inherit the host's lane
      if (!assigned.has(id)) findings.push(`UNASSIGNED NODE: ${label(el)}${where} is in no lane, though the process uses lanes. Fix: add it to a lane's flowNodeRef.`);
    }
  }
}

export async function lintModel(xml) {
  const { defs } = await parseBpmn(xml);
  const findings = [];
  const nameOf = (el, id) => (el && el.name ? `"${el.name}"` : `#${id}`);

  for (const proc of (defs.rootElements || []).filter((r) => shortType(r) === 'Process')) {
    const { nodes, out, inc, outEdges } = buildGraph(proc);

    for (const [id, el] of nodes) {
      if (!/Gateway$/.test(shortType(el))) continue;
      const incoming = inc.get(id) || [];
      if (incoming.length < 2) continue;
      const jf = gwFamily(shortType(el));
      const splits = new Map();
      for (const s of incoming) {
        const sd = nearestDivergingUpstream(s, out, inc, nodes);
        if (sd) splits.set(sd, (splits.get(sd) || 0) + 1);
      }
      for (const [sid, count] of splits) {
        if (count < 2) continue;
        const S = nodes.get(sid);
        const sf = gwFamily(shortType(S));
        const jn = nameOf(el, id);
        const sn = nameOf(S, sid);
        if ((sf === 'XOR' || sf === 'OR') && jf === 'AND') {
          findings.push(`DEADLOCK: parallel (AND) join ${jn} merges branches that split at ${sf} gateway ${sn}. Only one branch ever gets a token, so the AND-join waits forever and the process hangs. Fix: make the join an exclusive/inclusive gateway matching the split.`);
        } else if (sf === 'AND' && (jf === 'XOR' || jf === 'OR')) {
          findings.push(`TOKEN DUPLICATION: ${jf} join ${jn} merges branches from a parallel (AND) split ${sn}. Every parallel token passes straight through, so everything after the merge runs more than once. Fix: synchronize with a parallel join.`);
        }
      }
    }

    for (const [id, el] of nodes) {
      const t = shortType(el);
      if ((t !== 'ExclusiveGateway' && t !== 'InclusiveGateway') || (out.get(id) || []).length <= 1 || el.default) continue;
      const oe = outEdges.get(id) || [];
      const allConditioned = oe.length > 0 && oe.every((f) => f.conditionExpression && f.conditionExpression.body);
      if (allConditioned) {
        findings.push(`NO DEFAULT: diverging ${t} ${nameOf(el, id)} has every outgoing flow guarded by a condition but no default. If none matches at runtime, the token stops here. Fix: mark one flow as default (or relax a condition).`);
      }
    }

    structuralFindings(proc, findings, true);
    const walkSub = (container) => {
      for (const el of container.flowElements || []) {
        if (isSubProcess(el)) { structuralFindings(el, findings, false); walkSub(el); }
      }
    };
    walkSub(proc);
  }

  // Message flows must cross pools; one that stays inside a single participant
  // should be a sequence flow.
  const collab = (defs.rootElements || []).find((r) => shortType(r) === 'Collaboration');
  if (collab) {
    const partOf = new Map();
    for (const p of collab.participants || []) {
      if (!p.processRef) continue;
      const walk = (c) => { for (const el of c.flowElements || []) { partOf.set(el.id, p.id); if (el.flowElements) walk(el); } };
      walk(p.processRef);
    }
    for (const mf of collab.messageFlows || []) {
      const s = mf.sourceRef && mf.sourceRef.id;
      const t = mf.targetRef && mf.targetRef.id;
      if (s && t && partOf.get(s) && partOf.get(s) === partOf.get(t)) {
        findings.push(`INTERNAL MESSAGE FLOW: message flow #${mf.id} connects two nodes in the same pool (${partOf.get(s)}); message flows must cross pools. Use a sequence flow within a pool.`);
      }
    }
  }
  return findings;
}

// --- Utilities: diff and find ---

const descOf = (el) => ({ id: el.id, name: el.name || null, type: shortType(el) });

function flowElemMap(defs) {
  const map = new Map();
  for (const root of defs.rootElements || []) {
    if (shortType(root) !== 'Process') continue;
    const walk = (c) => { for (const el of c.flowElements || []) { if (!map.has(el.id)) map.set(el.id, el); if (el.flowElements) walk(el); } };
    walk(root);
  }
  return map;
}

// Semantic + structural diff between two models: which elements were added,
// removed, renamed, retyped, and which sequence flows were rewired.
export async function diffModels(xmlA, xmlB) {
  const A = (await parseBpmn(xmlA)).defs;
  const B = (await parseBpmn(xmlB)).defs;
  const ma = flowElemMap(A);
  const mb = flowElemMap(B);
  const res = { added: [], removed: [], renamed: [], retyped: [], rewired: [] };
  const isFlow = (el) => shortType(el) === 'SequenceFlow';
  for (const [id, el] of mb) if (!ma.has(id)) res.added.push(descOf(el));
  for (const [id, el] of ma) if (!mb.has(id)) res.removed.push(descOf(el));
  for (const [id, a] of ma) {
    const b = mb.get(id);
    if (!b) continue;
    if (shortType(a) !== shortType(b)) res.retyped.push({ id, from: shortType(a), to: shortType(b) });
    else if (!isFlow(a) && (a.name || '') !== (b.name || '')) res.renamed.push({ id, from: a.name || '', to: b.name || '' });
    if (isFlow(a) && isFlow(b)) {
      const ea = `${a.sourceRef && a.sourceRef.id}->${a.targetRef && a.targetRef.id}`;
      const eb = `${b.sourceRef && b.sourceRef.id}->${b.targetRef && b.targetRef.id}`;
      if (ea !== eb) res.rewired.push({ id, from: ea, to: eb });
    }
  }
  return res;
}

// Find flow elements whose name or type contains the term (case-insensitive).
export async function findModel(xml, term) {
  const { defs } = await parseBpmn(xml);
  const t = (term || '').toLowerCase();
  const out = [];
  for (const c of containersOf(defs)) {
    for (const el of c.flowElements || []) {
      const name = (el.name || '').toLowerCase();
      const type = shortType(el).toLowerCase();
      if (!t || name.includes(t) || type.includes(t)) out.push(descOf(el));
    }
  }
  return out;
}

// Every Process container, recursively (process + nested sub-processes).
function containersOf(defs) {
  const out = [];
  const collect = (c) => {
    if (!c.flowElements) return;
    out.push(c);
    for (const el of c.flowElements) if (el.flowElements) collect(el);
  };
  for (const root of defs.rootElements || []) {
    if (shortType(root) === 'Process') collect(root);
  }
  return out;
}

// bpmn-auto-layout draws edges from each node's incoming/outgoing refs, not from
// sequenceFlow source/target. Derive them so the model only writes sequenceFlows
// and we still guarantee the arrows (and avoid the missing-ref layout crash).
function normalizeFlowRefs(defs) {
  for (const c of containersOf(defs)) {
    for (const el of c.flowElements) {
      if (isFlowNode(el)) { el.incoming = []; el.outgoing = []; }
    }
    for (const fe of c.flowElements) {
      if (shortType(fe) !== 'SequenceFlow') continue;
      const { sourceRef: s, targetRef: t } = fe;
      if (s && isFlowNode(s)) s.outgoing.push(fe);
      if (t && isFlowNode(t)) t.incoming.push(fe);
    }
  }
}

// --- Swimlane layout: collaborations (pools, black-box pools, message flows) and
// processes with lanes. bpmn-auto-layout knows neither lanes nor pools, so these
// are laid out here. A plain process (no lanes, no collaboration) still goes to
// bpmn-auto-layout.
//
// Norm (OMG BPMN 2.0.2): every participant is drawn, black-box pools included;
// lanes partition their pool; each node sits inside the lane that lists it;
// sequence flows stay inside their pool; message flows join two pools, with their
// ends on the shapes' borders.
// Modelling conventions on top of the norm: flow runs left to right (only loops
// point back); each branch of a gateway gets its own row inside the lane; edges
// are orthogonal, go around nodes and avoid sharing a segment; black-box pools
// sit above the pools that have a process.

const POOL_LABEL_W = 30;   // pool name band
const LANE_LABEL_W = 30;   // lane name band
const PAD = 30;            // free space between the label bands and the first column
const COL_W = 150;         // column pitch (a task is 100 wide: 50 left for edges)
const ROW_H = 120;         // row pitch inside a lane
const BAND_PAD = 20;       // space above the first and below the last row of a lane
const BLACKBOX_H = 100;    // height of a black-box pool
const POOL_GAP = 60;       // vertical gap between pools
const MIN_POOL_W = 600;
const GRID = 10;           // routing grid; all node centres and borders of lanes/pools sit on it
const CLEAR = 5;           // extra clearance around a node for routing
const BEND = 8;            // cost of a bend, in grid steps
const SHARE = 100;         // cost of running along another edge, per step (above CROSS)
const CROSS = 60;          // cost of crossing another edge (a 600px detour)

const lanesOf = (proc) => {
  const out = [];
  for (const ls of proc.laneSets || []) for (const lane of ls.lanes || []) out.push(lane);
  return out;
};

function allElementsById(defs) {
  const map = new Map();
  const add = (el) => { if (el && el.id) map.set(el.id, el); };
  for (const root of defs.rootElements || []) {
    if (shortType(root) === 'Collaboration') {
      for (const p of root.participants || []) add(p);
      for (const mf of root.messageFlows || []) add(mf);
    }
    if (shortType(root) === 'Process') {
      const walk = (c) => {
        for (const ls of c.laneSets || []) for (const lane of ls.lanes || []) add(lane);
        for (const el of c.flowElements || []) { add(el); if (el.flowElements) walk(el); }
      };
      add(root); walk(root);
    }
  }
  return map;
}

// Read a laid-out plane down to plain numbers, so we can rebuild DI in the final
// document referencing the final document's own elements.
function readPlaneCoords(plane) {
  const shapes = [];
  const edges = [];
  for (const pe of plane.planeElement || []) {
    if (localName(pe) === 'BPMNShape' && pe.bounds && pe.bpmnElement) {
      shapes.push({ id: pe.bpmnElement.id, x: pe.bounds.x, y: pe.bounds.y, width: pe.bounds.width, height: pe.bounds.height, isExpanded: pe.isExpanded === true });
    } else if (localName(pe) === 'BPMNEdge' && pe.bpmnElement) {
      edges.push({ id: pe.bpmnElement.id, waypoints: (pe.waypoint || []).map((w) => ({ x: w.x, y: w.y })) });
    }
  }
  return { shapes, edges };
}

function addPlaneCoords(moddle, plane, elemById, data, dx, dy) {
  for (const s of data.shapes) {
    const el = elemById.get(s.id);
    if (!el) continue;
    const shape = moddle.create('bpmndi:BPMNShape', { id: el.id + '_di', bpmnElement: el, bounds: moddle.create('dc:Bounds', { x: s.x + dx, y: s.y + dy, width: s.width, height: s.height }) });
    if (s.isExpanded) shape.isExpanded = true;
    plane.planeElement.push(shape);
  }
  for (const e of data.edges) {
    const el = elemById.get(e.id);
    if (!el) continue;
    const waypoint = e.waypoints.map((p) => moddle.create('dc:Point', { x: p.x + dx, y: p.y + dy }));
    plane.planeElement.push(moddle.create('bpmndi:BPMNEdge', { id: el.id + '_di', bpmnElement: el, waypoint }));
  }
}

async function singleProcessXml(semXml, processId) {
  const m = new BpmnModdle();
  const { rootElement: d } = await m.fromXML(semXml);
  d.rootElements = (d.rootElements || []).filter((r) => shortType(r) === 'Process' && r.id === processId);
  d.diagrams = [];
  const { xml } = await m.toXML(d);
  return xml;
}

// --- Orthogonal router on a grid (A*, with bend / shared-segment costs) ---

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // right, down, left, up

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (MinHeap.less(a[i], a[p])) { [a[i], a[p]] = [a[p], a[i]]; i = p; } else break;
    }
  }
  pop() {
    const a = this.a; const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && MinHeap.less(a[l], a[m])) m = l;
        if (r < a.length && MinHeap.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]]; i = m;
      }
    }
    return top;
  }
  static less(x, y) { return x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]); }
}

// A routing area: a grid over a rectangle, the cells covered by nodes, and the
// cells already used by routed edges (per orientation).
function makeGrid(x0, y0, x1, y1) {
  const W = Math.round((x1 - x0) / GRID) + 1;
  const H = Math.round((y1 - y0) / GRID) + 1;
  return { x0, y0, W, H, blocked: new Uint8Array(W * H), occH: new Uint16Array(W * H), occV: new Uint16Array(W * H) };
}
const gIdx = (g, gx, gy) => gy * g.W + gx;
const toGx = (g, x) => Math.round((x - g.x0) / GRID);
const toGy = (g, y) => Math.round((y - g.y0) / GRID);
const inGrid = (g, gx, gy) => gx >= 0 && gy >= 0 && gx < g.W && gy < g.H;

function blockRect(g, r) {
  const ax = Math.ceil((r.x - CLEAR - g.x0) / GRID), bx = Math.floor((r.x + r.width + CLEAR - g.x0) / GRID);
  const ay = Math.ceil((r.y - CLEAR - g.y0) / GRID), by = Math.floor((r.y + r.height + CLEAR - g.y0) / GRID);
  for (let gy = Math.max(0, ay); gy <= Math.min(g.H - 1, by); gy++) {
    for (let gx = Math.max(0, ax); gx <= Math.min(g.W - 1, bx); gx++) g.blocked[gIdx(g, gx, gy)] = 1;
  }
}

// Block only the grid points strictly inside r (boundary events: they sit on
// their host's border, so their clearance would close the host's own ports).
function blockInside(g, r) {
  for (let gy = Math.max(0, Math.floor((r.y - g.y0) / GRID) + 1); gy <= Math.min(g.H - 1, Math.ceil((r.y + r.height - g.y0) / GRID) - 1); gy++) {
    for (let gx = Math.max(0, Math.floor((r.x - g.x0) / GRID) + 1); gx <= Math.min(g.W - 1, Math.ceil((r.x + r.width - g.x0) / GRID) - 1); gx++) g.blocked[gIdx(g, gx, gy)] = 1;
  }
}

// Mark the grid cells a polyline runs over, so later edges avoid sharing them.
// Segments start and end on node borders, which need not sit on the grid: only
// the grid points between the ends are marked.
function occupy(g, pts, d = 1) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const horiz = a.y === b.y;
    const fixed = horiz ? (a.y - g.y0) / GRID : (a.x - g.x0) / GRID;
    if (Math.abs(fixed - Math.round(fixed)) > 1e-6) continue; // off-grid line
    const lo = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const o = horiz ? g.x0 : g.y0;
    for (let k = Math.ceil((lo - o) / GRID); k <= Math.floor((hi - o) / GRID); k++) {
      const gx = horiz ? k : Math.round(fixed), gy = horiz ? Math.round(fixed) : k;
      if (!inGrid(g, gx, gy)) continue;
      if (horiz) g.occH[gIdx(g, gx, gy)] += d; else g.occV[gIdx(g, gx, gy)] += d;
    }
  }
}

// Number of points where a horizontal segment of one polyline crosses a vertical
// segment of another, strictly inside both (touching at an end does not count).
function crossingCount(polys) {
  const H = [], V = [];
  polys.forEach((pts, k) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (a.y === b.y && a.x !== b.x) H.push({ k, y: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
      else if (a.x === b.x && a.y !== b.y) V.push({ k, x: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
    }
  });
  let n = 0;
  for (const h of H) for (const v of V) {
    if (h.k !== v.k && v.x > h.lo && v.x < h.hi && h.y > v.lo && h.y < v.hi) n++;
  }
  return n;
}
// Length of segments that two polylines run along together (segments are
// grouped by the line they lie on, so only segments on the same line compare).
function sharedLength(polys) {
  const lines = new Map();
  polys.forEach((pts, k) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      let key, lo, hi;
      if (a.y === b.y && a.x !== b.x) { key = 'h' + a.y; lo = Math.min(a.x, b.x); hi = Math.max(a.x, b.x); }
      else if (a.x === b.x && a.y !== b.y) { key = 'v' + a.x; lo = Math.min(a.y, b.y); hi = Math.max(a.y, b.y); }
      else continue;
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({ k, lo, hi });
    }
  });
  let n = 0;
  for (const segs of lines.values()) {
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i], t = segs[j];
      if (s.k !== t.k) n += Math.max(0, Math.min(s.hi, t.hi) - Math.max(s.lo, t.lo));
    }
  }
  return n;
}

// Ports of a node: the point on its border and the first free grid point outside
// it, with the direction a route leaves (or enters) through that side.
function portsOf(r) {
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const right = Math.floor((r.x + r.width + CLEAR) / GRID) * GRID + GRID;
  const left = Math.ceil((r.x - CLEAR) / GRID) * GRID - GRID;
  const bottom = Math.floor((r.y + r.height + CLEAR) / GRID) * GRID + GRID;
  const top = Math.ceil((r.y - CLEAR) / GRID) * GRID - GRID;
  return {
    right: { border: { x: r.x + r.width, y: cy }, grid: { x: right, y: cy }, dir: 0 },
    bottom: { border: { x: cx, y: r.y + r.height }, grid: { x: cx, y: bottom }, dir: 1 },
    left: { border: { x: r.x, y: cy }, grid: { x: left, y: cy }, dir: 2 },
    top: { border: { x: cx, y: r.y }, grid: { x: cx, y: top }, dir: 3 },
  };
}

// starts: [{ grid:{x,y}, dir, cost, border? }]; goals: same shape, where dir is
// the direction of travel when arriving. Returns the polyline (border points
// included) or null.
function route(g, starts, goals) {
  const goalAt = new Map();
  let gxMin = Infinity, gxMax = -Infinity, gyMin = Infinity, gyMax = -Infinity;
  for (const q of goals) {
    const gx = toGx(g, q.grid.x), gy = toGy(g, q.grid.y);
    if (!inGrid(g, gx, gy) || g.blocked[gIdx(g, gx, gy)]) continue;
    const key = gIdx(g, gx, gy) * 4 + q.dir;
    if (!goalAt.has(key) || goalAt.get(key).cost > q.cost) goalAt.set(key, q);
    gxMin = Math.min(gxMin, gx); gxMax = Math.max(gxMax, gx); gyMin = Math.min(gyMin, gy); gyMax = Math.max(gyMax, gy);
  }
  if (!goalAt.size) return null;
  const h = (gx, gy) => Math.max(0, gxMin - gx, gx - gxMax) + Math.max(0, gyMin - gy, gy - gyMax);

  const N = g.W * g.H * 4;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const startOf = new Map();
  const heap = new MinHeap();
  let seq = 0;
  for (const s of starts) {
    const gx = toGx(g, s.grid.x), gy = toGy(g, s.grid.y);
    if (!inGrid(g, gx, gy) || g.blocked[gIdx(g, gx, gy)]) continue;
    const i = gIdx(g, gx, gy);
    const st = i * 4 + s.dir;
    // a port another edge already leaves through counts as a shared segment
    const horiz = s.dir === 0 || s.dir === 2;
    const c = s.cost + SHARE * (horiz ? g.occH[i] : g.occV[i]) + CROSS * (horiz ? g.occV[i] : g.occH[i]);
    if (c < dist[st]) { dist[st] = c; startOf.set(st, s); heap.push([c + h(gx, gy), seq++, st]); }
  }
  const FINAL = -1;
  let best = null;
  while (heap.size) {
    const [f, , st, fin] = heap.pop();
    if (fin === FINAL) { best = st; break; }
    const cell = st >> 2, d = st & 3;
    const gx = cell % g.W, gy = (cell - gx) / g.W;
    const gcost = dist[st];
    if (f - h(gx, gy) > gcost + 1e-9) continue; // stale entry
    const goal = goalAt.get(st);
    if (goal) heap.push([gcost + goal.cost, seq++, st, FINAL]);
    for (let nd = 0; nd < 4; nd++) {
      if (nd === ((d + 2) & 3)) continue; // no U-turn
      const nx = gx + DIRS[nd][0], ny = gy + DIRS[nd][1];
      if (!inGrid(g, nx, ny)) continue;
      const ni = gIdx(g, nx, ny);
      if (g.blocked[ni]) continue;
      const horiz = nd === 0 || nd === 2;
      const c = 1 + (nd !== d ? BEND : 0) + SHARE * (horiz ? g.occH[ni] : g.occV[ni]) + CROSS * (horiz ? g.occV[ni] : g.occH[ni]);
      const ns = ni * 4 + nd;
      if (gcost + c < dist[ns]) { dist[ns] = gcost + c; prev[ns] = st; heap.push([gcost + c + h(nx, ny), seq++, ns]); }
    }
  }
  if (best === null) return null;

  const cells = [];
  let st = best;
  while (st !== -1) { cells.push(st); if (startOf.has(st)) break; st = prev[st]; }
  cells.reverse();
  const pts = cells.map((s) => { const cell = s >> 2; const gx = cell % g.W; return { x: g.x0 + gx * GRID, y: g.y0 + ((cell - gx) / g.W) * GRID }; });
  const s0 = startOf.get(cells[0]);
  const q = goalAt.get(best);
  if (s0.border) pts.unshift(s0.border);
  if (q.border) pts.push(q.border);
  return simplify(pts);
}

function simplify(pts) {
  const out = [];
  for (const p of pts) {
    if (out.length && out[out.length - 1].x === p.x && out[out.length - 1].y === p.y) continue;
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) out.splice(out.length - 2, 1);
      else break;
    }
  }
  return out;
}

const itemSize = (el) => {
  const t = shortType(el);
  if (t === 'DataObjectReference') return { width: 36, height: 50 };
  if (t === 'DataStoreReference') return { width: 50, height: 50 };
  return sizeFor(t);
};
const isGatewayEl = (el) => /Gateway$/.test(shortType(el));
const isBoundary = (el) => shortType(el) === 'BoundaryEvent';

// Sides a sequence flow may use: tasks and events leave right / enter left
// (top and bottom cost extra); gateways use right, top and bottom freely.
function sourcePorts(el, r, edge) {
  const p = portsOf(r);
  if (isBoundary(el)) return [{ ...(p[edge] || p.bottom), cost: 0 }];
  const side = isGatewayEl(el) ? 0 : 4;
  return [{ ...p.right, cost: 0 }, { ...p.top, cost: side }, { ...p.bottom, cost: side }];
}
function targetPorts(el, r) {
  const p = portsOf(r);
  const side = isGatewayEl(el) ? 0 : 4;
  // arriving direction: into the node
  return [{ ...p.left, dir: 0, cost: 0 }, { ...p.top, dir: 1, cost: side }, { ...p.bottom, dir: 3, cost: side }];
}

// Straight orthogonal fallback when the router finds no path (should not happen:
// rows and columns always leave channels between nodes).
function fallbackRoute(a, b) {
  const ay = a.y + a.height / 2, by = b.y + b.height / 2;
  const ax = a.x + a.width, bx = b.x;
  if (Math.abs(ay - by) < 1) return [{ x: ax, y: ay }, { x: bx, y: by }];
  const mx = Math.round((ax + bx) / 2);
  return [{ x: ax, y: ay }, { x: mx, y: ay }, { x: mx, y: by }, { x: bx, y: by }];
}

// Lay out one process inside its pool (or, with no pool, its lane stack).
// Coordinates are relative to the pool's top-left corner.
function layoutSwimlaneProcess(proc, opts = {}) {
  const lanes = lanesOf(proc);
  const elems = proc.flowElements || [];
  const nodes = elems.filter((el) => isFlowNode(el) && !isBoundary(el));
  const boundaries = elems.filter((el) => isBoundary(el) && el.attachedToRef);
  const flows = elems.filter((el) => shortType(el) === 'SequenceFlow' && el.sourceRef && el.targetRef);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const hostOf = new Map(boundaries.map((bd) => [bd.id, bd.attachedToRef.id]));
  // structural source: a boundary event's flows leave from its host's column
  const from = (f) => hostOf.get(f.sourceRef.id) || f.sourceRef.id;
  const graphFlows = flows.filter((f) => nodeIds.has(from(f)) && nodeIds.has(f.targetRef.id));
  const outOf = new Map(nodes.map((n) => [n.id, []]));
  // a host's own outgoing flows come before the ones leaving its boundary events
  for (const f of graphFlows) if (!hostOf.has(f.sourceRef.id)) outOf.get(from(f)).push(f);
  for (const f of graphFlows) if (hostOf.has(f.sourceRef.id)) outOf.get(from(f)).push(f);

  // 1) loops: flows back to a node still on the DFS stack
  const back = new Set();
  const state = new Map();
  const dfs = (id) => {
    state.set(id, 1);
    for (const f of outOf.get(id)) {
      const t = f.targetRef.id;
      if (state.get(t) === 1) back.add(f.id);
      else if (!state.has(t)) dfs(t);
    }
    state.set(id, 2);
  };
  for (const n of nodes) if (shortType(n) === 'StartEvent' && !state.has(n.id)) dfs(n.id);
  for (const n of nodes) if (!state.has(n.id)) dfs(n.id);
  const fwd = graphFlows.filter((f) => !back.has(f.id));

  // 2) columns: longest path over forward flows (Kahn, document order)
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const f of fwd) indeg.set(f.targetRef.id, indeg.get(f.targetRef.id) + 1);
  const col = new Map();
  const topo = [];
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  for (const id of queue) col.set(id, 0);
  while (queue.length) {
    const id = queue.shift();
    topo.push(id);
    for (const f of outOf.get(id)) {
      if (back.has(f.id)) continue;
      const t = f.targetRef.id;
      col.set(t, Math.max(col.get(t) || 0, col.get(id) + 1));
      indeg.set(t, indeg.get(t) - 1);
      if (indeg.get(t) === 0) queue.push(t);
    }
  }

  // 3) tracks: the first outgoing flow keeps the node's track, the others open
  //    new ones. A track is a left-to-right chain, so (column, track) is unique.
  const track = new Map();
  const edgeTrack = new Map();
  let nextTrack = 0;
  // at a gateway split, a branch whose nodes exchange messages with a pool above
  // goes first (upper row), one that talks to a pool below goes last, so the
  // message flow does not cross the other branches. A boundary event's host
  // keeps its own flow first: the exception path never takes the task's row.
  const mfSide = opts.mfSide || new Map();
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const fwdIn = new Map(nodes.map((n) => [n.id, 0]));
  for (const f of fwd) fwdIn.set(f.targetRef.id, fwdIn.get(f.targetRef.id) + 1);
  const branchSide = (f) => {
    let s = 0;
    const seen = new Set();
    for (let id = f.targetRef.id; id && fwdIn.get(id) === 1 && !seen.has(id);) {
      seen.add(id);
      s += mfSide.get(id) || 0;
      const next = (outOf.get(id) || []).find((o) => !back.has(o.id));
      id = next && next.targetRef.id;
    }
    return Math.sign(s);
  };
  for (const id of topo) {
    const ins = fwd.filter((f) => f.targetRef.id === id).map((f) => edgeTrack.get(f.id));
    track.set(id, ins.length ? Math.min(...ins) : nextTrack++);
    const outs = outOf.get(id).filter((f) => !back.has(f.id));
    const split = outs.length > 1 && isGatewayEl(nodeById.get(id));
    const sides = new Map(outs.map((f) => [f.id, split ? branchSide(f) : 0]));
    outs.sort((p, q) => sides.get(q.id) - sides.get(p.id)); // stable: document order otherwise
    outs.forEach((f, i) => edgeTrack.set(f.id, i === 0 ? track.get(id) : nextTrack++));
  }

  // 3b) data objects and stores: in the column and lane of the node that writes
  //     (or else reads) them, on a row of their own, so they stay inside the pool.
  const laneOfNode = new Map();
  for (const lane of lanes) for (const ref of lane.flowNodeRef || []) if (!laneOfNode.has(ref.id)) laneOfNode.set(ref.id, lane);
  const dataRefs = elems.filter((el) => /^Data(Object|Store)Reference$/.test(shortType(el)));
  const dataAssocs = [];
  for (const n of [...nodes, ...boundaries]) {
    for (const a of n.dataOutputAssociations || []) if (a.targetRef) dataAssocs.push({ el: a, from: n, to: a.targetRef });
    for (const a of n.dataInputAssociations || []) for (const src of a.sourceRef || []) { dataAssocs.push({ el: a, from: src, to: n }); break; }
  }
  for (const d of dataRefs) {
    const link = dataAssocs.find((x) => x.to.id === d.id) || dataAssocs.find((x) => x.from.id === d.id);
    const anchor = link ? (link.to.id === d.id ? link.from : link.to) : null;
    const host = anchor && (hostOf.get(anchor.id) || anchor.id);
    col.set(d.id, host && col.has(host) ? col.get(host) : 0);
    track.set(d.id, nextTrack++);
    if (host && laneOfNode.has(host)) laneOfNode.set(d.id, laneOfNode.get(host));
  }

  // 4) bands: one per lane (in lane order) plus one for nodes in no lane; inside a
  //    band, tracks whose column spans do not overlap share a row.
  const bands = lanes.map((lane) => ({ lane, nodes: [] }));
  const orphan = { lane: null, nodes: [] };
  for (const n of [...nodes, ...dataRefs]) {
    const lane = laneOfNode.get(n.id);
    (lane ? bands[lanes.indexOf(lane)] : orphan).nodes.push(n);
  }
  if (orphan.nodes.length || !bands.length) bands.push(orphan);
  const rowOf = new Map();
  for (const band of bands) {
    const spans = new Map();
    for (const n of band.nodes) {
      const t = track.get(n.id), c = col.get(n.id);
      const s = spans.get(t) || { min: c, max: c };
      spans.set(t, { min: Math.min(s.min, c), max: Math.max(s.max, c) });
    }
    const rows = [];
    for (const t of [...spans.keys()].sort((a, b) => a - b)) {
      const s = spans.get(t);
      let r = rows.findIndex((used) => used.every((u) => s.max < u.min || s.min > u.max));
      if (r === -1) { r = rows.length; rows.push([]); }
      rows[r].push(s);
      for (const n of band.nodes) if (track.get(n.id) === t) rowOf.set(n.id, r);
    }
    band.rows = Math.max(rows.length, 1);
    band.height = band.rows * ROW_H + BAND_PAD * 2;
  }

  // 5) geometry
  const hasLanes = lanes.length > 0;
  const contentLeft = POOL_LABEL_W + (hasLanes ? LANE_LABEL_W : 0) + PAD;
  const nCols = Math.max(0, ...col.values()) + 1;
  const width = Math.max(MIN_POOL_W, contentLeft + nCols * COL_W);
  const shapes = [];
  const boxes = new Map();
  let top = 0;
  for (const band of bands) {
    if (band.lane) shapes.push({ el: band.lane, x: POOL_LABEL_W, y: top, width: width - POOL_LABEL_W, height: band.height, isHorizontal: true });
    for (const n of band.nodes) {
      const { width: w, height: hh } = itemSize(n);
      const cx = contentLeft + col.get(n.id) * COL_W + 50;
      const cy = top + BAND_PAD + rowOf.get(n.id) * ROW_H + ROW_H / 2;
      const b = { x: cx - w / 2, y: cy - hh / 2, width: w, height: hh };
      boxes.set(n.id, b);
      shapes.push({ el: n, ...b });
    }
    top += band.height;
  }
  const height = top;
  // boundary events sit on their host's border, without overlapping each other:
  // two on the bottom edge, two on the top edge, then the right and left edges
  const perHost = new Map();
  const edgeOf = new Map();
  for (const bd of boundaries) {
    const host = boxes.get(bd.attachedToRef.id);
    if (!host) continue;
    const k = perHost.get(bd.attachedToRef.id) || 0;
    perHost.set(bd.attachedToRef.id, k + 1);
    const hx = host.x + host.width / 2, hy = host.y + host.height / 2;
    const dx = Math.min(20, Math.max(0, host.width / 2 - 18)); // keeps centres on the grid
    const slots = [
      ['bottom', hx - dx, host.y + host.height], ['bottom', hx + dx, host.y + host.height],
      ['top', hx - dx, host.y], ['top', hx + dx, host.y],
      ['right', host.x + host.width, hy], ['left', host.x, hy],
    ];
    const [edge, cx, cy] = slots[k % slots.length];
    edgeOf.set(bd.id, edge);
    const b = { x: cx - 18, y: cy - 18, width: 36, height: 36 };
    boxes.set(bd.id, b);
    shapes.push({ el: bd, ...b });
  }

  // 6) sequence flows: forward flows first, loops last, each in document order.
  //    `reserved` are polylines already drawn over this pool (message flows), in
  //    pool coordinates: routes pay to cross them.
  const routeEdges = (reserved = []) => {
    const g = makeGrid(contentLeft - PAD + GRID, GRID, width - GRID, height - GRID);
    for (const n of [...nodes, ...dataRefs]) blockRect(g, boxes.get(n.id));
    for (const bd of boundaries) if (boxes.has(bd.id)) blockInside(g, boxes.get(bd.id));
    for (const pts of reserved) occupy(g, pts);
    const jobs = [];
    const ordered = [...flows.filter((f) => !back.has(f.id)), ...flows.filter((f) => back.has(f.id))];
    for (const f of ordered) {
      const a = boxes.get(f.sourceRef.id), b = boxes.get(f.targetRef.id);
      if (!a || !b) continue;
      jobs.push({ el: f, ends: [f.sourceRef.id, f.targetRef.id], run: () => route(g, sourcePorts(f.sourceRef, a, edgeOf.get(f.sourceRef.id)), targetPorts(f.targetRef, b)) || fallbackRoute(a, b) });
    }
    // data associations, from any side to any side
    for (const x of dataAssocs) {
      const a = boxes.get(x.from.id), b = boxes.get(x.to.id);
      if (!a || !b || jobs.some((j) => j.el === x.el)) continue;
      const pa = portsOf(a), pb = portsOf(b);
      const starts = Object.values(pa).map((p) => ({ ...p, cost: 0 }));
      const goals = Object.values(pb).map((p) => ({ ...p, dir: (p.dir + 2) & 3, cost: 0 }));
      jobs.push({ el: x.el, ends: [x.from.id, x.to.id], run: () => route(g, starts, goals) || fallbackRoute(a, b) });
    }
    for (const j of jobs) { j.points = j.run(); occupy(g, j.points); }

    // repair: an edge that crosses another (or runs along it) is rerouted together
    // with an edge that shares one of its nodes, in the opposite order: the one
    // routed later goes first and takes the port it needs. The new pair is kept
    // only if crossings go down without more shared length, or shared length goes
    // down without more crossings; otherwise the old routes come back as they were.
    // Deterministic: fixed order, at most three passes.
    const score = () => {
      const polys = [...reserved, ...jobs.map((j) => j.points)];
      return { cross: crossingCount(polys), shared: sharedLength(polys) };
    };
    let cur = score();
    for (let pass = 0; pass < 3 && (cur.cross > 0 || cur.shared > 0); pass++) {
      let improved = false;
      for (let i = 0; i < jobs.length; i++) {
        const e = jobs[i];
        const others = [...reserved, ...jobs.filter((j) => j !== e).map((j) => j.points)];
        if (crossingCount([e.points, ...others]) - crossingCount(others) === 0 && sharedLength([e.points, ...others]) - sharedLength(others) === 0) continue;
        for (let k = 0; k < jobs.length; k++) {
          const x = jobs[k];
          if (x === e || !x.ends.some((id) => e.ends.includes(id))) continue;
          const [first, second] = k > i ? [x, e] : [e, x];
          const old = [e.points, x.points];
          occupy(g, e.points, -1); occupy(g, x.points, -1);
          first.points = first.run(); occupy(g, first.points);
          second.points = second.run(); occupy(g, second.points);
          const next = score();
          if ((next.cross < cur.cross && next.shared <= cur.shared) || (next.cross <= cur.cross && next.shared < cur.shared)) { cur = next; improved = true; break; }
          occupy(g, e.points, -1); occupy(g, x.points, -1);
          [e.points, x.points] = old;
          occupy(g, e.points); occupy(g, x.points);
        }
      }
      if (!improved) break;
    }
    return jobs.map((j) => ({ el: j.el, points: j.points }));
  };
  return { width, height, shapes, boxes, routeEdges };
}

// Message flows: routed over the whole collaboration, around every node, before
// the sequence flows (which then pay to cross them). An end on a pool lands on
// the pool border that faces the other end.
function routeMessageFlows(collab, abs, planeW, planeH, atomBoxes) {
  const g = makeGrid(0, 0, planeW, planeH);
  for (const r of atomBoxes) blockRect(g, r);
  const out = [];
  const isPool = (el) => shortType(el) === 'Participant';
  const ends = (el, r, other, asSource) => {
    const below = r.y + r.height / 2 < other.y + other.height / 2; // this end is above the other
    if (isPool(el)) {
      const y = below ? r.y + r.height : r.y;
      const pts = [];
      for (let x = Math.ceil((r.x + GRID) / GRID) * GRID; x <= r.x + r.width - GRID; x += GRID) {
        pts.push({ grid: { x, y }, dir: asSource ? (below ? 1 : 3) : (below ? 3 : 1), cost: 0 });
      }
      return pts;
    }
    const p = portsOf(r);
    const side = below ? p.bottom : p.top;
    const list = [{ ...side, cost: 0 }];
    if (r.width >= 80) for (const dx of [-20, 20]) {
      list.push({ border: { x: side.border.x + dx, y: side.border.y }, grid: { x: side.grid.x + dx, y: side.grid.y }, cost: 1 });
    }
    return list.map((q) => ({ ...q, dir: asSource ? (below ? 1 : 3) : (below ? 3 : 1) }));
  };
  for (const mf of collab.messageFlows || []) {
    const s = mf.sourceRef && abs.get(mf.sourceRef.id);
    const t = mf.targetRef && abs.get(mf.targetRef.id);
    if (!s || !t) continue;
    const pts = route(g, ends(mf.sourceRef, s, t, true), ends(mf.targetRef, t, s, false));
    if (!pts) continue;
    occupy(g, pts);
    out.push({ el: mf, points: pts });
  }
  return out;
}

async function harvestDrillDowns(moddle, defs, elemById, semXml, proc, layoutProcess) {
  const hasSub = (proc.flowElements || []).some((el) => isSubProcess(el));
  if (!hasSub) return;
  const lm = new BpmnModdle();
  const { rootElement: laid } = await lm.fromXML(await layoutProcess(await singleProcessXml(semXml, proc.id)));
  for (const d of laid.diagrams || []) {
    if (!d.plane || !d.plane.bpmnElement || d.plane.bpmnElement.id === proc.id) continue;
    const sub = elemById.get(d.plane.bpmnElement.id);
    if (!sub) continue;
    const subPlane = moddle.create('bpmndi:BPMNPlane', { id: 'BPMNPlane_' + sub.id, bpmnElement: sub, planeElement: [] });
    addPlaneCoords(moddle, subPlane, elemById, readPlaneCoords(d.plane), 0, 0);
    defs.diagrams.push(moddle.create('bpmndi:BPMNDiagram', { id: 'BPMNDiagram_' + sub.id, plane: subPlane }));
  }
}

function emit(moddle, plane, laid, dx, dy, widthOverride) {
  for (const s of laid.shapes) {
    const w = s.isHorizontal && widthOverride ? widthOverride - s.x : s.width;
    const shape = moddle.create('bpmndi:BPMNShape', {
      id: s.el.id + '_di', bpmnElement: s.el,
      bounds: moddle.create('dc:Bounds', { x: s.x + dx, y: s.y + dy, width: w, height: s.height }),
    });
    if (s.isHorizontal) shape.isHorizontal = true;
    plane.planeElement.push(shape);
  }
}
function emitEdges(moddle, plane, edges) {
  for (const e of edges) {
    plane.planeElement.push(moddle.create('bpmndi:BPMNEdge', {
      id: e.el.id + '_di', bpmnElement: e.el,
      waypoint: e.points.map((p) => moddle.create('dc:Point', { x: p.x, y: p.y })),
    }));
  }
}
const shiftPts = (pts, dx, dy) => pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));

async function generateSwimlaneLayout(semXml, layoutProcess) {
  const moddle = new BpmnModdle();
  const { rootElement: defs } = await moddle.fromXML(semXml);
  const elemById = allElementsById(defs);
  const collab = (defs.rootElements || []).find((r) => shortType(r) === 'Collaboration');
  const procs = (defs.rootElements || []).filter((r) => shortType(r) === 'Process');

  if (!collab) {
    // a process with lanes: the lane stack, no pool shape
    const proc = procs.find((p) => lanesOf(p).length) || procs[0];
    const plane = moddle.create('bpmndi:BPMNPlane', { id: 'BPMNPlane_' + proc.id, bpmnElement: proc, planeElement: [] });
    defs.diagrams = [moddle.create('bpmndi:BPMNDiagram', { id: 'BPMNDiagram_' + proc.id, plane })];
    const laid = layoutSwimlaneProcess(proc);
    emit(moddle, plane, laid, 0, 0);
    emitEdges(moddle, plane, laid.routeEdges());
    await harvestDrillDowns(moddle, defs, elemById, semXml, proc, layoutProcess);
    return (await moddle.toXML(defs, { format: true })).xml;
  }

  const plane = moddle.create('bpmndi:BPMNPlane', { id: 'BPMNPlane_' + collab.id, bpmnElement: collab, planeElement: [] });
  defs.diagrams = [moddle.create('bpmndi:BPMNDiagram', { id: 'BPMNDiagram_' + collab.id, plane })];
  const participants = collab.participants || [];
  const blackBoxes = participants.filter((p) => !p.processRef);
  const whiteBoxes = participants.filter((p) => p.processRef);
  // which side each node's message flows leave to: +1 a pool above, -1 below
  const stack = [...blackBoxes, ...whiteBoxes];
  const poolIdx = new Map();
  stack.forEach((p, i) => {
    poolIdx.set(p.id, i);
    for (const el of (p.processRef && p.processRef.flowElements) || []) poolIdx.set(el.id, i);
  });
  const mfSide = new Map();
  for (const mf of collab.messageFlows || []) {
    const s = mf.sourceRef && mf.sourceRef.id, t = mf.targetRef && mf.targetRef.id;
    if (!poolIdx.has(s) || !poolIdx.has(t) || poolIdx.get(s) === poolIdx.get(t)) continue;
    for (const [me, other] of [[s, t], [t, s]]) mfSide.set(me, (mfSide.get(me) || 0) + Math.sign(poolIdx.get(me) - poolIdx.get(other)));
  }
  const laidOf = new Map(whiteBoxes.map((p) => [p.id, layoutSwimlaneProcess(p.processRef, { mfSide })]));
  const poolW = Math.max(MIN_POOL_W, ...[...laidOf.values()].map((l) => l.width));

  const abs = new Map(); // element id -> absolute bounds
  const atomBoxes = [];
  const poolTop = new Map();
  let y = 0;
  for (const p of blackBoxes) {
    const b = { x: 0, y, width: poolW, height: BLACKBOX_H };
    emit(moddle, plane, { shapes: [{ el: p, ...b, isHorizontal: true }] }, 0, 0);
    abs.set(p.id, b);
    y += BLACKBOX_H + POOL_GAP;
  }
  for (const p of whiteBoxes) {
    const laid = laidOf.get(p.id);
    const b = { x: 0, y, width: poolW, height: laid.height };
    emit(moddle, plane, { shapes: [{ el: p, ...b, isHorizontal: true }] }, 0, 0);
    abs.set(p.id, b);
    emit(moddle, plane, laid, 0, y, poolW);
    for (const s of laid.shapes) {
      if (s.isHorizontal) continue;
      const sb = { x: s.x, y: s.y + y, width: s.width, height: s.height };
      abs.set(s.el.id, sb);
      if (!isBoundary(s.el)) atomBoxes.push(sb);
    }
    poolTop.set(p.id, y);
    y += laid.height + POOL_GAP;
  }
  // message flows first, around the nodes; then each process's sequence flows,
  // which pay to cross them
  const planeH = Math.max(GRID, y - POOL_GAP);
  const msgEdges = routeMessageFlows(collab, abs, poolW, planeH, atomBoxes);
  const flowEdges = [];
  for (const p of whiteBoxes) {
    const py = poolTop.get(p.id);
    const reserved = msgEdges.map((e) => shiftPts(e.points, 0, -py));
    for (const e of laidOf.get(p.id).routeEdges(reserved)) flowEdges.push({ el: e.el, points: shiftPts(e.points, 0, py) });
  }
  emitEdges(moddle, plane, flowEdges);
  emitEdges(moddle, plane, msgEdges);
  for (const p of whiteBoxes) await harvestDrillDowns(moddle, defs, elemById, semXml, p.processRef, layoutProcess);
  return (await moddle.toXML(defs, { format: true })).xml;
}

// Full regeneration from scratch: discard all DI and rebuild it. Collaborations
// and processes with lanes use the swimlane layout; a plain process uses
// bpmn-auto-layout. Sub-process drill-down planes are kept (no collapse) -
// `validate` is plane-aware instead.
async function generateLayout(xml) {
  const { layoutProcess } = await import('bpmn-auto-layout');
  const moddle = new BpmnModdle();
  const { rootElement: defs } = await moddle.fromXML(xml);
  const collab = (defs.rootElements || []).find((r) => shortType(r) === 'Collaboration');
  const lanedProc = (defs.rootElements || []).find((r) => shortType(r) === 'Process' && lanesOf(r).length);
  defs.diagrams = [];
  normalizeFlowRefs(defs);
  const { xml: normalized } = await moddle.toXML(defs);
  if (collab || lanedProc) return await generateSwimlaneLayout(normalized, layoutProcess);
  return await layoutProcess(normalized);
}

// Simple orthogonal edge between two boxes (resync and artifacts).
function orthoWaypoints(moddle, a, b) {
  const P = (x, y) => moddle.create('dc:Point', { x, y });
  const ay = a.y + a.height / 2, by = b.y + b.height / 2;
  const ax = a.x + a.width, bx = b.x;
  if (Math.abs(ay - by) < 1) return [P(ax, ay), P(bx, by)];
  const midX = Math.round((ax + bx) / 2);
  return [P(ax, ay), P(midX, ay), P(midX, by), P(bx, by)];
}

// Remove DI that no longer matches the semantics: a deleted element leaves a
// shape/edge whose bpmnElement no longer resolves (undefined), and a deleted
// sub-process leaves a drill-down plane whose bpmnElement is gone. Drop both so
// the diagram stays in sync without touching the geometry we keep.
function pruneDI(defs) {
  defs.diagrams = (defs.diagrams || []).filter((d) => d.plane && d.plane.bpmnElement);
  for (const d of defs.diagrams) {
    d.plane.planeElement = (d.plane.planeElement || []).filter((pe) => pe.bpmnElement);
  }
}

// --- Auto-placement for newly added elements (resync) ---

const GAP = 50;
const sizeFor = (t) => {
  if (/Event$/.test(t)) return { width: 36, height: 36 };
  if (/Gateway$/.test(t)) return { width: 50, height: 50 };
  return { width: 100, height: 80 }; // tasks, call activity, sub-process
};

const overlaps = (a, b, tol = 4) =>
  a.x < b.x + b.width - tol && a.x + a.width - tol > b.x &&
  a.y < b.y + b.height - tol && a.y + a.height - tol > b.y;

const boundsOf = (plane, id) => {
  if (!id) return null;
  const s = (plane.planeElement || []).find((pe) => pe.bpmnElement && pe.bpmnElement.id === id && pe.bounds);
  return s ? s.bounds : null;
};

// Indexes of what already has DI and which plane belongs to which container.
function diIndex(defs) {
  const has = new Set();
  for (const d of defs.diagrams || []) {
    for (const pe of (d.plane && d.plane.planeElement) || []) {
      if (pe.bpmnElement) has.add(pe.bpmnElement.id);
    }
  }
  return has;
}
function planesByContainer(defs) {
  const map = new Map();
  for (const d of defs.diagrams || []) {
    if (d.plane && d.plane.bpmnElement) map.set(d.plane.bpmnElement.id, d.plane);
  }
  return map;
}

function makeShape(moddle, plane, el, x, y, width, height) {
  const shape = moddle.create('bpmndi:BPMNShape', {
    id: el.id + '_di',
    bpmnElement: el,
    bounds: moddle.create('dc:Bounds', { x, y, width, height }),
  });
  (plane.planeElement || (plane.planeElement = [])).push(shape);
  return shape;
}

// Slide a candidate box down until it clears every existing shape on the plane.
// Pools and lanes are containers, not obstacles: a node belongs inside them.
function nudge(plane, box) {
  const isContainer = (pe) => pe.bpmnElement && /^(Participant|Lane)$/.test(shortType(pe.bpmnElement));
  const others = (plane.planeElement || []).filter((pe) => pe.bounds && !isContainer(pe)).map((pe) => pe.bounds);
  let tries = 0;
  while (tries++ < 500 && others.some((o) => overlaps(box, o))) box.y += box.height + 30;
  return box;
}

// Place one new node next to an already-placed neighbour. Returns false if no
// neighbour has a shape yet (caller retries it on a later pass).
function placeNode(moddle, plane, el, flows) {
  const { width, height } = sizeFor(shortType(el));

  // A boundary event hangs on the bottom edge of its host.
  if (shortType(el) === 'BoundaryEvent' && el.attachedToRef) {
    const b = boundsOf(plane, el.attachedToRef.id);
    if (b) { makeShape(moddle, plane, el, b.x + b.width / 2 - width / 2, b.y + b.height - height / 2, width, height); return true; }
  }

  // Nearest placed upstream (source) and downstream (target) neighbours.
  let up = null;
  let down = null;
  for (const f of flows) {
    if (!up && f.targetRef && f.targetRef.id === el.id) up = boundsOf(plane, f.sourceRef && f.sourceRef.id) || null;
    if (!down && f.sourceRef && f.sourceRef.id === el.id) down = boundsOf(plane, f.targetRef && f.targetRef.id) || null;
  }

  // Insertion between two placed nodes on a left-to-right path: open a gap by
  // shifting the downstream node (and everything past it) right, then drop the
  // new node onto the line aligned with its upstream neighbour. The shifted
  // nodes' edges get fixed afterwards by rerouteStaleEdges.
  if (up && down && down.x >= up.x) {
    const x = up.x + up.width + GAP;
    const delta = width + GAP;
    for (const pe of plane.planeElement || []) if (pe.bounds && pe.bounds.x >= down.x) pe.bounds.x += delta;
    const y = up.y + up.height / 2 - height / 2;
    makeShape(moddle, plane, el, ...Object.values(nudge(plane, { x, y, width, height })));
    return true;
  }

  const anchor = up || down;
  if (!anchor) return false;
  const x = up ? anchor.x + anchor.width + GAP : anchor.x - GAP - width;
  const y = anchor.y + anchor.height / 2 - height / 2;
  makeShape(moddle, plane, el, ...Object.values(nudge(plane, { x, y, width, height })));
  return true;
}

function placeRightmost(moddle, plane, el) {
  const { width, height } = sizeFor(shortType(el));
  let maxRight = 0;
  for (const pe of plane.planeElement || []) if (pe.bounds) maxRight = Math.max(maxRight, pe.bounds.x + pe.bounds.width);
  makeShape(moddle, plane, el, maxRight + GAP, 30, width, height);
}

function addEdge(moddle, plane, flow) {
  const s = boundsOf(plane, flow.sourceRef && flow.sourceRef.id);
  const t = boundsOf(plane, flow.targetRef && flow.targetRef.id);
  if (!s || !t) return; // an endpoint isn't on this plane; leave it for a modeler
  const edge = moddle.create('bpmndi:BPMNEdge', { id: flow.id + '_di', bpmnElement: flow, waypoint: orthoWaypoints(moddle, s, t) });
  (plane.planeElement || (plane.planeElement = [])).push(edge);
}

const pointNearBounds = (p, b, tol = 12) =>
  p.x >= b.x - tol && p.x <= b.x + b.width + tol && p.y >= b.y - tol && p.y <= b.y + b.height + tol;

// Re-route sequence-flow edges that no longer touch their endpoints (e.g. a flow
// was retargeted, or its node moved). Correct edges - endpoints still on their
// source/target shape - are left exactly as they are, so hand-tuned routing
// survives.
function rerouteStaleEdges(defs, moddle) {
  const planeOf = planesByContainer(defs);
  for (const c of containersOf(defs)) {
    const plane = planeOf.get(c.id);
    if (!plane) continue;
    for (const pe of plane.planeElement || []) {
      if (localName(pe) !== 'BPMNEdge' || !pe.bpmnElement || shortType(pe.bpmnElement) !== 'SequenceFlow') continue;
      const s = boundsOf(plane, pe.bpmnElement.sourceRef && pe.bpmnElement.sourceRef.id);
      const t = boundsOf(plane, pe.bpmnElement.targetRef && pe.bpmnElement.targetRef.id);
      if (!s || !t) continue;
      const wp = pe.waypoint || [];
      const ok = wp.length >= 2 && pointNearBounds(wp[0], s) && pointNearBounds(wp[wp.length - 1], t);
      if (!ok) pe.waypoint = orthoWaypoints(moddle, s, t);
    }
  }
}

// Give a shape (and edges) to every semantic element that lacks DI, placed next
// to its neighbours. Approximate but valid; existing geometry is untouched.
function addDI(defs, moddle) {
  const has = diIndex(defs);
  const planeOf = planesByContainer(defs);
  for (const c of containersOf(defs)) {
    const plane = planeOf.get(c.id);
    if (!plane) continue; // container has no plane yet (new expanded sub-process: Phase 2)
    const flows = (c.flowElements || []).filter((el) => shortType(el) === 'SequenceFlow');
    let pending = (c.flowElements || []).filter((el) => !has.has(el.id) && isFlowNode(el));
    let guard = pending.length + 2;
    while (pending.length && guard-- > 0) {
      const still = pending.filter((el) => !placeNode(moddle, plane, el, flows));
      if (still.length === pending.length) { for (const el of still) placeRightmost(moddle, plane, el); break; }
      pending = still;
    }
    for (const fe of flows) if (!has.has(fe.id)) addEdge(moddle, plane, fe);
  }
}

const contains = (outer, inner, tol = 1) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol &&
  inner.x + inner.width <= outer.x + outer.width + tol &&
  inner.y + inner.height <= outer.y + outer.height + tol;

/**
 * Validate structure: parse cleanly, every flow element has a shape/edge, and no
 * atom shapes overlap. Multi-plane aware: overlap is checked per plane (a
 * sub-process drill-down plane reuses the same local coordinate space as the
 * main plane, which is not a real overlap), and a sub-process's children are
 * only required to have DI when the sub-process is expanded inline or has its
 * own drill-down plane.
 */
export async function validateModel(xml) {
  const { defs, warnings } = await parseBpmn(xml);

  const diIds = new Set();
  const planeContainers = new Set(); // ids that own a plane (drill-down)
  const expandedById = new Map();
  const planeShapeSets = []; // shapes grouped per plane, for per-plane overlap

  for (const d of defs.diagrams || []) {
    const plane = d.plane;
    if (!plane) continue;
    if (plane.bpmnElement) { diIds.add(plane.bpmnElement.id); planeContainers.add(plane.bpmnElement.id); }
    const shapes = [];
    for (const pe of plane.planeElement || []) {
      if (pe.bpmnElement) diIds.add(pe.bpmnElement.id);
      if (localName(pe) === 'BPMNShape' && pe.bounds && pe.bpmnElement) {
        shapes.push({ type: shortType(pe.bpmnElement), id: pe.bpmnElement.id, b: pe.bounds });
        expandedById.set(pe.bpmnElement.id, pe.isExpanded === true);
      }
    }
    planeShapeSets.push(shapes);
  }

  // Overlap check is per plane. Containers (sub-process/pool/lane) and boundary
  // events legitimately overlap; only atom nodes must not.
  const isAtom = (t) => ((/Event$/.test(t) && t !== 'BoundaryEvent') || /Task$/.test(t) || /Gateway$/.test(t) || t === 'CallActivity');
  const overlapsFound = [];
  for (const shapes of planeShapeSets) {
    const atoms = shapes.filter((s) => isAtom(s.type));
    for (let i = 0; i < atoms.length; i++) {
      for (let j = i + 1; j < atoms.length; j++) {
        if (overlaps({ ...atoms[i].b }, atoms[j].b, 2)) {
          overlapsFound.push(`${atoms[i].type}#${atoms[i].id} <> ${atoms[j].type}#${atoms[j].id}`);
        }
      }
    }
  }

  const missing = [];
  const walk = (container) => {
    for (const el of container.flowElements || []) {
      const core = isFlowNode(el) || shortType(el) === 'SequenceFlow';
      if (core && !diIds.has(el.id)) missing.push(label(el));
      // Recurse into a sub-process only when its detail is meant to be drawn:
      // expanded inline, or it has a drill-down plane. A plain collapsed box
      // hides its children on purpose, so they aren't required.
      const detailed = isSubProcess(el) && (expandedById.get(el.id) === true || planeContainers.has(el.id));
      if (el.flowElements && (!isSubProcess(el) || detailed)) walk(el);
    }
  };
  for (const root of defs.rootElements || []) if (shortType(root) === 'Process') walk(root);

  // Collaboration and lanes (BPMN DI): every participant (black-box pools too),
  // every message flow and every top-level lane must be drawn. Nested lanes
  // (childLaneSet) are not required.
  const collab = (defs.rootElements || []).find((r) => shortType(r) === 'Collaboration');
  for (const p of (collab && collab.participants) || []) if (!diIds.has(p.id)) missing.push(label(p));
  for (const mf of (collab && collab.messageFlows) || []) if (!diIds.has(mf.id)) missing.push(label(mf));
  const procs = (defs.rootElements || []).filter((r) => shortType(r) === 'Process');
  for (const proc of procs) for (const lane of lanesOf(proc)) if (!diIds.has(lane.id)) missing.push(label(lane));

  // Containment: a node lies inside the lane that lists it, and a lane inside the
  // pool of its process (both drawn on the same plane).
  const outside = [];
  for (const d of defs.diagrams || []) {
    const bounds = new Map();
    for (const pe of (d.plane && d.plane.planeElement) || []) {
      if (localName(pe) === 'BPMNShape' && pe.bounds && pe.bpmnElement) bounds.set(pe.bpmnElement.id, pe.bounds);
    }
    for (const proc of procs) {
      const pool = ((collab && collab.participants) || []).find((p) => p.processRef && p.processRef.id === proc.id);
      const pb = pool && bounds.get(pool.id);
      for (const lane of lanesOf(proc)) {
        const lb = bounds.get(lane.id);
        if (!lb) continue;
        if (pb && !contains(pb, lb)) outside.push(`${label(lane)} is outside pool ${label(pool)}`);
        for (const ref of lane.flowNodeRef || []) {
          const nb = bounds.get(ref.id);
          // a boundary event straddles its host's border: its centre must be in the lane
          const inLane = nb && (shortType(ref) === 'BoundaryEvent'
            ? contains(lb, { x: nb.x + nb.width / 2, y: nb.y + nb.height / 2, width: 0, height: 0 })
            : contains(lb, nb));
          if (nb && !inLane) outside.push(`${label(ref)} is outside lane ${label(lane)}`);
        }
      }
    }
  }

  const ok = !(warnings.length || missing.length || overlapsFound.length || outside.length);
  return { ok, warnings: warnings.map((w) => w.message), missing, overlaps: overlapsFound, outside };
}

// --- Data objects, text annotations, associations (auto-layout draws none) ---

function addArtifactEdge(moddle, plane, el, srcId, tgtId) {
  const a = boundsOf(plane, srcId);
  const b = boundsOf(plane, tgtId);
  if (!a || !b) return;
  plane.planeElement.push(moddle.create('bpmndi:BPMNEdge', { id: el.id + '_di', bpmnElement: el, waypoint: orthoWaypoints(moddle, a, b) }));
}

function dataAnchor(container, dataId, plane) {
  for (const el of container.flowElements || []) {
    for (const a of el.dataOutputAssociations || []) if (a.targetRef && a.targetRef.id === dataId) { const b = boundsOf(plane, el.id); if (b) return b; }
    for (const a of el.dataInputAssociations || []) for (const s of a.sourceRef || []) if (s.id === dataId) { const b = boundsOf(plane, el.id); if (b) return b; }
  }
  return null;
}

function annotationAnchor(container, annId, plane) {
  for (const ar of container.artifacts || []) {
    if (shortType(ar) !== 'Association') continue;
    if (ar.targetRef && ar.targetRef.id === annId) { const b = boundsOf(plane, ar.sourceRef && ar.sourceRef.id); if (b) return b; }
    if (ar.sourceRef && ar.sourceRef.id === annId) { const b = boundsOf(plane, ar.targetRef && ar.targetRef.id); if (b) return b; }
  }
  return null;
}

// Give shapes to data object/store references and text annotations, and edges to
// associations and data associations. These have no auto-layout, so we place
// them next to the node they relate to. Runs after the main layout, on any plane.
async function placeExtras(xml) {
  const { defs, moddle } = await parseBpmn(xml);
  const has = diIndex(defs);
  const planeOf = planesByContainer(defs);
  // in a collaboration a process is drawn on the collaboration plane, inside its pool
  for (const root of defs.rootElements || []) {
    if (shortType(root) !== 'Collaboration' || !planeOf.has(root.id)) continue;
    for (const p of root.participants || []) {
      if (p.processRef && !planeOf.has(p.processRef.id)) planeOf.set(p.processRef.id, planeOf.get(root.id));
    }
  }
  let changed = false;
  for (const c of containersOf(defs)) {
    const plane = planeOf.get(c.id);
    if (!plane) continue;

    for (const el of c.flowElements || []) {
      const t = shortType(el);
      if ((t !== 'DataObjectReference' && t !== 'DataStoreReference') || has.has(el.id)) continue;
      const size = t === 'DataStoreReference' ? { width: 50, height: 50 } : { width: 36, height: 50 };
      const anchor = dataAnchor(c, el.id, plane);
      const start = anchor
        ? { x: anchor.x + anchor.width / 2 - size.width / 2, y: anchor.y + anchor.height + 50 }
        : { x: 100, y: 250 };
      const b = nudge(plane, { ...start, ...size });
      makeShape(moddle, plane, el, b.x, b.y, b.width, b.height);
      changed = true;
    }

    for (const el of c.artifacts || []) {
      if (shortType(el) !== 'TextAnnotation' || has.has(el.id)) continue;
      const size = { width: 120, height: 40 };
      const anchor = annotationAnchor(c, el.id, plane);
      const start = anchor
        ? { x: anchor.x + anchor.width + 50, y: Math.max(0, anchor.y - 50) }
        : { x: 100, y: 0 };
      const b = nudge(plane, { ...start, ...size });
      makeShape(moddle, plane, el, b.x, b.y, b.width, b.height);
      changed = true;
    }

    for (const el of c.artifacts || []) {
      if (shortType(el) !== 'Association' || has.has(el.id)) continue;
      addArtifactEdge(moddle, plane, el, el.sourceRef && el.sourceRef.id, el.targetRef && el.targetRef.id);
      changed = true;
    }
    for (const el of c.flowElements || []) {
      for (const a of el.dataOutputAssociations || []) {
        if (has.has(a.id)) continue;
        addArtifactEdge(moddle, plane, a, el.id, a.targetRef && a.targetRef.id); changed = true;
      }
      for (const a of el.dataInputAssociations || []) {
        if (has.has(a.id)) continue;
        addArtifactEdge(moddle, plane, a, a.sourceRef && a.sourceRef[0] && a.sourceRef[0].id, el.id); changed = true;
      }
    }
  }
  return changed ? (await moddle.toXML(defs, { format: true })).xml : xml;
}

/**
 * Safe layout. With existing DI (and no rebuild) it preserves the diagram and
 * only re-syncs it to the semantics (prune removed elements, place new ones).
 * With no DI, or rebuild:true, it regenerates from scratch. In every case data
 * objects, annotations, and associations are placed afterwards.
 */
export async function layoutModel(xml, opts = {}) {
  const { defs, moddle } = await parseBpmn(xml);
  const hasDI = (defs.diagrams || []).length > 0;
  let out;
  if (opts.rebuild || !hasDI) {
    out = await generateLayout(xml);
  } else {
    // resync: preserve existing geometry; prune removed, place new, fix stale edges.
    pruneDI(defs);
    addDI(defs, moddle);
    rerouteStaleEdges(defs, moddle);
    out = (await moddle.toXML(defs, { format: true })).xml;
  }
  return await placeExtras(out);
}
