// tools/fix-frontmatter.mjs — 修复存量 SKILL.md 的 description frontmatter
//   node tools/fix-frontmatter.mjs            # 真写（先备份到 .archive/frontmatter-fix-<时间>/）
//   node tools/fix-frontmatter.mjs --dry-run  # 只看要改什么
//
// 背景：v0.6.0（2026-10-10）把 description 改成不加引号；而描述以 `[` 开头，
// 会被 YAML 当成 flow sequence，导致之后新沉淀的教训全部被 DSH skill loader
// 静默忽略（宿主 skill file ignored: invalid YAML frontmatter）。
// 本工具只把 description 重新写成 JSON 双引号标量；不改 id / 账本 / 正文。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeManifest } from '../lib/skillwriter.js'

const ROOT = process.env.META_SKILLS_DIR || path.join(os.homedir(), '.dsh', 'skills')
const DRY = process.argv.includes('--dry-run')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

let fixed = 0
let already = 0
let skipped = 0
const report = []

for (const d of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.startsWith('.')) continue
  const file = path.join(ROOT, d.name, 'SKILL.md')
  if (!fs.existsSync(file)) continue
  const md = fs.readFileSync(file, 'utf8')
  const fmMatch = md.match(/^---\n([\s\S]*?)\n---/)
  if (!fmMatch) {
    skipped++
    report.push(`  跳过（无 frontmatter）: ${d.name}`)
    continue
  }
  const line = fmMatch[1].match(/^description:\s*(.*)$/m)
  if (!line) {
    skipped++
    report.push(`  跳过（无 description）: ${d.name}`)
    continue
  }
  const raw = line[1].trim()
  let valid = false
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      JSON.parse(raw)
      valid = true
    } catch {}
  }
  if (valid) {
    already++
    continue
  }
  const quoted = JSON.stringify(raw)
  if (!DRY) {
    const backup = path.join(ROOT, '.archive', `frontmatter-fix-${stamp}`, d.name)
    fs.mkdirSync(backup, { recursive: true })
    fs.writeFileSync(path.join(backup, 'SKILL.md'), md, 'utf8')
    fs.writeFileSync(file, md.replace(/^description:.*$/m, `description: ${quoted}`), 'utf8')
  }
  fixed++
  report.push(`  ${DRY ? '[dry] ' : ''}${d.name}`)
}

if (!DRY) writeManifest()
console.log(report.join('\n'))
console.log(`\n${DRY ? '[dry-run] ' : ''}修复 ${fixed} 条 · 已合法 ${already} 条 · 跳过 ${skipped} 条 · 目录 ${ROOT}`)
