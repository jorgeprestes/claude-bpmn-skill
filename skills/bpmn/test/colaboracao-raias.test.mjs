// Spec: docs/superpowers/specs/2026-12-07-layout-raias-piscinas.md
// Each test name is one of the approved "Exemplos de aceite", letter by letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { layoutModel, parseBpmn, validateModel } from '../scripts/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(here, 'fixtures', name), 'utf-8');

const COLLABS = ['collab-lanes-blackbox.bpmn', 'collab.bpmn', 'collab-uneven.bpmn'];
const LANED = ['collab-lanes-blackbox.bpmn', 'lanes-branches.bpmn', 'lanes.bpmn', 'lanes-boundary.bpmn', 'big-lanes.bpmn'];
const ALL = [...new Set([...COLLABS, ...LANED])];

const type = (el) => el.$type.split(':').pop();
const isAtom = (t) => (/Event$/.test(t) && t !== 'BoundaryEvent') || /Task$/.test(t) || /Gateway$/.test(t) || t === 'CallActivity' || t === 'SubProcess';

// Lay a fixture out from scratch and index the main plane.
async function laid(name) {
  const xml = await layoutModel(fixture(name));
  const { defs } = await parseBpmn(xml);
  const plane = defs.diagrams[0].plane;
  const shapes = new Map();
  const edges = new Map();
  for (const pe of plane.planeElement || []) {
    if (!pe.bpmnElement) continue;
    if (pe.bounds) shapes.set(pe.bpmnElement.id, pe);
    else if (pe.waypoint) edges.set(pe.bpmnElement.id, pe.waypoint);
  }
  const collab = defs.rootElements.find((r) => type(r) === 'Collaboration');
  const processes = defs.rootElements.filter((r) => type(r) === 'Process');
  const poolOf = (proc) => collab && (collab.participants || []).find((p) => p.processRef && p.processRef.id === proc.id);
  const lanesOf = (proc) => (proc.laneSets || []).flatMap((ls) => ls.lanes || []);
  return { xml, defs, plane, shapes, edges, collab, processes, poolOf, lanesOf };
}

const b = (pe) => pe.bounds;
const inside = (inner, outer, tol = 0.5) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol &&
  inner.x + inner.width <= outer.x + outer.width + tol && inner.y + inner.height <= outer.y + outer.height + tol;
const pointIn = (p, r, tol = 0.5) => p.x >= r.x - tol && p.x <= r.x + r.width + tol && p.y >= r.y - tol && p.y <= r.y + r.height + tol;
const onBorder = (p, r, tol = 1) =>
  ((Math.abs(p.x - r.x) <= tol || Math.abs(p.x - (r.x + r.width)) <= tol) && p.y >= r.y - tol && p.y <= r.y + r.height + tol) ||
  ((Math.abs(p.y - r.y) <= tol || Math.abs(p.y - (r.y + r.height)) <= tol) && p.x >= r.x - tol && p.x <= r.x + r.width + tol);
const overlap = (a, c) => a.x < c.x + c.width && a.x + a.width > c.x && a.y < c.y + c.height && a.y + a.height > c.y;
const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

