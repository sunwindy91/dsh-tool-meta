// DSH 0.3.x tool-output contract test (requires the real @deepseek-ai/dsh-tools peer).
// It registers the plugin in a minimal fake context, executes each meta_* tool with
// isolated temporary storage, and validates every returned value with the same
// validator the DSH tool pipeline uses.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateJsonSchemaValue } from "@deepseek-ai/dsh-tools";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meta-contract-"));
process.env.META_SKILLS_DIR = TMP;
process.env.META_LEDGER_TAG = "contract-test";
process.env.META_LOG = "off";

const { apply } = await import("../lib/index.js");
const { reflect } = await import("../lib/reflector.js");
const { writeSkill } = await import("../lib/skillwriter.js");

const tools = new Map();
const svc = {
  register(tool) { tools.set(tool.name, tool); },
  guard() { return () => {}; },
};
const events = [];
const ctx = {
  on(ev) { events.push(ev); },
  get() { return svc; },
  inject(_spec, fn) { fn(svc); },
  tools: { guard() { return () => {}; } },
};

// Seed one real, generated lesson so list/search/status paths return non-empty data.
const seed = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
writeSkill({ ...seed, id: "learn-contract-test" });

apply(ctx);

const expected = ["meta_status", "meta_search", "meta_nourish", "meta_claim", "meta_board", "meta_prepare", "meta_compact"];
assert.deepEqual([...tools.keys()].sort(), expected.slice().sort(), "exactly 7 tools must register once");
assert.ok(events.includes("tools/result"), "observer event should be registered");

const calls = {
  meta_status: {},
  meta_search: { query: "edit" },
  meta_nourish: { task: "edit failed" },
  meta_claim: { path: "tmp/contract-claim", owner: "contract-test" },
  meta_board: {},
  meta_prepare: {
    action: "delete",
    targets: [path.join(TMP, "does-not-exist.txt")],
    backup_source: "test-only",
    backup_hash: "0".repeat(64),
  },
  meta_compact: { dry_run: true },
};

const outputs = {};
for (const [name, args] of Object.entries(calls)) {
  const tool = tools.get(name);
  assert.ok(tool && tool.output && tool.output.schema, `${name} must expose an output schema`);
  const value = await tool.execute(args, {});
  const violations = validateJsonSchemaValue(tool.output.schema, value, "value");
  assert.equal(violations.length, 0, `${name} output schema violations: ${violations.join(" | ")}`);
  outputs[name] = value;
}

// The conflict branch of meta_claim has a different shape and must also satisfy the schema.
const claimTool = tools.get("meta_claim");
const conflict = await claimTool.execute({ path: "tmp/contract-claim", owner: "someone-else" }, {});
assert.equal(conflict.ok, false, "second claim for the same path must conflict");
const conflictViolations = validateJsonSchemaValue(claimTool.output.schema, conflict, "value");
assert.equal(conflictViolations.length, 0, `meta_claim conflict schema violations: ${conflictViolations.join(" | ")}`);

// Honest-metrics contract: the misleading rate field is gone from every public output.
assert.ok(Object.hasOwn(outputs.meta_status, "ledger_definition"), "meta_status should explain the ledger");
assert.equal(Object.hasOwn(outputs.meta_status, "rate_definition"), false);
assert.ok(outputs.meta_status.learned.length > 0, "meta_status should list the seeded lesson");
assert.ok(outputs.meta_status.learned.every((s) => !Object.hasOwn(s, "rate")), "meta_status.learned must not expose rate");
assert.ok(outputs.meta_search.hits.every((h) => !Object.hasOwn(h, "rate")), "meta_search hits must not expose rate");
assert.ok(outputs.meta_nourish.lessons.every((l) => !Object.hasOwn(l, "rate")), "meta_nourish lessons must not expose rate");

fs.rmSync(TMP, { recursive: true, force: true });
console.log("META_CONTRACT_OK");
