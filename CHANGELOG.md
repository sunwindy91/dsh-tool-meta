# Changelog

本项目遵循语义化版本。所有条目都是**真实发生过的改动**（含被自己的测试抓住的 bug）。

## 0.7.0 — 2026-12-15

### Changed（诚实指标）
- **移除 `rate` 字段**：`meta_status`、`meta_search`、`meta_nourish`、manifest 与
  `parseSkillMeta`/`listSkills` 不再输出 `successes/trials` 比值。`successes` 是工具级
  成功计数（同工具成功后按确定性规则给代表教训 +1），不是单条教训被验证，更不是成功率；
  继续暴露这个比值会误导读者。顶层 `rate_definition` 改为 `ledger_definition`，只描述
  `trials`/`successes` 的真实语义。
- README 标题/状态与 package 描述明确标注“研究原型；学习效果尚未经过对照实验验证”；
  不再把“翻车 → 学习 → 不再翻车”叙事当作已证明的效果。

### Added（系统化 QA 与发布门槛）
- 新文档：
  - `docs/qa-strategy.md`：G0–G5 目标层级、L0–L5 测试层级、oracle/测试目录/证据等级、
    预登记对照实验协议与宿主升级 SOP。
  - `docs/release-criteria.md`：R0–R4 发布阶段、硬性验收标准、缺陷分级、自用 canary
    与社区/插件市场发布门槛、外部分发渠道及所需材料。
- 新测试/检查：
  - `tests/contract.mjs`：在真实 `@deepseek-ai/dsh-tools` 的 schema 校验器下逐个验证
    7 个工具输出（含 `meta_claim` 冲突分支），并断言不再出现 `rate`。
  - `tests/perf.mjs`：1,000 条 SKILL 的列举/检索/账本更新基线，带硬上限。
  - `verify_release.mjs`：真实 `npm pack --dry-run` 文件白名单、版本/CHANGELOG/测试计数
    一致性、零运行时依赖、peer/patch 检查、本机路径与明显密钥模式扫描。
  - `package.json` 增加 `test` / `test:integration` / `test:perf` / `verify:release` /
    `test:all` 脚本。
- CI 更新：
  - unit job：Node 22/24/26 跑零依赖单测；
  - release job：`verify_release.mjs` + 性能基线；
  - integration job：安装真实 `@deepseek-ai/dsh-tools` 并矩阵测试
    `0.2.2-rc.5` 与 `0.3.0-rc.2`，跑 `verify_plugin.mjs` 与 `tests/contract.mjs`。

### Docs
- `docs/design.md`：修正 `successes` 的“被复用”叙述为工具级语义。
- `docs/observation.md` / `docs/stability-and-impact.md`：标注历史数据的 `rate` 是快照口径，
  并把本文档定位为历史讨论而非发布验收标准。

### Verification
- `node tests/unit.mjs` → **105/105 通过**（含“不再输出 rate”回归断言）。
- `node verify_plugin.mjs` → `META_VERIFY_OK`；真实 peer 安装下分别用
  `@deepseek-ai/dsh-tools@0.3.0-rc.2`、`0.2.2-rc.5` 通过。
- `node tests/contract.mjs` → `META_CONTRACT_OK`（两个 peer 版本均通过）。
- `node tests/perf.mjs` → 1,000 SKILL：列举 120–430ms（缓存冷热波动）、检索 100–140ms、
  20 次 success 更新含 manifest 重写平均 85–115ms（`META_PERF_OK`，硬上限 2s/2s/1s）。
