// Spec: docs/superpowers/specs/2026-12-08-layout-cruzamentos-setas.md
// Each test name is one of the approved "Exemplos de aceite", letter by letter.
// The repair shop fixture (collab-lanes-blackbox.bpmn) is the neutral version of
// the study exercise: it reproduces both crossing patterns of version 1.4.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { layoutModel, parseBpmn } from '../scripts/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(here, 'fixtures', name), 'utf-8');
const type = (el) => el.$type.split(':').pop();

// Lay a fixture out from scratch and index the main plane.
async function laid(name) {
  const { defs } = await parseBpmn(await layoutModel(fixture(name)));
  const plane = defs.diagrams[0].plane;
  const shapes = new Map();
  const edges = new Map();
  for (const pe of plane.planeElement || []) {
    if (!pe.bpmnElement) continue;
    if (pe.bounds) shapes.set(pe.bpmnElement.id, pe);
    else if (pe.waypoint) edges.set(pe.bpmnElement.id, { el: pe.bpmnElement, points: pe.waypoint.map((w) => ({ x: w.x, y: w.y })) });
  }
  const processes = defs.rootElements.filter((r) => type(r) === 'Process');
  return { defs, shapes, edges, processes };
}

const segs = (pts) => pts.slice(1).map((p, i) => [pts[i], p]);

// Points where a horizontal segment of one edge crosses a vertical segment of
// another, strictly inside both (touching at an end does not count).
function crossings(edges) {
  const out = [];
  const list = [...edges];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    for (const s of segs(list[i].points)) for (const t of segs(list[j].points)) {
      const sH = s[0].y === s[1].y, tH = t[0].y === t[1].y;
      if (sH === tH) continue;
      const [h, v] = sH ? [s, t] : [t, s];
      const x1 = Math.min(h[0].x, h[1].x), x2 = Math.max(h[0].x, h[1].x);
      const y1 = Math.min(v[0].y, v[1].y), y2 = Math.max(v[0].y, v[1].y);
      if (v[0].x > x1 && v[0].x < x2 && h[0].y > y1 && h[0].y < y2) out.push(`${list[i].el.id} x ${list[j].el.id} at (${v[0].x},${h[0].y})`);
    }
  }
  return out;
}

// Pairs of segments of two different edges that run along each other.
function sharedSegments(edges) {
  const out = [];
  const list = [...edges];
  const span = (a, b, c, d) => Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d));
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    for (const s of segs(list[i].points)) for (const t of segs(list[j].points)) {
      const sH = s[0].y === s[1].y && s[0].x !== s[1].x, tH = t[0].y === t[1].y && t[0].x !== t[1].x;
      const sV = s[0].x === s[1].x && s[0].y !== s[1].y, tV = t[0].x === t[1].x && t[0].y !== t[1].y;
      if ((sH && tH && s[0].y === t[0].y && span(s[0].x, s[1].x, t[0].x, t[1].x) > 0) ||
          (sV && tV && s[0].x === t[0].x && span(s[0].y, s[1].y, t[0].y, t[1].y) > 0)) {
        out.push(`${list[i].el.id} / ${list[j].el.id}`);
      }
    }
  }
  return out;
}

// Sequence and message flows of the main plane (the arrows the reader follows).
const arrows = (d) => [...d.edges.values()].filter((e) => ['SequenceFlow', 'MessageFlow'].includes(type(e.el)));

// Does the axis-aligned segment p-q enter the interior of r (shrunk by 1px)?
function segmentHits(p, q, r) {
  const x1 = Math.min(p.x, q.x), x2 = Math.max(p.x, q.x), y1 = Math.min(p.y, q.y), y2 = Math.max(p.y, q.y);
  return x1 < r.x + r.width - 1 && x2 > r.x + 1 && y1 < r.y + r.height - 1 && y2 > r.y + 1;
}

// Sequence flows that close a loop: edges to a node still on the DFS stack.
function backEdges(proc) {
  const flows = (proc.flowElements || []).filter((f) => type(f) === 'SequenceFlow');
  const out = new Map();
  for (const f of flows) {
    if (!out.has(f.sourceRef.id)) out.set(f.sourceRef.id, []);
    out.get(f.sourceRef.id).push(f);
  }
  const back = new Set();
  const state = new Map();
  const dfs = (id) => {
    state.set(id, 1);
    for (const f of out.get(id) || []) {
      const t = f.targetRef.id;
      if (state.get(t) === 1) back.add(f.id);
      else if (!state.has(t)) dfs(t);
    }
    state.set(id, 2);
  };
  const nodes = (proc.flowElements || []).filter((f) => type(f) !== 'SequenceFlow');
  for (const n of nodes.filter((n) => type(n) === 'StartEvent')) if (!state.has(n.id)) dfs(n.id);
  for (const n of nodes) if (!state.has(n.id)) dfs(n.id);
  return back;
}

