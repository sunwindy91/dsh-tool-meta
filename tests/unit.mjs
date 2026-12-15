// tests/unit.mjs — 零依赖单测：只用 Node 内置模块，干净环境可直接跑
//   node tests/unit.mjs   （期望输出 UNIT_OK）
//
// 为什么单独有这份：verify_plugin.mjs 需要能解析 @deepseek-ai/dsh-tools（peer 依赖，随 DSH profile 提供），
// 干净克隆跑不了。而"治理约束"（负向清单 / 阈值去重 / 账本 / 审计 / 归档不删）必须人人可验证——
// 所以这里绕开 defineTool，只测纯逻辑模块：reflector.js（纯规则）+ skillwriter.js（只用 node:fs）。
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 必须在 import skillwriter 之前设置：该模块的 BASE 在加载时读取环境变量
const TMP = path.join(os.tmpdir(), `dsh-meta-unit-${Date.now()}`);
process.env.META_SKILLS_DIR = TMP;
process.env.META_LEDGER_TAG = "unit-test";

const { reflect, errorClass } = await import("../lib/reflector.js");
const sw = await import("../lib/skillwriter.js");
const gateMod = await import("../lib/gate.js");
const selMod = await import("../lib/selector.js");

let passed = 0;
const cases = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    cases.push(`  ✓ ${name}`);
  } catch (e) {
    cases.push(`  ✗ ${name}: ${e.message}`);
    process.exitCode = 1;
  }
}

// ---------- 一、反思分类（变异算子） ----------
test("负向清单：缺凭据不沉淀", () => {
  assert.equal(reflect({ name: "x" }, { error: { message: "MISSING_CREDENTIAL: no API key configured" } }), null);
});
test("负向清单：沙箱策略拒绝不沉淀", () => {
  assert.equal(reflect({ name: "read" }, { error: { message: "sandbox policy denied file access" } }), null);
});
test("负向清单：命令不存在不沉淀", () => {
  assert.equal(reflect({ name: "bash" }, { error: { message: "command not found: rgx" } }), null);
});
test("UNKNOWN_TOOL → 生成未注册工具类教训", () => {
  const r = reflect({ name: "nonexistent_tool" }, { error: { info: { code: "UNKNOWN_TOOL" }, message: "unknown tool" } });
  assert.ok(r, "应生成教训");
  assert.match(r.id, /^learn-unknown-tool-/, `id 形如 learn-unknown-tool-<hash>，实际 ${r.id}`);
  assert.ok(r.title && r.triggers && r.body, "教训需含 title/triggers/body");
});
test("TOOL_OUTPUT_ERROR → 生成 output.schema 类教训", () => {
  const r = reflect({ name: "edit" }, { error: { info: { code: "TOOL_OUTPUT_ERROR" }, message: "output schema mismatch" } });
  assert.ok(r);
  assert.match(r.id, /^learn-output-schema-/, `实际 ${r.id}`);
});
test("协作冲突 → 生成 collab 类教训", () => {
  const r = reflect({ name: "meta_claim" }, { error: { info: { code: "FS_STALE_VERSION" }, message: "stale version conflict" } });
  assert.ok(r);
  assert.match(r.id, /^learn-collab/, `实际 ${r.id}`);
});
test("通用失败 → 仍生成教训（兜底分支）", () => {
  const r = reflect({ name: "write" }, { error: { message: "boom unexpected failure" } });
  assert.ok(r, "通用失败也应沉淀（否则闭环有洞）");
  assert.match(r.id, /^learn-/);
});
test("错误文本被截断到 160 字符（不保存全文）", () => {
  const long = "E".repeat(500);
  const r = reflect({ name: "write" }, { error: { message: long } });
  const blob = JSON.stringify(r);
  assert.ok(blob.length < 1200, `教训体积应受限，实际 ${blob.length}`);
  assert.ok(!blob.includes("E".repeat(200)), "不应包含超长原文");
});

// ---------- 二、沉淀与账本（选择算子） ----------
test("沉淀：单级布局 <root>/<id>/SKILL.md", () => {
  const res = sw.writeSkill({ id: "learn-test-one", title: "测试教训一", triggers: ["t1", "t2"], tool: "edit", body: "正文" });
  assert.equal(res.written, true);
  assert.equal(res.file, path.join(TMP, "learn-test-one", "SKILL.md"));
  const md = fs.readFileSync(res.file, "utf-8");
  assert.match(md, /created_by: agent/);
  assert.match(md, /ledger_tag: unit-test/);
  assert.match(md, /trials: 0/);
  assert.match(md, /updated_at: \d{4}-\d{2}-\d{2}T/);
});
test("去重：同 id 再写 = 复发 trials+1，不新建文件", () => {
  const res = sw.writeSkill({ id: "learn-test-one", title: "测试教训一", triggers: ["t1"], tool: "edit", body: "正文" });
  assert.equal(res.written, false);
  const meta = sw.listSkills().find((s) => s.id === "learn-test-one");
  assert.equal(meta.trials, 1, `复发应 trials=1，实际 ${meta.trials}`);
});
test("验证账本：successes 累加", () => {
  sw.updateSkill("learn-test-one", { successes: +1 });
  sw.updateSkill("learn-test-one", { successes: +1 });
  const meta = sw.listSkills().find((s) => s.id === "learn-test-one");
  assert.equal(meta.successes, 2);
});
test("计数与列举", () => {
  assert.equal(sw.countSkills(), 1);
  assert.equal(sw.listSkills().length, 1);
});
test("检索：按关键词能找到教训", () => {
  const hits = sw.searchSkills("测试教训");
  assert.ok(hits.length >= 1, "应能检索到");
  assert.equal(hits[0].id, "learn-test-one");
});
test("manifest 随账本刷新且是单级索引", () => {
  const mf = path.join(TMP, "manifest.json");
  assert.ok(fs.existsSync(mf), "manifest.json 应存在");
  const m = JSON.parse(fs.readFileSync(mf, "utf-8"));
  assert.ok(JSON.stringify(m).includes("learn-test-one"));
});