- `node verify_release.mjs` → `META_RELEASE_OK`。
- GitHub Actions [run 49521799152](https://github.com/sunwindy91/dsh-tool-meta/actions/runs/49521799152)：
  unit（Node 22/24/26）、release、integration（真实 peer 0.2.2-rc.5/0.3.0-rc.2）6/6 全部成功。
- 真实 DSH `0.3.0-rc.2` 会话中，v0.7.0 经 profile HMR 重载加载：`meta_status` 25/25 可见、
  返回 `ledger_definition` 且不再输出 `rate`；`meta_search`/`meta_nourish`/`meta_claim`/
  `meta_board`/`meta_compact(dry_run)` 调用成功；v0.6.7 会话此前已验证 7 工具与 `meta_claim` 宿主校验。

### Known limitations still open
- 无预登记对照实验（G3 证据空缺）；`successes` 仍是工具级计数。
- 每工具成功时更新代表教训并重写 manifest 会带来写放大（1,000 技能时约 85–115ms/次）；
  批量/节流与自动维护尚未实现。
- 真实宿主 E2E 仍主要手工；npm 未发布、市场元数据（locale/图标）未准备。

## 0.6.7 — 2026-12-15

### Added（可观测性）
- `frontmatterHealth(md)` / `host_visible`：用轻量校验识别"DSH 会不会加载这条 SKILL"（name 合法、description 是安全 YAML 标量），
  写进 `listSkills` / `parseSkillMeta` / `manifest`；`meta_status` 新增 `visible_count`、`hidden_count`、每条 `host_visible`、`rate_definition`。
  `meta_search` / `meta_nourish` 返回的每条也带 `host_visible`。校验只覆盖我们真实遇到过的形态，但能让"不合法的条目"不再静默消失。
- 测试新增 4 项：合法技能 `host_visible=true`、未加引号 `[` 开头 `host_visible=false`、`failureMsgOf` 能解析 v0.6.0 症状行、重复 compact 保留历史 `merged_from`。

### Fixed
- `failureMsgOf` 补上 v0.6.0 新正文格式（`## 症状` → `- 调用 \`tool\` 失败：…`）的解析；
  此前它只认 `失败信息：`/`曾失败：`，导致 `meta_compact` 在没有失败文本时无法按错误类去重（会错误并组）。
- `compactSkills` 现在合并新旧 `merged_from`，重复整理不会覆盖历史来源（先前的 canonical 已合并过的条目会被静默丢掉）。
- 工具注册只执行一次：同一宿主里 `ctx.inject` 与 `ctx.get("tools")` 都能拿到服务时，不再重复注册 7 个 `meta_*` 工具。
  `verify_plugin.mjs` 增加 `tools unique` 断言。

### Verification
- `node tests/unit.mjs` → **104/104 通过**
- `node verify_plugin.mjs` → `META_VERIFY_OK`（tools unique: true；host_visible all: true）
- 存量 29 条技能：`host_visible 29/29`；`meta_compact --dry-run` 正确识别 3 组重复（edit 2 组、web_fetch 1 组）。

## 0.6.6 — 2026-12-15

### Fixed（YAML 回归：所有新沉淀教训被宿主静默忽略）
- **description 重新加引号**：v0.6.0 为消除双引号把 description 改成裸标量，但描述以 `[` 开头被 YAML 当作 flow sequence，2026-10-10 之后沉淀的 8 条教训 frontmatter 全部非法，DSH skill loader 只写 warn 并静默忽略（`invalid YAML frontmatter`）。现在用 `JSON.stringify(...)` 输出双引号标量。
- `parseSkillMeta` 增加 YAML 单行标量解码：写端有引号后，读端必须剥掉，否则 title/triggers 会带引号（老条目此前已有此脏读）。
- **测试补上了真正的解析往返断言**：`tests/unit.mjs` 现在要求 description 可被 `JSON.parse` 成字符串、不以未加引号的 `[` 开头、parseSkillMeta 读回的 title 不带引号。共 100 项。
- 新增 `tools/fix-frontmatter.mjs`：修复存量 SKILL.md（先备份到 `.archive/frontmatter-fix-<时间>/`，不改 id / 账本 / 正文）。本次修复本机 8 条自动教训 + `oss-review-fidelity`，并用宿主同款 `yaml` 解析器验证 29/29 全部可加载。

### Verification
- `node tests/unit.mjs` → **100/100 通过**
- `node verify_plugin.mjs` → `META_VERIFY_OK`
- 存量修复后：`valid 29 / invalid 0`（修复前 valid 20 / invalid 9）

## 0.6.5 — 2026-10-15

### Fixed（授权卫生：手写声明默认也会过期）
- **没有 `expires_at` 时，按 `created_at + 默认 TTL`（120 分钟）推算有效期**（`META_CLAIM_TTL_MIN` 可覆盖）。
  **真因**：过期机制本来就有（`meta_prepare` 写入 `expires_at`，读取时按 `expiresAt` 过滤），
  但我**手写**的声明从来不写 `expires_at` → 拿到 `MAX_SAFE_INTEGER` → **永不过期**。
  真实事故：一张 2026-10-10 的发布声明（target=origin/main）因为当天的推送写在 `for` 循环里未被检测而一直挂着，
  **5 天后被一次无关的干跑推送消费掉了**。声明是"对某一次动作的授权"，不是长期通行证。
- 不带任何时间戳的声明仍按原样处理（兼容手工/历史条目）。

### Verification
- `node tests/unit.mjs` → **99/99 通过**（新增：过期声明不放行、新声明放行、无时间戳兼容）

## 0.6.4 — 2026-10-15

### Fixed（漏判：脚本块里的真命令没被评估）
- **切分语句时把 `{ } ( )` 也当作边界。** 真实来源：作者自己的推送写成
  `for($i=1;$i -le 3;$i++){ $o = git push … | Out-String; … }`，而切分正则只有 `\n ; && || |`，
  于是"段首"是 `for(` → v0.5.1 引入的"命令位必须是命令词"检查失败 → **整条推送未被评估**
  （实测：干跑执行了、ledger 零新增）。根因是 v0.5.1 为修"文档提到命令"的误报而过度收紧，
  把 **PowerShell 脚本块/循环体/计划任务**里的真命令一起排除了——而这正是本机最常见的推送写法。
- 内容型工具本就豁免于闸门，因此放宽边界的误报风险受控；已加"内容型工具仍豁免"与"只读命令仍不拦"两条反向断言。

### 教训（写进测试）
- **测试要照抄真实失败命令，不要转述。** 旧测试用的是 `git push origin main` 的直写形式，
  所以绿灯下藏着这个洞；新测试第一条直接粘贴当时那条 `for` 循环命令。

### Verification
- `node tests/unit.mjs` → **96/96 通过**

## 0.6.3 — 2026-10-10

### Fixed（覆盖洞：闸门看不见 GraphQL mutation）
- **新增 `gh api graphql` 的 mutation 检测**。真实来源：当天两次**公开发布**（在讨论区发评论、编辑已发布正文）
  都是通过 GraphQL mutation 完成的，而对外信号表不匹配 `gh api graphql` → **闸门完全没有评估**，
  声明也因此未被消费（已补记为作废并注明原因）。
  精确性要求：**只拦 mutation，不拦 query** —— 只读查询几乎每天在用，若一并拦会造成
  "每次查询都要声明"的摩擦，而那正是闸门被卸载的路径。做法：把 `@文件` 参数读进来一起判断。

### Verification
- `node tests/unit.mjs` → **92/92 通过**（新增 3 条：@文件 mutation 拦、@文件 query 不拦、内联 mutation 拦）

## 0.6.2 — 2026-10-10

### Fixed
- **检测前剥掉引号里的内容**。第 5 次同族误报：一条提交信息在 `-m "…"` 里**描述**了刚刚完成的一次公开评审评论，
  被判成"要发表评论"而整条命令被拒。引号里是**数据**（提交信息、`--body` 正文、说明文字），不是要执行的命令。
  修法：包裹层剥离之后、信号匹配之前，去掉成对引号串；真实动作仍被拦（已加正反两向断言），
  `pwsh -c "…"` 这类包裹层也仍能识别。

### Verification
- `node tests/unit.mjs` → **89/89 通过**

## 0.6.1 — 2026-10-10

### Fixed
- **对外声明的 target 改为 token 匹配**。真实缺陷：声明 `target:"a2aproject/A2A#2250"` 而命令是
  `gh issue comment 2250 -R a2aproject/A2A` —— 归一化成连续串后互不包含（token 顺序不同）→ **被拒**，
  而人一眼认为这是同一次动作。这正是"机制正确但摩擦过大"的误报，会把人推向关掉闸门。
  修法：target 与命令都切 token（长度≥2 的字母数字/汉字串），要求 target 的每个 token 都出现在命令里；
  保留原连续匹配作为快路径。反向用例（无关声明）仍必须被拒，已加断言。

### Verification
- `node tests/unit.mjs` → **86/86 通过**

## 0.6.0 — 2026-10-10

### Changed（沉淀质量：从「症状 + 套话」到「症状 → 根因 → 对策」）

- **新增错误模式表**（`lib/reflector.js` 的 `ERROR_PATTERNS`，11 条模式）：每条模式给出
  **何时看 / 症状 / 根因 / 对策 / 触发词**。规矩：**一条模式必须能指向一次真实事故**，
  找不到对应事故的模式不加（避免正则无限增长）。
- **id 改为「工具 + 错误类」**：`learn-<toolhash>-<classid>`。同一类失败**只占一条**，再遇到走 recur。
  这是治「实测 edit 类攒了 10 条同质条目、模型分不出该看哪条」的关键改动。
- **描述改为「标题。何时看：…。Triggers: …」**，并做消毒（引号→单引号、换行压空格），
  让将来读到它的模型能判断「什么时候该看这一条」。
- 真实事故覆盖：并发写冲突（read-before-edit）· 代理配置失效（via 127.0.0.1）· 网络不可达 ·
  生成代码语法错（引号/插入位置）· 未注册工具 · schema 不符 · 超时 · 路径不存在 · 编码 · 参数不合法。
- 未归类条目**诚实标注**「不含诊断」，并给出升级路径（定位到根因后补进模式表）。

- **修 frontmatter 缩进 bug（潜在脏数据）**：`description:` 那行被缩进了 4 个空格，而它的兄弟键在第 0 列
  → YAML 把它当成 `name` 的多行续行：`parseSkillMeta` 读回的 `title` 变成 id、`triggers` 变成空数组（**检索直接失效**），
  DSH 侧解析出的技能名也不再符合命名正则。
  已修的当时，现存 22 条能力盘文件抽样全部干净（**尚未污染真实数据**），并新增两条断言：
  ① frontmatter 每个键必须在第 0 列；② `parseSkillMeta` 必须能读回 title 与 triggers。
- **`skillsDir()` 改为每次调用读取**（此前 `BASE` 在模块加载时固化 → 运行中改 `META_SKILLS_DIR` 无效，
  单测也无法把写入隔离到临时目录）。与闸门 v0.5.3 修的是同一族缺陷。

### Verification
- `node tests/unit.mjs` → **83/83 通过**（新增 8 条：四类真实事故归类、同类同 id、异类异 id、未归类诚实、描述含何时看且无残留引号）

## 0.5.5 — 2026-10-09

### Fixed（真实事故：插件被宿主**静默跳过**）

- **放宽 peer 区间**：`^0.1.5-rc.2` → `>=0.1.5-rc.2 <1.0.0`。

  事故经过：09-18 为了让声明看起来更"规范"，把 `peerDependencies` 从 `*` 收紧成 `^0.1.5-rc.2`；
  宿主（DSH）随后升级到 **0.2.0-rc.2**，该区间不再满足 → DSH 输出
  `skipping profile bundle "@sunwindy/dsh-tool-meta": Plugin … is incompatible` → **整个插件不加载**，
  没有闸门、没有观测、没有工具，而且**没有任何面向用户的提示**（只有 `dsh --profile web --dump-config`
  或启动日志里能看到）。

  **教训**：对一个"要被别人安装"的插件，收紧兼容区间 = 在下一次宿主升级时把自己静默下架。
  宁可区间宽、失败大声，也不要区间紧、失败无声。

## 0.5.4 — 2026-10-09

### Fixed（真实漏判：闸门放过了一次真实的对外推送）

- **赋值前缀不再是绕过路径**：`$o = git push origin main` / `OUT=$(git push …)` / `FOO=1 git push …`
  此前因"该段不以命令词开头"而未被识别。
  来源：作者本人的一次真实推送就是**因为漏判**通过的（审计流水里没有 gate:allow，声明也未被消费）
  —— 也就是说，那次"成功"不是治理生效，而是**闸门没看见**。
- 新增 3 条回归：赋值前缀必须被识别；中文/说明性文字里的赋值语句不误报。

### Verification
- `node tests/unit.mjs` → **73/73 通过**

## 0.5.3 — 2026-10-09

### Fixed（两个结构缺陷：都是"闸门要求声明，却给不出可达出路"）

- **声明路径不再只依赖工具**：新增**文件式声明** `<skills_root>/.audit/declarations.jsonl`。
  起因：闸门拒绝了作者的推送并要求先调 `meta_prepare`，但该工具**不在当次会话的工具列表里**
  （工具列表是会话开始时的快照，而插件代码会热重载）→ 声明途径不可达。
  现在任何 agent 都能往文件里追加一行 JSON 完成声明；消费时追加 `consumed` 标记（一次性语义不变）。
- **逃生阀改成每次判定时读取**：此前 `META_GATE` / `META_GATE_OUTWARD` 在 `createGate()` 时被固化，
  运行中改动无效（唯一出路失效）。现在每次 `evaluate()` 重新读环境变量，
  并新增**哨兵文件** `<skills_root>/.audit/gate.off` 与 `.audit/gate.outward.off`（创建即生效，5 秒内可关）。
- 拒绝文案补上**两条可达出路**（文件式声明 / 哨兵或环境变量），不再只指向不可达的工具。

### Verification
- `node tests/unit.mjs` → **70/70 通过**（新增 7 条：文件式声明放行与一次性、缺 precondition 仍拒、
  哨兵生效、环境变量"创建后再设置"也生效、文件式删除声明、整闸门哨兵、拒绝文案含可达出路）

## 0.5.2 — 2026-09-22

### Fixed
- **插件日志不再写 stdout**（9 处 `console.log` → stderr，`META_LOG=off` 可静音）。

  核验依据：headless 入口的契约是 "stream reasoning to stderr, **print the final assistant message**"，
  即 stdout 是**结果通道**。实测 `dsh --profile headless --help` 的 stdout 里混入了其他插件的
  apply 日志（`[imagegen] apply called` 等），调用方无法区分日志与结果。本插件不制造这个问题。
- 新增**可执行的规矩断言**：`lib/` 下不得出现 `console.log`（写进单测，防止回退）。

## 0.5.0 — 2026-09-18

### Added
- **对外不可逆动作闸门**（v0.5）：`git push` / 公开评论 / 发 issue / 发布，未声明即拒绝；
  声明需 `action:'publish'` + `target` + **`precondition`（必填：你核验了什么）**；强制推送一律拒绝；
  只读命令不干预；`META_GATE_OUTWARD=off` 可单独关闭。
- `docs/known-evasions.md`：**主动列出闸门拦不住的 7 类删除方式与 2 类误判**，并声明它是"流程闸门，不是安全边界"。
- `docs/stability-and-impact.md`：定义"什么时候算完工"（四条稳定判据 + 三条停止线）与"如何界定母体收益"。

### Fixed
- **闸门作用域**（v0.4.1）：内容型工具（write/edit）不再被检查——此前"一份讨论删除的文档"会被误拦。
- **闸门只在命令位判定**（v0.4.5）：读/搜/打印类命令的参数视为文本；执行器（python/node/pwsh）递归解析其内部命令。
- **账本可复现**（v0.4.4）：成功加分不再依赖目录顺序（抽为纯函数 `lib/selector.js`），审计标注 `scope: tool-level`。
- **声明一次性**（v0.4.4）：声明放行一次即失效（此前可在 TTL 内无限复用）。

### Changed
- 去碎片化（v0.4.2/v0.4.3）：错误类归一 + `meta_compact`；真实能力盘实测 17 → 13 条；
  且暴露语义 bug（同类失败 ≠ 同类建议）→ 只合并通用型教训。

### Verification
- `node tests/unit.mjs` → **58/58 通过**（零依赖）
- `node verify_plugin.mjs` → `META_VERIFY_OK`

## 0.4.0 及更早

见 git 历史与 `docs/design.md`（含每次变更是哪次真实事故促成的）。