test('Na oficina com cliente caixa-preta, nenhuma seta cruza outra.', async () => {
  const d = await laid('collab-lanes-blackbox.bpmn');
  assert.deepEqual(crossings(arrows(d)), []);
});

test('No processo grande com cinco raias, nenhuma seta cruza outra.', async () => {
  const d = await laid('big-lanes.bpmn');
  assert.equal(d.processes[0].laneSets[0].lanes.length, 5);
  assert.deepEqual(crossings(arrows(d)), []);
});

test('Um retorno não cruza os fluxos de mensagem que descem até as tarefas da sua raia.', async () => {
  const d = await laid('collab-lanes-blackbox.bpmn');
  const msgs = arrows(d).filter((e) => type(e.el) === 'MessageFlow');
  const loops = [...backEdges(d.processes[0])];
  assert.ok(loops.length >= 2, 'the fixture has loops');
  for (const id of loops) {
    assert.deepEqual(crossings([d.edges.get(id), ...msgs]).filter((c) => c.includes(id)), [], `loop ${id}`);
  }
});

test('O ramo que troca mensagem com a piscina de cima fica acima do ramo direto do mesmo gateway.', async () => {
  // G_BayFree: "yes" (F03) goes straight to the join G_JoinBay; "no" (F04) goes
  // through T_WaitingRoom, which sends "please wait" (Msg_Wait) to the customer
  // pool above.
  const d = await laid('collab-lanes-blackbox.bpmn');
  const room = d.shapes.get('T_WaitingRoom').bounds;
  const gw = d.shapes.get('G_BayFree').bounds;
  assert.ok(room.y + room.height / 2 <= gw.y + gw.height / 2, 'the message branch is not below the gateway row');
  for (const [p, q] of segs(d.edges.get('F03').points)) {
    if (p.y !== q.y) continue;
    assert.ok(p.y >= room.y + room.height, `F03 runs below T_WaitingRoom (y=${p.y})`);
  }
  assert.deepEqual(crossings([d.edges.get('F03'), d.edges.get('Msg_Wait')]), []);
});

test('Nenhum diagrama de teste com raias ganha cruzamento ou trecho dividido em relação à versão 1.4.0.', async () => {
  // measured on version 1.4.0, sequence and message flows of the main plane
  const v140 = {
    'collab-lanes-blackbox.bpmn': { cross: 6, shared: 0 },
    'big-lanes.bpmn': { cross: 29, shared: 0 },
    'lanes-boundary.bpmn': { cross: 12, shared: 2 },
    'collab.bpmn': { cross: 0, shared: 0 },
    'collab-uneven.bpmn': { cross: 0, shared: 0 },
    'collab-data.bpmn': { cross: 0, shared: 0 },
    'lanes.bpmn': { cross: 0, shared: 0 },
    'lanes-branches.bpmn': { cross: 0, shared: 0 },
    'modeler-lanes.bpmn': { cross: 0, shared: 0 },
    'internal-msgflow.bpmn': { cross: 0, shared: 0 },
  };
  for (const [name, before] of Object.entries(v140)) {
    const d = await laid(name);
    const a = arrows(d);
    const cross = crossings(a), shared = sharedSegments(a);
    assert.ok(cross.length <= before.cross, `${name}: ${cross.length} crossings > ${before.cross}: ${cross.join('; ')}`);
    assert.ok(shared.length <= before.shared, `${name}: ${shared.length} shared segments > ${before.shared}: ${shared.join('; ')}`);
    // no sequence flow runs through a boundary event other than its own ends
    const bounds = [...d.shapes.values()].filter((s) => type(s.bpmnElement) === 'BoundaryEvent');
    for (const e of a) {
      if (type(e.el) !== 'SequenceFlow') continue;
      for (const s of bounds) {
        if (s.bpmnElement === e.el.sourceRef || s.bpmnElement === e.el.targetRef) continue;
        for (const [p, q] of segs(e.points)) assert.ok(!segmentHits(p, q, s.bounds), `${name}: ${e.el.id} crosses ${s.bpmnElement.id}`);
      }
    }
  }
});