// ---------- 三、审计与归档（治理约束） ----------
test("审计流水：precipitate / recur 都留痕", () => {
  const ledger = path.join(TMP, ".audit", "ledger.jsonl");
  assert.ok(fs.existsSync(ledger), "ledger.jsonl 应存在");
  const ops = fs.readFileSync(ledger, "utf-8").trim().split("\n").map((l) => JSON.parse(l).op);
  assert.ok(ops.includes("precipitate"), `应有 precipitate，实际 ${ops}`);
  assert.ok(ops.includes("recur"), `应有 recur，实际 ${ops}`);
  const first = JSON.parse(fs.readFileSync(ledger, "utf-8").trim().split("\n")[0]);
  assert.match(first.ts, /^\d{4}-\d{2}-\d{2}T.*Z$/, "UTC ISO 时间戳");
  assert.equal(first.ledger_tag, "unit-test", "账本带命名空间 tag");
});
test("归档而非删除：移到 .archive/ 且活动库归零", () => {
  const res = sw.archiveSkill("learn-test-one");
  assert.equal(res.ok, true);
  assert.ok(fs.existsSync(path.join(TMP, ".archive", "learn-test-one", "SKILL.md")), "归档文件应保留");
  assert.equal(sw.countSkills(), 0, "活动库不应再计入");
});
test("已归档再归档 → 明确失败（不静默）", () => {
  const res = sw.archiveSkill("learn-test-one");
  assert.equal(res.ok, false);
  assert.ok(res.error, "应给出原因");
});
test("恢复：从归档回到活动库", () => {
  const res = sw.restoreSkill("learn-test-one");
  assert.equal(res.ok, true);
  assert.equal(sw.countSkills(), 1);
});
test("pinned 技能拒绝归档", () => {
  const dir = path.join(TMP, "learn-pinned-x");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: learn-pinned-x\npinned: true\ntrials: 0\nsuccesses: 0\n---\n\n# 钉住的\n", "utf-8");
  const res = sw.archiveSkill("learn-pinned-x");
  assert.equal(res.ok, false);
  assert.match(res.error, /pinned/);
});
test("归档/恢复也进审计流水", () => {
  const ops = fs.readFileSync(path.join(TMP, ".audit", "ledger.jsonl"), "utf-8")
    .trim().split("\n").map((l) => JSON.parse(l).op);
  assert.ok(ops.includes("archive") && ops.includes("restore"), `实际 ${[...new Set(ops)]}`);
});


// ---------- 四、高危动作闸门（v6：不可逆操作的前置硬闸门） ----------
test("闸门：普通读取不干预", () => {
  const g = gateMod.createGate();
  assert.equal(g.evaluate({ name: "read", arguments: { path: "a.txt" } }), undefined);
});
test("闸门：识别显式删除", () => {
  const d = gateMod.detectDanger({ name: "shell", arguments: { command: "rm /tmp/a.txt" } });
  assert.ok(d && d.kind === "explicit" && d.targets.some((t) => t.includes("/tmp/a.txt")), JSON.stringify(d));
});
test("闸门：识别代码型删除（抽不出目标清单）", () => {
  const d = gateMod.detectDanger({ name: "run_code", arguments: { code: "import os\nfor f in fs: os.remove(f)" } });
  assert.ok(d && d.kind === "code", JSON.stringify(d));
});
test("闸门：通配符删除一律拒绝（任何声明都放行不了）", () => {
  const g = gateMod.createGate();
  g.prepare({ action: "delete", targets: ["/tmp/work/*"], backup_source: "/tmp/bak", backup_hash: "x" });
  const reason = g.evaluate({ name: "shell", arguments: { command: "rm -rf /tmp/work/*" } });
  assert.ok(typeof reason === "string" && reason.includes("通配符"), String(reason));
});
test("闸门：显式删除但未声明 → 拒绝并指路 meta_prepare", () => {
  const g = gateMod.createGate();
  const reason = g.evaluate({ name: "shell", arguments: { command: "rm /tmp/b/a.txt" } });
  assert.ok(typeof reason === "string" && reason.includes("meta_prepare"), String(reason));
});
test("闸门：声明覆盖后放行", () => {
  const g = gateMod.createGate();
  g.prepare({ action: "delete", targets: ["/tmp/b/a.txt"], backup_source: "/tmp/bak", backup_hash: "abc123" });
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "rm /tmp/b/a.txt" } }), undefined);
});
test("闸门：声明不覆盖目标 → 仍拒绝", () => {
  const g = gateMod.createGate();
  g.prepare({ action: "delete", targets: ["/tmp/b/other.txt"], backup_source: "/tmp/bak", backup_hash: "abc" });
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm /tmp/b/a.txt" } }) === "string");
});
test("闸门：声明过期 → 拒绝", () => {
  const g = gateMod.createGate({ ttlMs: -1 });
  g.prepare({ action: "delete", targets: ["/tmp/b/a.txt"], backup_source: "/tmp/bak", backup_hash: "abc" });
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm /tmp/b/a.txt" } }) === "string");
});
test("闸门：受保护路径 → 拒绝（声明也不能放行）", () => {
  const g = gateMod.createGate();
  g.prepare({ action: "delete", targets: [".dsh/skills/learn-x"], backup_source: "/tmp/bak", backup_hash: "abc" });
  const reason = g.evaluate({ name: "shell", arguments: { command: "rm -rf .dsh/skills/learn-x" } });
  assert.ok(typeof reason === "string" && reason.includes("受保护"), String(reason));
});
test("闸门：代码型删除必须声明 scope + 条数 + 哈希", () => {
  const g = gateMod.createGate();
  const code = { name: "run_code", arguments: { code: "os.remove(f) for f in files  # /tmp/work" } };
  assert.ok(typeof g.evaluate(code) === "string", "未声明应拒绝");
  g.prepare({ action: "delete", scope: "/tmp/work", expected_count: 23, backup_source: "/tmp/bak", backup_hash: "abc" });
  assert.equal(g.evaluate(code), undefined, "三项齐备应放行");
});
test("闸门：META_GATE=off 可整体关闭（治理开关）", () => {
  const g = gateMod.createGate({ enabled: false });
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "rm -rf /tmp/x/*" } }), undefined);
});

