#!/usr/bin/env node
// Release hygiene gate: package contents, docs/version/test-count consistency,
// zero runtime dependencies, and a basic local-path/secret scan.
// Run from the repo (npm is required): node verify_release.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname);
const errors = [];
function check(cond, msg) {
  if (!cond) errors.push(msg);
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}
function parsePacked(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    const i = stdout.indexOf("[");
    const j = stdout.lastIndexOf("]");
    if (i >= 0 && j > i) {
      try { return JSON.parse(stdout.slice(i, j + 1)); } catch {}
    }
    throw new Error(`cannot parse npm pack --json output: ${stdout.slice(0, 300)}`);
  }
}

const pkg = JSON.parse(read("package.json"));
check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version || ""), `package.json version is not semver: ${pkg.version}`);
check(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, "runtime dependencies must stay empty (zero-dependency plugin)");
check(pkg.peerDependencies && pkg.peerDependencies["@deepseek-ai/dsh-tools"], "missing @deepseek-ai/dsh-tools peerDependency");
check(pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch, "missing dsh.bundle.patch");
check(fs.existsSync(path.join(ROOT, pkg.dsh?.bundle?.patch || "")), "dsh.bundle.patch file does not exist");
check(fs.existsSync(path.join(ROOT, "LICENSE")), "LICENSE missing");

