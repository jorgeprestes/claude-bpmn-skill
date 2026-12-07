// Deterministic generator for test/fixtures/big-lanes.bpmn (20 blocks, 5 lanes).
// Not a test: lives outside test/ because `node --test` runs every file there.
// Regenerate from the repo root:
//   node evals/gen-big-lanes.mjs > skills/bpmn/test/fixtures/big-lanes.bpmn
const L = 5, N = 20;
const lanes = Array.from({ length: L }, () => []);
const nodes = [], flows = [];
let f = 0;
const node = (tag, id, lane, name) => { nodes.push(`    <bpmn:${tag} id="${id}"${name ? ` name="${name}"` : ''} />`); lanes[lane].push(id); };
const flow = (a, b, name) => flows.push(`    <bpmn:sequenceFlow id="f${++f}"${name ? ` name="${name}"` : ''} sourceRef="${a}" targetRef="${b}" />`);
node('startEvent', 'S', 0, 'Start');
let prev = 'S';
for (let i = 0; i < N; i++) {
  const l = i % L, l1 = (i + 1) % L, l2 = (i + 2) % L;
  node('exclusiveGateway', `M${i}`, l);
  node('task', `A${i}`, l, `Step ${i}`);
  node('exclusiveGateway', `G${i}`, l, `Check ${i}?`);
  node('task', `B${i}`, l1, `Path B ${i}`);
  node('task', `C${i}`, l2, `Path C ${i}`);
  node('exclusiveGateway', `J${i}`, l);
  flow(prev, `M${i}`); flow(`M${i}`, `A${i}`); flow(`A${i}`, `G${i}`);
  flow(`G${i}`, `B${i}`, 'yes'); flow(`G${i}`, `C${i}`, 'no');
  flow(`B${i}`, `J${i}`); flow(`C${i}`, `J${i}`);
  if (i % 4 === 3) {
    node('exclusiveGateway', `R${i}`, l, `Redo ${i}?`);
    flow(`J${i}`, `R${i}`); flow(`R${i}`, `M${i}`, 'yes');
    prev = `R${i}`;
  } else prev = `J${i}`;
}
node('endEvent', 'E', 0, 'End');
flow(prev, 'E');
const laneXml = lanes.map((ids, i) => `      <bpmn:lane id="L${i}" name="Lane ${i}">\n${ids.map((id) => `        <bpmn:flowNodeRef>${id}</bpmn:flowNodeRef>`).join('\n')}\n      </bpmn:lane>`).join('\n');
console.log(`<?xml version="1.0" encoding="UTF-8"?>
<!-- Large process with 5 lanes, generated deterministically: 20 blocks of
     split/join across lanes, with a loop every 4th block. Guards the swimlane
     layout on bigger inputs (overlap, crossing, direction). -->
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs_Big" targetNamespace="http://example.com/bpmn">
  <bpmn:process id="P_Big" isExecutable="false">
    <bpmn:laneSet id="LS_Big">
${laneXml}
    </bpmn:laneSet>
${nodes.join('\n')}
${flows.join('\n')}
  </bpmn:process>
</bpmn:definitions>`);