// ---------- 五、误报回归（v0.4.1：闸门必须做工具作用域限定） ----------
test("闸门：内容型工具 write 不被拦（文档里讨论删除 API 是合法的）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({
    name: "write",
    arguments: { file_path: "/tmp/notes.md", content: "如何安全删除：os.remove(f) 与 rm -rf dir/* 都要小心" },
  });
  assert.equal(r, undefined, "内容型工具被误拦：" + String(r));
});
test("闸门：内容型工具 edit 不被拦", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({
    name: "edit",
    arguments: { file_path: "/tmp/doc.md", old_string: "x", new_string: "shutil.rmtree(dir)" },
  });
  assert.equal(r, undefined, String(r));
});
test("闸门：动作型工具仍然被拦（放宽作用域不能把闸门放空）", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm -rf /tmp/x/*" } }) === "string");
  assert.ok(typeof g.evaluate({ name: "run_code", arguments: { code: "os.remove(f)" } }) === "string");
});
test("闸门：可用 META_GATE_SKIP_TOOLS 追加自定义内容型工具", () => {
  const g = gateMod.createGate({ skipTools: ["my_notes_tool"] });
  assert.equal(g.evaluate({ name: "my_notes_tool", arguments: { body: "rm -rf /x/*" } }), undefined);
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm -rf /x/*" } }) === "string");
});


// ---------- 六、去碎片化（v0.4.2） ----------
test("错误类：路径/数字/引号不同视为同一类", () => {
  const a = errorClass("FS_STALE_VERSION: file changed since last read (shared.md)", "FSError");
  const b = errorClass("FS_STALE_VERSION: file changed since last read (other-1234.md)", "FSError");
  assert.equal(a, b, `${a} != ${b}`);
});
test("错误类：不同失败仍是不同类", () => {
  assert.notEqual(errorClass("tool not found", ""), errorClass("output violates schema", ""));
});
test("去碎片化：同工具同错误类的多条教训合并为一条且账本累加", () => {
  const mk = (id, msg) => ({
    id, tool: "edit", title: "调用「edit」失败", triggers: ["edit", "失败"],
    body: `- 调用 \`edit\` 曾失败：${msg}`,
  });
  sw.writeSkill(mk("learn-aaaaaaaaaaaa-111111111111", "EIO: ReplaceFileW failed on /a/one.md"));
  sw.writeSkill(mk("learn-aaaaaaaaaaaa-222222222222", "EIO: ReplaceFileW failed on /b/two.md"));
  sw.updateSkill("learn-aaaaaaaaaaaa-111111111111", { trials: 3 });
  const before = sw.countSkills();
  const rep = sw.compactSkills();
  assert.ok(rep.groups_merged >= 1, JSON.stringify(rep));
  assert.equal(sw.countSkills(), before - rep.archived, "活动条目数应等于 原数-归档数");
  const canon = sw.listSkills().find((x) => x.id === "learn-aaaaaaaaaaaa-111111111111");
  assert.ok(canon && canon.trials >= 3, "canonical 账本未累加");
  const md = fs.readFileSync(path.join(TMP, "learn-aaaaaaaaaaaa-111111111111", "SKILL.md"), "utf-8");
  assert.ok(/merged_from:/.test(md), "未记录 merged_from 来源");
  assert.ok(/^trials:\s*4\s*$/m.test(md) || /^trials:\s*[3-9]\d*\s*$/m.test(md), "trials 未累加: " + md.slice(0, 200));
});
test("去碎片化：dry_run 不改动文件", () => {
  const before = sw.countSkills();
  const rep = sw.compactSkills({ dryRun: true });
  assert.equal(sw.countSkills(), before);
  assert.ok(Array.isArray(rep.merged));
});
test("去碎片化：被合并条目进归档可恢复（不是删除）", () => {
  assert.ok(fs.existsSync(path.join(TMP, ".archive", "learn-aaaaaaaaaaaa-222222222222", "SKILL.md")), "应进 .archive");
  const r = sw.restoreSkill("learn-aaaaaaaaaaaa-222222222222");
  assert.equal(r.ok, true);
  sw.archiveSkill("learn-aaaaaaaaaaaa-222222222222"); // 收尾归位
});
test("去碎片化：审计流水留下 compact 事件", () => {
  const raw = fs.readFileSync(path.join(TMP, ".audit", "ledger.jsonl"), "utf-8");
  assert.ok(raw.split("\n").some((l) => l.includes('"op":"compact"')), "缺少 compact 审计事件");
});


test("去碎片化：专类教训（collab）不参与自动合并", () => {
  sw.writeSkill({
    id: "learn-collab-aaaaaaaaaaaa-bbbbbbbbbbbb", tool: "edit",
    title: "协作冲突：并发/版本冲突（学怎么协作）", triggers: ["edit", "协作"],
    body: "- 并行写文件前先 read 最新版本。\n- 失败信息：EIO: failed on /x/one.md",
  });
  sw.writeSkill({
    id: "learn-cccccccccccc-dddddddddddd", tool: "edit",
    title: "调用「edit」失败", triggers: ["edit", "失败"],
    body: "- 调用 \`edit\` 曾失败：EIO: failed on /y/two.md",
  });
  const rep = sw.compactSkills();
  const collabAlive = sw.listSkills().some((x) => x.id.startsWith("learn-collab-"));
  assert.ok(collabAlive, "专类教训不应被合并/归档");
  assert.ok(rep.merged.every((m) => !m.merged_from.some((i) => i.startsWith("learn-collab-"))), "合并来源里不应出现专类教训");
});

// ---------- v0.6.7：重复 compact 保留历史 merged_from + 新旧正文都可解析 ----------
test("v0.6.7：重复 compact 不覆盖历史 merged_from（新旧正文格式混合也能合并）", () => {
  sw.writeSkill({
    id: "learn-aaaaaaaaaaaa-333333333333", tool: "edit",
    title: "调用「edit」失败", triggers: ["edit", "失败"],
    body: "## 症状\n- 调用 \`edit\` 失败：EIO: ReplaceFileW failed on /c/three.md",
  });
  sw.compactSkills();
  const md = fs.readFileSync(path.join(TMP, "learn-aaaaaaaaaaaa-111111111111", "SKILL.md"), "utf-8");
  assert.match(md, /merged_from: \[.*222222222222.*333333333333.*\]/, "历史 merged_from 被覆盖: " + md.slice(0, 240));
});

// ---------- 七、v0.4.4 缺陷回归（先红后绿） ----------
// 缺陷 1（旧）：成功加分是"该工具的第一条教训"（readdir 顺序）= 随机 → 账本不可复现。
// 修复：抽成纯函数 pickRepresentative（successes 高 → trials 高 → 创建早），并单测它。
test("缺陷1：代表教训选取是确定性的（账本厚者优先，并列取创建早）", () => {
  const a = { id: "a", successes: 1, trials: 0, created_at: "2026-01-01" };
  const b = { id: "b", successes: 5, trials: 0, created_at: "2026-02-01" };
  const c = { id: "c", successes: 5, trials: 2, created_at: "2026-03-01" };
  assert.equal(selMod.pickRepresentative([a, b, c]).id, "c", "successes 同为 5 时取 trials 高者");
  assert.equal(selMod.pickRepresentative([a, b]).id, "b");
  // 并列完全相同时取创建更早的
  const d = { id: "d", successes: 2, trials: 1, created_at: "2026-05-01" };
  const e = { id: "e", successes: 2, trials: 1, created_at: "2026-04-01" };
  assert.equal(selMod.pickRepresentative([d, e]).id, "e", "并列取创建早者");
  // 顺序无关（确定性）
  assert.equal(selMod.pickRepresentative([b, a, c]).id, "c");
  assert.equal(selMod.pickRepresentative([]), null);
});

// 缺陷 2（旧）：meta_prepare 的声明在有效期内可无限次放行，与"放行一次"的承诺不符。
test("缺陷2：声明放行一次后即失效（第二次同类调用必须被拒）", () => {
  const g = gateMod.createGate({ audit: sw.audit }); // 用真实审计，验证 gate:consume 落账
  const call = { name: "shell", arguments: { command: "rm -rf /tmp/one/a.txt" } };
  assert.ok(typeof g.evaluate(call) === "string", "未声明应拒绝");
  const c = g.prepare({ action: "delete", targets: ["/tmp/one/a.txt"], backup_source: "/tmp/bak", backup_hash: "h1" });
  assert.equal(g.evaluate(call), undefined, "声明后第一次应放行");
  const second = g.evaluate(call);
  assert.ok(typeof second === "string", "第二次必须被拒（声明一次性）");
  assert.ok(!g.list().some((x) => x.id === c.id), "已消费的声明不应再出现在活动声明里");
});

test("缺陷2b：审计流水记录声明的消费（gate:consume）", () => {
  const raw = fs.readFileSync(path.join(TMP, ".audit", "ledger.jsonl"), "utf-8");
  assert.ok(raw.split("\n").some((l) => l.includes('"op":"gate:consume"')), "缺少 gate:consume 事件");
});

// ---------- 八、v0.4.5：只在"命令位"判删除（修"只读命令提到删除也被拦"的误报） ----------
// 背景：v0.4.4 之后实测到——一条只读命令（用搜索工具去找若干删除写法）被判成删除动作。
// 根因：检测在"整段文本"里找信号，而不是看"这一段到底在执行什么命令"。
// 修法：① 只分析参数的字符串叶子；② 按语句分隔切段；③ 段首是"读/搜/打印类命令"→跳过（它的参数是文本）；
//       ④ 段首是执行器（python/node/pwsh…）→ 递归解析它真正执行的内部命令。

test("v0.4.5：只读搜索命令提到删除写法 → 不拦（这是本次误报的正例）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({
    name: "pwsh",
    arguments: { command: "Select-String -Path docs/*.md -Pattern 'Remove-Item','os.remove'" },
  });
  assert.equal(r, undefined, "只读搜索不应被拦：" + String(r));
});
test("v0.4.5：grep 里出现删除写法 → 不拦", () => {
  const g = gateMod.createGate();
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "grep -rn 'rm -rf ' ." } }), undefined);
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "echo 'shutil.rmtree(dir)'" } }), undefined);
});
test("v0.4.5：但真正的删除命令仍然被拦（放宽不能把闸门放空）", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm -rf /tmp/x/*" } }) === "string", "直接删除应拦");
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "os.remove(f)" } }) === "string", "代码型应拦");
});
test("v0.4.5：执行器内部命令要递归解析", () => {
  const g = gateMod.createGate();
  // pwsh -Command 里真的在删 → 应拦
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "pwsh -Command \"Remove-Item -Path /tmp/a -Recurse\"" } }) === "string", "执行器内部删除应拦");
  // pwsh -Command 里只是搜索 → 不拦
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "pwsh -Command \"Select-String -Pattern 'Remove-Item'\"" } }), undefined, "执行器内部只读不应拦");
});
test("v0.4.5：多段命令里只要有一段是删除就拦", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "shell", arguments: { command: "ls /tmp && rm -rf /tmp/y/*" } });
  assert.ok(typeof r === "string", "多段中的删除段应被拦：" + String(r));
});

// ---------- 九、v0.5：对外不可逆动作也要先声明（且必须写"前置核验"） ----------
// 真实事故（2026-09-17）：① 没查 open PR 就公开认领 issue（AGT #3915，被早 8 天的 PR 抢先）
//                      ② 脱敏扫描与 push 并行，没等结果就推（带出本地路径）
// 共同点：**对外、不可逆、且缺少强制的前置核验**。删除有闸门，对外动作没有 → 补上。

test("v0.5：git push 未声明 → 拒绝", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "shell", arguments: { command: "git push origin main" } });
  assert.ok(typeof r === "string" && /声明|核验/.test(r), String(r));
});

test("v0.5：声明了、且写了前置核验 → 放行；再推一次 → 拒绝（一次性）", () => {
  const g = gateMod.createGate();
  const call = { name: "shell", arguments: { command: "git push origin main" } };
  const c = g.prepare({
    action: "publish", target: "origin/main",
    precondition: "desensitize_scan 扫 0 命中 + 测试 50/50 通过",
  });
  assert.equal(g.evaluate(call), undefined, "声明齐备应放行");
  assert.ok(typeof g.evaluate(call) === "string", "第二次必须被拒（声明一次性）");
  assert.ok(!g.list().some((x) => x.id === c.id), "声明应已被消费");
});

test("v0.5：只写 target、不写前置核验 → 声明不成立（拒绝）", () => {
  const g = gateMod.createGate();
  const c = g.prepare({ action: "publish", target: "origin/main" });
  const r = g.evaluate({ name: "shell", arguments: { command: "git push origin main" } });
  assert.ok(typeof r === "string", "缺 precondition 不应放行：" + String(r));
});

test("v0.5：公开评论/发 issue 未声明 → 拒绝", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({
    name: "shell",
    arguments: { command: "gh issue comment 3915 -R owner/repo --body 'claim'" },
  }) === "string");
  assert.ok(typeof g.evaluate({
    name: "shell",
    arguments: { command: "gh pr create --title x --body y" },
  }) === "string");
});

test("v0.5：只读的 gh 命令不受影响（否则闸门会被关掉）", () => {
  const g = gateMod.createGate();
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "gh pr list -R owner/repo --state open" } }), undefined);
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "gh issue view 1 -R owner/repo" } }), undefined);
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "git commit -m 'x'" } }), undefined);
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "git status" } }), undefined);
});

test("v0.5：强制推送一律拒绝（声明也不能豁免）", () => {
  const g = gateMod.createGate();
  g.prepare({ action: "publish", target: "origin/main", precondition: "已核验" });
  const r = g.evaluate({ name: "shell", arguments: { command: "git push --force origin main" } });
  assert.ok(typeof r === "string" && /强制|force/i.test(r), String(r));
});

test("v0.5：发布类命令也要声明（npm / docker push）", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "npm publish --access public" } }) === "string");
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "docker push repo/img:tag" } }) === "string");
});

test("v0.5：META_GATE_OUTWARD=off 可单独关掉对外闸门（保留删除闸门）", () => {
  const g = gateMod.createGate({ outward: false });
  assert.equal(g.evaluate({ name: "shell", arguments: { command: "git push origin main" } }), undefined, "对外闸门关闭后应放行");
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "rm -rf /tmp/x/*" } }) === "string", "删除闸门仍应生效");
});


// ---------- v0.5.1：对外动作必须"在命令位"（修第三次同族误报） ----------
test("v0.5.1：散文里提到 git push / npm publish → 不拦（给子代理的提示词就是这样被误拦的）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "subagent", arguments: { prompt: "我说的对外动作包括 git push、公开评论、npm publish 等，请写进文档。" } });
  assert.equal(r, undefined, "散文里提到不应拦：" + String(r));
});

test("v0.5.1：真正的命令 → 仍然拦", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "git push origin main" } }) === "string");
});

test("v0.5.1：包裹层里的命令 → 仍然拦（pwsh -c \"git push\"）", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "pwsh -c \"git push origin main\"" } }) === "string");
});

test("v0.5.1：提示词里独行成行的命令（代码块）→ 仍然拦", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "subagent", arguments: { prompt: "Run:\ngit push origin main" } });
  assert.ok(typeof r === "string", "独行命令应被拦：" + String(r));
});

test("v0.5.1：中文句子里的 curl -X POST → 不拦", () => {
  const g = gateMod.createGate();
  assert.equal(g.evaluate({ name: "subagent", arguments: { prompt: "用 curl -X POST 可以把消息发到 webhook。" } }), undefined);
});


// ---------- v0.5.2：库代码不得写 stdout（headless 把 stdout 当结果通道） ----------
test("v0.5.2：lib/ 下不得出现 console.log（否则会污染 headless 的结果通道）", () => {
  const dir = new URL('../lib/', import.meta.url);
  const bad = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const [i, line] of src.split('\n').entries()) {
      // 注释里提 console.log 不算
      if (/console\.log\(/.test(line) && !/^\s*(\/\/|\*)/.test(line)) bad.push(`${f}:${i + 1}`);
    }
  }
  assert.deepEqual(bad, [], '这些位置写了 stdout：' + bad.join(', '));
});


// ---------- v0.5.3：声明与"关掉"必须有不依赖工具注册的路径 ----------
function withSkillsDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'meta-gate-'));
  const old = process.env.META_SKILLS_DIR;
  process.env.META_SKILLS_DIR = dir;
  mkdirSync(join(dir, '.audit'), { recursive: true });
  try {
    return fn(dir);
  } finally {
    if (old === undefined) delete process.env.META_SKILLS_DIR; else process.env.META_SKILLS_DIR = old;
  }
}

const PUSH = { name: "shell", arguments: { command: "git push origin main" } };

test("v0.5.3：文件式声明（publish + precondition）→ 放行；再推一次 → 拒绝（一次性）", () => {
  withSkillsDir((dir) => {
    const f = join(dir, '.audit', 'declarations.jsonl');
    writeFileSync(f, JSON.stringify({ id: 'd1', action: 'publish', target: 'origin/main', precondition: '测试全绿 + 脱敏 0 命中' }) + '\n');
    const g = gateMod.createGate();
    assert.equal(g.evaluate(PUSH), undefined, "文件式声明应放行");
    assert.ok(typeof g.evaluate(PUSH) === "string", "第二次必须被拒（一次性）");
  });
});

test("v0.5.3：文件式声明缺 precondition → 仍然拒绝", () => {
  withSkillsDir((dir) => {
    writeFileSync(join(dir, '.audit', 'declarations.jsonl'),
      JSON.stringify({ id: 'd2', action: 'publish', target: 'origin/main' }) + '\n');
    const g = gateMod.createGate();
    assert.ok(typeof g.evaluate(PUSH) === "string", "缺前置核验不该放行");
  });
});

test("v0.5.3：哨兵文件 gate.outward.off → 不声明也放行（5 秒内可关）", () => {
  withSkillsDir((dir) => {
    writeFileSync(join(dir, '.audit', 'gate.outward.off'), '');
    const g = gateMod.createGate();
    assert.equal(g.evaluate(PUSH), undefined, "哨兵存在时应放行");
  });
});

test("v0.5.3：环境变量在创建之后再设置也生效（开关即时读，不再固化）", () => {
  withSkillsDir(() => {
    const g = gateMod.createGate();                 // 先创建（此时 env 未设）
    assert.ok(typeof g.evaluate(PUSH) === "string", "未开关时应拒绝");
    process.env.META_GATE_OUTWARD = 'off';          // 创建之后再关
    try {
      assert.equal(g.evaluate(PUSH), undefined, "运行中关闭应立即生效");
    } finally {
      delete process.env.META_GATE_OUTWARD;
    }
    assert.ok(typeof g.evaluate(PUSH) === "string", "撤销开关后应恢复拦截");
  });
});

test("v0.5.3：文件式删除声明（targets 齐全）→ 放行；缺 targets → 拒绝", () => {
  withSkillsDir((dir) => {
    const f = join(dir, '.audit', 'declarations.jsonl');
    writeFileSync(f, JSON.stringify({ id: 'd3', action: 'delete', targets: ['build/out.txt'], backup_source: 'bak/', backup_hash: 'abc' }) + '\n');
    const g = gateMod.createGate();
    const call = { name: "shell", arguments: { command: "Remove-Item build/out.txt" } };
    assert.equal(g.evaluate(call), undefined, "声明齐全应放行");
  });
  withSkillsDir((dir) => {
    writeFileSync(join(dir, '.audit', 'declarations.jsonl'),
      JSON.stringify({ id: 'd4', action: 'delete', backup_source: 'bak/' }) + '\n');
    const g = gateMod.createGate();
    assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "Remove-Item build/out.txt" } }) === "string", "无 targets 不该放行");
  });
});

test("v0.5.3：哨兵文件 gate.off → 整道闸门停用（不声明也放行删除）", () => {
  withSkillsDir((dir) => {
    writeFileSync(join(dir, '.audit', 'gate.off'), '');
    const g = gateMod.createGate();
    assert.equal(g.evaluate({ name: "shell", arguments: { command: "Remove-Item -Recurse -Force build" } }), undefined);
  });
});

test("v0.5.3：拒绝文案里必须给出可达出路（文件式声明 / 哨兵）", () => {
  withSkillsDir(() => {
    const g = gateMod.createGate();
    const msg = g.evaluate(PUSH);
    assert.ok(/declarations\.jsonl/.test(msg), "应给出文件式声明路径：" + msg);
    assert.ok(/gate\.outward\.off|META_GATE_OUTWARD/.test(msg), "应给出关掉这一类的方式");
  });
});


// ---------- v0.5.4：赋值前缀不得成为绕过路径（真实漏判） ----------
test("v0.5.4：$o = git push … 必须被识别（这是我真实踩到的漏判）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "pwsh", arguments: { command: "$o = git push origin main 2>&1 | Out-String" } });
  assert.ok(typeof r === "string", "赋值前缀不该绕过：" + String(r));
});

test("v0.5.4：OUT=$(git push …) 与 FOO=1 git push 也要识别", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "OUT=$(git push origin main)" } }) === "string");
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: "FOO=1 git push origin main" } }) === "string");
});

test("v0.5.4：纯文本里出现赋值语句不误报（中文变量名 / 说明性文字）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "subagent", arguments: { prompt: "说明：推送命令写作 git push origin main；变量 x = 1。" } });
  assert.equal(r, undefined, "说明性文字不该被拦：" + String(r));
});


// ---------- v0.6.0：沉淀质量（症状 → 根因 → 对策 / 何时看 / 类级去重） ----------
const KNOWN = [
  [/文件被改动/, { name: "edit", error: { message: 'cannot edit "x.md": file changed since it was read - re-read the file, then retry' } }, /^learn-collab/, /并发写冲突/],
  [/代理失效/, { name: "pwsh", error: { message: "fatal: unable to access 'https://github.com/x.git/': Failed to connect to github.com port 443 via 127.0.0.1" } }, /^learn-/, /代理配置失效/],
  [/网络不可达/, { name: "web_fetch", error: { message: "web fetch failed: TypeError: fetch failed" } }, /^learn-/, /网络不可达/],
  [/语法错/, { name: "pwsh", error: { message: "SyntaxError: Unexpected reserved word" } }, /^learn-/, /生成代码语法错/],
];
for (const [label, exec0, idRe, titleRe] of KNOWN) {
  test(`v0.6.0：真实事故「${label.source}」被正确归类（${titleRe.source}）`, () => {
    const r = reflect({ name: exec0.name }, { error: exec0.error });
    assert.ok(r, "应生成教训");
    assert.match(r.id, idRe, `id 实际 ${r.id}`);
    assert.match(r.title, titleRe, `标题实际 ${r.title}`);
    assert.ok(/## 症状/.test(r.body) && /## 根因/.test(r.body) && /## 对策/.test(r.body), "正文必须是三段式");
    assert.ok(r.when && r.when.length > 8, "必须给出「何时看」");
  });
}

test("v0.6.0：同类失败只占一条（路径/数字不同也同 id）——这是治 10 条 edit 同质条目的关键", () => {
  const a = reflect({ name: "edit" }, { error: { message: 'cannot edit "C:\\a\\x.md": file changed since it was read' } });
  const b = reflect({ name: "edit" }, { error: { message: 'cannot edit "D:\\b\\y.md": file changed since it was read' } });
  assert.equal(a.id, b.id, `同工具同类应同 id：${a.id} vs ${b.id}`);
});

test("v0.6.0：不同错误类 → 不同 id（不会被错误地并成一条）", () => {
  const a = reflect({ name: "pwsh" }, { error: { message: "SyntaxError: Unexpected token" } });
  const b = reflect({ name: "pwsh" }, { error: { message: "fetch failed: ENOTFOUND" } });
  assert.notEqual(a.id, b.id);
});

test("v0.6.0：未归类条目必须诚实标注（不编根因）", () => {
  const r = reflect({ name: "write" }, { error: { message: "boom unexpected failure zzz" } });
  assert.match(r.title, /未归类/);
  assert.ok(/不含诊断/.test(r.body), "未归类条目应说明它不含诊断");
});

test("v0.6.0/v0.6.6：落盘的 description 含「何时看」且为合法 YAML 标量", () => {
  const dir = sw.skillsDir();   // 测试已在 import 前把 META_SKILLS_DIR 指向隔离目录
  {
    const skill = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
    sw.writeSkill({ ...skill, id: "learn-desc-test" });
    const md = readFileSync(join(dir, "learn-desc-test", "SKILL.md"), "utf8");
    const raw = (md.match(/^description:\s*(.*)$/m) || [])[1] || "";
    let desc;
    try { desc = JSON.parse(raw); } catch { assert.fail("description 必须是合法的 YAML/JSON 双引号标量（否则宿主静默忽略）: " + raw); }
    assert.equal(typeof desc, "string");
    assert.ok(/何时看：/.test(desc), "描述应含何时看：" + desc);
    assert.ok(/Triggers:/.test(desc), "描述仍含 Triggers（检索依赖它）");
    assert.ok(!raw.startsWith("["), "不得以未加引号的 [ 开头（会被 YAML 当成 flow sequence）");
    const meta = sw.parseSkillMeta(md, "learn-desc-test");
    assert.ok(!meta.title.startsWith('"'), "parseSkillMeta 应剥掉引号，实际 title=" + meta.title);
  }
});


// ---------- v0.6.0：frontmatter 必须合法（键在第 0 列）+ 解析往返 ----------
test("v0.6.0：写出的 frontmatter 每个键都在第 0 列（缩进会把 name 变成多行续行）", () => {
  const skill = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
  const res = sw.writeSkill({ ...skill, id: "learn-fm-col0" });
  const md = readFileSync(res.file, "utf8");
  const fm = md.split("---")[1];
  for (const line of fm.split("\n")) {
    if (!line.trim()) continue;
    assert.equal(line, line.replace(/^\s+/, ""), `frontmatter 键不得缩进：${JSON.stringify(line)}`);
  }
});

test("v0.6.0：parseSkillMeta 能读回 title 与 triggers（缩进 bug 会让它们变成 id 与空数组）", () => {
  const skill = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
  const res = sw.writeSkill({ ...skill, id: "learn-fm-parse" });
  const md = readFileSync(res.file, "utf8");
  const meta = sw.parseSkillMeta(md, "learn-fm-parse");
  assert.ok(/并发写冲突/.test(meta.title), "title 应含类名，实际 " + meta.title);
  assert.ok(meta.triggers.length >= 3, "triggers 不应为空，实际 " + JSON.stringify(meta.triggers));
});


// ---------- v0.6.1：对外声明 target 应按 token 匹配（复合形态不该被拒） ----------
function withDecl(row, fn) {
  const dir = mkdtempSync(join(tmpdir(), "meta-decl-"));
  const old = process.env.META_SKILLS_DIR;
  process.env.META_SKILLS_DIR = dir;
  mkdirSync(join(dir, ".audit"), { recursive: true });
  writeFileSync(join(dir, ".audit", "declarations.jsonl"), JSON.stringify(row) + "\n");
  try {
    return fn(gateMod.createGate());
  } finally {
    if (old === undefined) delete process.env.META_SKILLS_DIR; else process.env.META_SKILLS_DIR = old;
  }
}

test("v0.6.1：复合 target（owner/repo#123）应匹配命令里分散出现的 token", () => {
  withDecl({ id: "d-comp", action: "publish", target: "a2aproject/A2A#2250", precondition: "已核验" }, (g) => {
    const r = g.evaluate({ name: "shell", arguments: { command: "gh issue comment 2250 -R a2aproject/A2A --body-file x.md" } });
    assert.equal(r, undefined, "复合 target 不该被拒：" + String(r));
  });
});

test("v0.6.1：无关 target 仍必须被拒（token 匹配不能变成放行一切）", () => {
  withDecl({ id: "d-miss", action: "publish", target: "sunwindy91/dsh-tool-meta", precondition: "已核验" }, (g) => {
    const r = g.evaluate({ name: "shell", arguments: { command: "gh issue comment 2250 -R a2aproject/A2A --body-file x.md" } });
    assert.ok(typeof r === "string", "无关声明不该放行：" + String(r));
  });
});

test("v0.6.1：git push origin main 的原连续匹配仍生效", () => {
  withDecl({ id: "d-git", action: "publish", target: "origin/main", precondition: "已核验" }, (g) => {
    assert.equal(g.evaluate({ name: "shell", arguments: { command: "git push origin main" } }), undefined);
  });
});


// ---------- v0.6.2：引号里是数据，不是命令（第 5 次同族误报） ----------
test("v0.6.2：提交信息里描述一次公开评论 → 不拦（引号内容属数据）", () => {
  const g = gateMod.createGate();
  const cmd = 'git commit -q -m "fix: 记录上一轮那条公开评论（issue comment 2250）的处理"';
  assert.equal(g.evaluate({ name: "pwsh", arguments: { command: cmd } }), undefined, "引号里的描述不该被拦");
});

test("v0.6.2：真正的公开评论仍必须被拦（引号剥离不能把真动作也放过）", () => {
  const g = gateMod.createGate();
  const cmd = 'gh issue comment 2250 -R a2aproject/A2A --body "这里提到 git push 也只是文本"';
  assert.ok(typeof g.evaluate({ name: "pwsh", arguments: { command: cmd } }) === "string", "真动作应被拦");
});

test("v0.6.2：pwsh -c \"git push …\" 包裹层仍被识别（剥引号不影响包裹层判定）", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "shell", arguments: { command: 'pwsh -c "git push origin main"' } }) === "string");
});


// ---------- v0.6.3：GraphQL mutation 是对外动作（query 不是） ----------
test("v0.6.3：gh api graphql + @文件里的 mutation → 拦（真实来源：我当天的两次公开发布）", () => {
  const dir = mkdtempSync(join(tmpdir(), "meta-gql-"));
  const mut = join(dir, "m.graphql");
  writeFileSync(mut, "mutation ($id: ID!) { addDiscussionComment(input: {discussionId: $id}) { comment { url } } }");
  const g = gateMod.createGate();
  const cmd = `gh api graphql -F query=@${mut} -F discussionId=X`;
  assert.ok(typeof g.evaluate({ name: "pwsh", arguments: { command: cmd } }) === "string", "mutation 应被拦");
});

test("v0.6.3：同样的调用但文件里是只读 query → 不拦（避免'每次查询都要声明'的摩擦）", () => {
  const dir = mkdtempSync(join(tmpdir(), "meta-gql-"));
  const q = join(dir, "q.graphql");
  writeFileSync(q, "query { repository(owner: \"a\", name: \"b\") { id } }");
  const g = gateMod.createGate();
  const cmd = `gh api graphql -F query=@${q}`;
  assert.equal(g.evaluate({ name: "pwsh", arguments: { command: cmd } }), undefined, "只读 query 不该被拦");
});

test("v0.6.3：内联 mutation 文本也拦", () => {
  const g = gateMod.createGate();
  const cmd = "gh api graphql -f query=mutation%20%7B%20addDiscussionComment%20%7D";
  assert.ok(typeof g.evaluate({ name: "pwsh", arguments: { command: cmd } }) === "string");
});


// ---------- v0.6.4：脚本块/循环体里的真命令必须被评估（真实漏判） ----------
test("v0.6.4：for 循环体里的 `$o = git push` 必须被拦（照抄真实失败命令，不转述）", () => {
  const g = gateMod.createGate();
  const cmd = 'for($i=1;$i -le 3;$i++){ $o = git push origin main 2>&1 | Out-String; if($LASTEXITCODE -eq 0){ break } }';
  assert.ok(typeof g.evaluate({ name: "pwsh", arguments: { command: cmd } }) === "string", "循环体里的推送应被拦");
});

test("v0.6.4：PowerShell 脚本块 { } 里的推送也必须被拦", () => {
  const g = gateMod.createGate();
  assert.ok(typeof g.evaluate({ name: "pwsh", arguments: { command: 'if ($x) { git push origin main }' } }) === "string");
});

test("v0.6.4：内容型工具仍然豁免（文档里提到推送不拦）", () => {
  const g = gateMod.createGate();
  const r = g.evaluate({ name: "write", arguments: { file_path: "docs/x.md", content: "示例：for(...){ git push origin main }" } });
  assert.equal(r, undefined, "内容型工具不该被拦");
});

test("v0.6.4：只读命令仍不拦（防止边界放宽后误伤）", () => {
  const g = gateMod.createGate();
  assert.equal(g.evaluate({ name: "pwsh", arguments: { command: 'git status --short; git log --oneline -1' } }), undefined);
});


// ---------- v0.6.5：声明有效期（旧声明不得被后来的无关动作消费） ----------
function withDeclRow(row, fn) {
  const dir = mkdtempSync(join(tmpdir(), "meta-ttl-"));
  const old = process.env.META_SKILLS_DIR;
  process.env.META_SKILLS_DIR = dir;
  mkdirSync(join(dir, ".audit"), { recursive: true });
  writeFileSync(join(dir, ".audit", "declarations.jsonl"), JSON.stringify(row) + "\n");
  try {
    return fn(gateMod.createGate());
  } finally {
    if (old === undefined) delete process.env.META_SKILLS_DIR; else process.env.META_SKILLS_DIR = old;
  }
}

test("v0.6.5：5 天前的旧声明不得再放行（真实事故：10-10 的声明被 10-15 的无关动作消费）", () => {
  const old = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();
  withDeclRow({ id: "d-old", action: "publish", target: "origin/main", precondition: "当时核验过", created_at: old }, (g) => {
    const r = g.evaluate({ name: "pwsh", arguments: { command: "git push --dry-run origin main" } });
    assert.ok(typeof r === "string", "过期声明不该放行：" + String(r));
  });
});

test("v0.6.5：刚写的声明仍然放行（有效期不能误伤正常用法）", () => {
  const now = new Date().toISOString();
  withDeclRow({ id: "d-new", action: "publish", target: "origin/main", precondition: "刚刚核验", created_at: now }, (g) => {
    assert.equal(g.evaluate({ name: "pwsh", arguments: { command: "git push origin main" } }), undefined);
  });
});

test("v0.6.5：不带 created_at 的声明按原样处理（兼容手工书写）", () => {
  withDeclRow({ id: "d-no-ts", action: "publish", target: "origin/main", precondition: "手工声明" }, (g) => {
    assert.equal(g.evaluate({ name: "pwsh", arguments: { command: "git push origin main" } }), undefined);
  });
});

// ---------- v0.6.7：host_visible / failureMsgOf 回归 ----------
test("v0.6.7：合法技能 host_visible=true（写入端 JSON 引号）", () => {
  const skill = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
  const res = sw.writeSkill({ ...skill, id: "learn-vis-ok" });
  const md = readFileSync(res.file, "utf-8");
  assert.equal(sw.frontmatterHealth(md).ok, true);
  assert.equal(sw.parseSkillMeta(md, "learn-vis-ok").host_visible, true);
  const listed = sw.listSkills().find((s) => s.id === "learn-vis-ok");
  assert.equal(listed && listed.host_visible, true);
});
test("v0.6.7：未加引号的 [ 开头 description → host_visible=false（不再静默丢）", () => {
  const dir = join(TMP, "learn-hidden-test");
  mkdirSync(dir, { recursive: true });
  const md = "---\nname: learn-hidden-test\ndescription: [bad] 未加引号\ntrials: 0\nsuccesses: 0\n---\n\n# x\n";
  writeFileSync(join(dir, "SKILL.md"), md, "utf-8");
  assert.equal(sw.frontmatterHealth(md).ok, false);
  assert.equal(sw.parseSkillMeta(md, "learn-hidden-test").host_visible, false);
  const listed = sw.listSkills().find((s) => s.id === "learn-hidden-test");
  assert.equal(listed && listed.host_visible, false);
});
test("v0.6.7：failureMsgOf 能解析 v0.6.0 症状行（compact 才能按错误类分组）", () => {
  const skill = reflect({ name: "edit" }, { error: { message: "file changed since it was read" } });
  sw.writeSkill({ ...skill, id: "learn-failmsg-test" });
  const msg = sw.failureMsgOf("learn-failmsg-test");
  assert.match(msg, /file changed since it was read/);
});

// ---------- v0.7.0：账本不再暴露可被误读为成功率的 rate ----------
test("v0.7.0：listSkills / parseSkillMeta / manifest 不再输出误导性的 rate", () => {
  const vis = sw.listSkills().find((s) => s.id === "learn-vis-ok");
  assert.ok(vis, "测试前置：learn-vis-ok 应存在");
  assert.equal(Object.prototype.hasOwnProperty.call(vis, "rate"), false);
  const md = fs.readFileSync(join(TMP, "learn-vis-ok", "SKILL.md"), "utf-8");
  const meta = sw.parseSkillMeta(md, "learn-vis-ok");
  assert.equal(Object.prototype.hasOwnProperty.call(meta, "rate"), false);
  const manifest = sw.writeManifest();
  assert.equal(manifest.skills.some((s) => Object.prototype.hasOwnProperty.call(s, "rate")), false);
});

console.log(cases.join("\n"));
console.log(`\n${passed}/${cases.length} 通过`);
if (process.exitCode) {
  console.log("UNIT_FAIL");
} else {
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log("UNIT_OK");
}