// Version/changelog consistency.
const changelog = read("CHANGELOG.md");
const topHeading = (changelog.match(/^##\s+(\S+)\s/m) || [])[1];
check(topHeading === pkg.version, `CHANGELOG top version (${topHeading}) != package.json version (${pkg.version})`);

// Run the zero-dependency suite and make docs' counts match the actual runner result.
const unit = spawnSync(process.execPath, ["tests/unit.mjs"], {
  cwd: ROOT,
  encoding: "utf8",
  timeout: 120000,
  maxBuffer: 8 * 1024 * 1024,
});
check(unit.status === 0 && /UNIT_OK/.test(unit.stdout || ""), `unit tests failed (exit ${unit.status}): ${(unit.stderr || unit.stdout || "").slice(-500)}`);
const m = (unit.stdout || "").match(/(\d+)\/(\d+)\s+通过/);
check(!!m, "could not find 'X/Y 通过' in unit test output");
if (m) {
  const passed = Number(m[1]);
  const total = Number(m[2]);
  check(passed === total, `unit tests not all passing: ${passed}/${total}`);
  const readme = read("README.md");
  const readmeEn = read("README.en.md");
  check(readme.includes(`${passed}/${total}`), `README.md does not mention current test count ${passed}/${total}`);
  check(readme.includes(`${total} 项`), `README.md does not mention current unit-test count ${total} 项`);
  check(readme.includes(`${passed}%2F${total}`), `README.md unit badge does not mention ${passed}%2F${total}`);
  check(readmeEn.includes(`${passed}/${total}`), `README.en.md does not mention current test count ${passed}/${total}`);
  check(readmeEn.includes(`${total} assertions`), `README.en.md does not mention current unit-test count ${total} assertions`);
}

// Actual npm tarball whitelist (dry run; does not publish).
// On Windows npm is a .cmd shim, so let cmd.exe run one composed command (no argv+shell
// deprecation warning). Elsewhere spawn npm directly.
const npm = process.platform === "win32"
  ? spawnSync("npm pack --dry-run --json", {
      cwd: ROOT, encoding: "utf8", shell: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024,
    })
  : spawnSync("npm", ["pack", "--dry-run", "--json"], {
      cwd: ROOT, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024,
    });
check(npm.status === 0, `npm pack --dry-run failed (exit ${npm.status}): ${(npm.stderr || npm.stdout || "").slice(-500)}`);
if (npm.status === 0) {
  let packed;
  try { packed = parsePacked(npm.stdout || ""); } catch (e) { errors.push(e.message); }
  if (packed) {
    const info = packed[0];
    const files = (info.files || []).map((f) => f.path.replace(/\\/g, "/"));
    const required = [
      "package.json", "cordis.patch.yml", "README.md", "README.en.md", "CHANGELOG.md", "LICENSE",
      "lib/index.js", "lib/skillwriter.js", "lib/reflector.js", "lib/gate.js", "lib/board.js", "lib/selector.js",
    ];
    for (const rel of required) check(files.includes(rel), `package is missing required file: ${rel}`);
    for (const rel of fs.readdirSync(path.join(ROOT, "lib")).filter((x) => x.endsWith(".js"))) {
      check(files.includes(`lib/${rel}`), `package is missing lib/${rel}`);
    }
    for (const rel of fs.readdirSync(path.join(ROOT, "docs")).filter((x) => x.endsWith(".md"))) {
      check(files.includes(`docs/${rel}`), `package is missing docs/${rel}`);
    }
    const allowed = new Set(["package.json", "LICENSE", "README.md", "README.en.md", "CHANGELOG.md", "cordis.patch.yml"]);
    const forbidden = [];
    for (const f of files) {
      const okRoot = allowed.has(f);
      const okLib = f.startsWith("lib/") && f.endsWith(".js");
      const okDocs = f.startsWith("docs/") && f.endsWith(".md");
      if (!okRoot && !okLib && !okDocs) forbidden.push(f);
      if (/^(tests|data|reports|\.github|node_modules|tools)\//.test(f)) forbidden.push(f);
      if (/(^|\/)\.env($|\.)/.test(f) || /\.(pem|key)$/.test(f)) forbidden.push(f);
    }
    check(forbidden.length === 0, `forbidden files in package: ${[...new Set(forbidden)].join(", ")}`);
    check(info.size <= 200 * 1024, `packed tarball too large: ${info.size} bytes (budget 200 KiB)`);
    // Local path / obvious secret scan over the actual package file contents.
    const textExt = /\.(js|json|md|yml|yaml|txt)$/;
    const patterns = [
      /C:\\Users\\23017/i,
      /C:\/Users\/23017/i,
      /dsh-lab/i,
      /ghp_[A-Za-z0-9]{20,}/,
      /sk-[A-Za-z0-9]{20,}/,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    ];
    const leaks = [];
    for (const rel of files) {
      if (!textExt.test(rel)) continue;
      const abs = path.join(ROOT, rel);
      let text = "";
      try { text = fs.readFileSync(abs, "utf8"); } catch { continue; }
      for (const p of patterns) if (p.test(text)) leaks.push(`${rel} matches ${p}`);
    }
    check(leaks.length === 0, `local-path/secret pattern hit in package: ${leaks.slice(0, 5).join("; ")}`);
    console.log(`package: ${info.name}@${info.version}, files=${files.length}, packed=${info.size}B, unpacked=${info.unpackedSize}B`);
  }
}

// Local Markdown links in README/docs must resolve in the repository.
{
  const linkedDocs = ["README.md", "README.en.md", ...fs.readdirSync(path.join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
  for (const rel of linkedDocs) {
    const abs = path.join(ROOT, rel);
    const text = fs.readFileSync(abs, "utf8");
    const re = /\]\(([^)]+)\)/g;
    let m;
    while ((m = re.exec(text))) {
      let dest = m[1].trim();
      if (/^(https?:|mailto:|#)/i.test(dest)) continue;
      dest = dest.split("#")[0].replace(/^<|>$/g, "");
      if (!dest) continue;
      check(fs.existsSync(path.resolve(path.dirname(abs), dest)), `${rel} has a broken local link: ${m[1]}`);
    }
  }
}

if (errors.length) {
  console.error("META_RELEASE_FAIL");
  for (const e of errors) console.error(" - " + e);
  process.exitCode = 1;
} else {
  console.log("META_RELEASE_OK");
}