// Does the axis-aligned segment p-q enter the interior of r (shrunk by 1px)?
function segmentHits(p, q, r) {
  const x1 = Math.min(p.x, q.x), x2 = Math.max(p.x, q.x), y1 = Math.min(p.y, q.y), y2 = Math.max(p.y, q.y);
  const rx1 = r.x + 1, rx2 = r.x + r.width - 1, ry1 = r.y + 1, ry2 = r.y + r.height - 1;
  return x1 < rx2 && x2 > rx1 && y1 < ry2 && y2 > ry1;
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

const seqFlows = (proc) => (proc.flowElements || []).filter((f) => type(f) === 'SequenceFlow');

test('Toda piscina da colaboração aparece no diagrama, inclusive a piscina caixa-preta.', async () => {
  for (const name of COLLABS) {
    const d = await laid(name);
    for (const p of d.collab.participants) {
      const s = d.shapes.get(p.id);
      assert.ok(s, `${name}: pool ${p.id} has a shape`);
      assert.equal(s.isHorizontal, true, `${name}: pool ${p.id} is horizontal`);
    }
  }
});

test('Toda raia aparece como faixa dentro da sua piscina.', async () => {
  for (const name of LANED) {
    const d = await laid(name);
    for (const proc of d.processes) {
      const pool = d.poolOf(proc);
      for (const lane of d.lanesOf(proc)) {
        const s = d.shapes.get(lane.id);
        assert.ok(s, `${name}: lane ${lane.id} has a shape`);
        assert.equal(s.isHorizontal, true, `${name}: lane ${lane.id} is horizontal`);
        if (pool) assert.ok(inside(b(s), b(d.shapes.get(pool.id))), `${name}: lane ${lane.id} inside pool ${pool.id}`);
      }
    }
  }
});

test('As raias de uma piscina ficam empilhadas sem sobreposição e ocupam a altura toda da piscina.', async () => {
  for (const name of LANED) {
    const d = await laid(name);
    for (const proc of d.processes) {
      const lanes = d.lanesOf(proc).map((l) => b(d.shapes.get(l.id))).sort((a, c) => a.y - c.y);
      if (!lanes.length) continue;
      for (let i = 1; i < lanes.length; i++) {
        assert.equal(lanes[i].y, lanes[i - 1].y + lanes[i - 1].height, `${name}: lane ${i} starts where lane ${i - 1} ends`);
        assert.equal(lanes[i].x, lanes[0].x, `${name}: lanes left-aligned`);
        assert.equal(lanes[i].width, lanes[0].width, `${name}: lanes share the width`);
      }
      const pool = d.poolOf(proc);
      if (pool) {
        const pb = b(d.shapes.get(pool.id));
        const last = lanes[lanes.length - 1];
        assert.equal(lanes[0].y, pb.y, `${name}: first lane at the pool top`);
        assert.equal(last.y + last.height, pb.y + pb.height, `${name}: last lane at the pool bottom`);
        assert.equal(lanes[0].x + lanes[0].width, pb.x + pb.width, `${name}: lanes reach the pool right edge`);
        assert.ok(lanes[0].x > pb.x, `${name}: lanes leave room for the pool label`);
      }
    }
  }
});

test('Cada tarefa, evento e gateway fica inteiro dentro da faixa da sua raia.', async () => {
  for (const name of LANED) {
    const d = await laid(name);
    for (const proc of d.processes) {
      for (const lane of d.lanesOf(proc)) {
        const lb = b(d.shapes.get(lane.id));
        for (const ref of lane.flowNodeRef || []) {
          const s = d.shapes.get(ref.id);
          assert.ok(s, `${name}: ${ref.id} has a shape`);
          assert.ok(inside(b(s), lb), `${name}: ${ref.id} inside lane ${lane.id}`);
        }
      }
    }
  }
});

test('Todo fluxo de mensagem aparece, com as pontas na borda da origem e do destino.', async () => {
  for (const name of COLLABS) {
    const d = await laid(name);
    for (const mf of d.collab.messageFlows || []) {
      const wp = d.edges.get(mf.id);
      assert.ok(wp && wp.length >= 2, `${name}: message flow ${mf.id} has an edge`);
      const sb = b(d.shapes.get(mf.sourceRef.id));
      const tb = b(d.shapes.get(mf.targetRef.id));
      assert.ok(onBorder(wp[0], sb), `${name}: ${mf.id} starts on the border of ${mf.sourceRef.id}`);
      assert.ok(onBorder(wp[wp.length - 1], tb), `${name}: ${mf.id} ends on the border of ${mf.targetRef.id}`);
      for (let i = 1; i < wp.length; i++) {
        assert.ok(wp[i].x === wp[i - 1].x || wp[i].y === wp[i - 1].y, `${name}: ${mf.id} is orthogonal`);
      }
    }
  }
});

test('Fluxo de sequência não sai da piscina do seu processo.', async () => {
  for (const name of COLLABS) {
    const d = await laid(name);
    for (const proc of d.processes) {
      const pb = b(d.shapes.get(d.poolOf(proc).id));
      for (const f of seqFlows(proc)) {
        for (const p of d.edges.get(f.id)) assert.ok(pointIn(p, pb), `${name}: ${f.id} stays inside its pool`);
      }
    }
  }
});

test('Dois ramos de um gateway na mesma raia não se sobrepõem.', async () => {
  for (const name of ALL) {
    const d = await laid(name);
    const atoms = [...d.shapes.values()].filter((s) => isAtom(type(s.bpmnElement)));
    for (let i = 0; i < atoms.length; i++) {
      for (let j = i + 1; j < atoms.length; j++) {
        assert.ok(!overlap(b(atoms[i]), b(atoms[j])),
          `${name}: ${atoms[i].bpmnElement.id} overlaps ${atoms[j].bpmnElement.id}`);
      }
    }
  }
});

test('Todo fluxo de sequência que não é retorno aponta para a direita.', async () => {
  for (const name of ALL) {
    const d = await laid(name);
    for (const proc of d.processes) {
      const back = backEdges(proc);
      for (const f of seqFlows(proc)) {
        if (back.has(f.id)) continue;
        const s = center(b(d.shapes.get(f.sourceRef.id)));
        const t = center(b(d.shapes.get(f.targetRef.id)));
        assert.ok(t.x > s.x, `${name}: ${f.id} points right (${s.x} -> ${t.x})`);
      }
    }
  }
});

test('Nenhum fluxo de sequência atravessa uma tarefa, um evento ou um gateway.', async () => {
  for (const name of ALL) {
    const d = await laid(name);
    const atoms = [...d.shapes.values()].filter((s) => isAtom(type(s.bpmnElement)));
    for (const proc of d.processes) {
      for (const f of seqFlows(proc)) {
        const wp = d.edges.get(f.id);
        assert.ok(wp && wp.length >= 2, `${name}: ${f.id} has an edge`);
        for (let i = 1; i < wp.length; i++) {
          assert.ok(wp[i].x === wp[i - 1].x || wp[i].y === wp[i - 1].y, `${name}: ${f.id} is orthogonal`);
          for (const a of atoms) {
            assert.ok(!segmentHits(wp[i - 1], wp[i], b(a)), `${name}: ${f.id} crosses ${a.bpmnElement.id}`);
          }
        }
      }
    }
  }
});

test('Gerar o layout duas vezes produz o mesmo arquivo.', async () => {
  for (const name of ALL) {
    const one = await layoutModel(fixture(name));
    const two = await layoutModel(fixture(name));
    assert.equal(two, one, `${name}: deterministic`);
  }
});

// Drop the DI of one element from a laid-out file.
async function withoutDI(xml, id) {
  const { defs, moddle } = await parseBpmn(xml);
  const plane = defs.diagrams[0].plane;
  plane.planeElement = plane.planeElement.filter((pe) => !(pe.bpmnElement && pe.bpmnElement.id === id));
  return (await moddle.toXML(defs, { format: true })).xml;
}

test('O validate reprova piscina, raia ou fluxo de mensagem sem desenho.', async () => {
  const { xml } = await laid('collab-lanes-blackbox.bpmn');
  assert.equal((await validateModel(xml)).ok, true, 'the full layout validates');
  for (const id of ['Pool_Customer', 'Pool_Shop', 'L_Cashier', 'Msg_Payment']) {
    const v = await validateModel(await withoutDI(xml, id));
    assert.equal(v.ok, false, `missing DI of ${id} is rejected`);
    assert.ok(v.missing.some((m) => m.includes(`#${id}]`)), `${id} listed as missing: ${JSON.stringify(v.missing)}`);
  }
});

test('O validate reprova elemento desenhado fora da sua raia.', async () => {
  const { xml } = await laid('collab-lanes-blackbox.bpmn');
  const { defs, moddle } = await parseBpmn(xml);
  const plane = defs.diagrams[0].plane;
  const get = (id) => plane.planeElement.find((pe) => pe.bpmnElement && pe.bpmnElement.id === id);
  // move "Check invoice" (Advisor lane) down into the Apprentice lane, clear of other shapes
  const apprentice = get('L_Apprentice').bounds;
  get('T_Check').bounds.y = apprentice.y + apprentice.height - get('T_Check').bounds.height - 5;
  const moved = (await moddle.toXML(defs, { format: true })).xml;
  const v = await validateModel(moved);
  assert.equal(v.ok, false, 'a node outside its lane is rejected');
  assert.ok(v.outside.some((m) => m.includes('#T_Check]') && m.includes('L_Advisor')), JSON.stringify(v.outside));
});

test('O validate reprova raia desenhada fora da sua piscina.', async () => {
  const { xml } = await laid('collab-lanes-blackbox.bpmn');
  const { defs, moddle } = await parseBpmn(xml);
  const plane = defs.diagrams[0].plane;
  const lane = plane.planeElement.find((pe) => pe.bpmnElement && pe.bpmnElement.id === 'L_Reception');
  lane.bounds.y -= 500; // pushed above the pool
  const v = await validateModel((await moddle.toXML(defs, { format: true })).xml);
  assert.equal(v.ok, false);
  assert.ok(v.outside.some((m) => m.includes('#L_Reception]') && m.includes('Pool_Shop')), JSON.stringify(v.outside));
});

// Regression (review r1, #5): boundary events on a host stay on its border and
// do not overlap each other.
test('boundary events sit on their host border without overlapping', async () => {
  const d = await laid('lanes-boundary.bpmn');
  const host = b(d.shapes.get('T'));
  const bds = ['B0', 'B1', 'B2', 'B3'].map((id) => b(d.shapes.get(id)));
  for (const [i, r] of bds.entries()) {
    const c = center(r);
    assert.ok(onBorder(c, host), `B${i} centre on the host border`);
    for (const o of bds.slice(i + 1)) assert.ok(!overlap(r, o), `B${i} overlaps another boundary event`);
  }
});
