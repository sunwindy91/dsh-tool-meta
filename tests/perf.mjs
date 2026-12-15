// Scale/performance smoke test for the skill library. Zero dependencies (Node built-ins only).
// It builds a 1,000-skill temporary library and measures list/search/ledger-update latency.
// The thresholds are deliberately generous hard ceilings; the point is to catch order-of-magnitude
// regressions, not benchmark hardware. Run: node tests/perf.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

const N = 1000;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meta-perf-"));
process.env.META_SKILLS_DIR = TMP;
process.env.META_LEDGER_TAG = "perf-test";
process.env.META_LOG = "off";

const { listSkills, searchSkills, updateSkill, countSkills } = await import("../lib/skillwriter.js");

for (let i = 0; i < N; i++) {
  const id = `perf-${String(i).padStart(4, "0")}`;
  const dir = path.join(TMP, id);
  fs.mkdirSync(dir, { recursive: true });
  const desc = `perf skill ${i}。何时看：测试规模性能。Triggers: perf、edit、concurrent`;
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---
name: ${id}
description: ${JSON.stringify(desc)}
related_tool: edit
created_by: agent
trials: ${i % 5}
successes: ${i % 3}
created_at: 2026-12-15
updated_at: 2026-12-15T00:00:00.000Z
---

# perf skill ${i}

## 症状
- 调用 \`edit\` 失败：file changed since it was read (shared-${i}.md)

## 对策
- 重新 read 再 edit；避免多 agent 同时写同一个文件。
`, "utf-8");
}

const t0 = performance.now();
const listed = listSkills();
const listMs = performance.now() - t0;

const t1 = performance.now();
const hits = searchSkills("edit concurrent file changed");
const searchMs = performance.now() - t1;
if (!Array.isArray(hits)) throw new Error("searchSkills must return an array");

const t2 = performance.now();
const updates = 20;
for (let i = 0; i < updates; i++) updateSkill("perf-0000", { successes: 1 });
const updateMs = performance.now() - t2;

const metrics = {
  skills: N,
  listed: listed.length,
  count: countSkills(),
  searchHits: hits.length,
  listMs: +listMs.toFixed(1),
  searchMs: +searchMs.toFixed(1),
  updateCalls: updates,
  updateTotalMs: +updateMs.toFixed(1),
  updateAvgMs: +(updateMs / updates).toFixed(1),
};

const ceilings = {
  listMs: 2000,
  searchMs: 2000,
  updateAvgMs: 1000,
};
const failures = [];
if (listed.length !== N) failures.push(`listSkills returned ${listed.length}, expected ${N}`);
if (metrics.count !== N) failures.push(`countSkills returned ${metrics.count}, expected ${N}`);
for (const [key, ceiling] of Object.entries(ceilings)) {
  if (metrics[key] > ceiling) failures.push(`${key}=${metrics[key]}ms > hard ceiling ${ceiling}ms`);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(JSON.stringify(metrics, null, 2));
if (failures.length) {
  console.error("META_PERF_FAIL\n" + failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("META_PERF_OK");
}
