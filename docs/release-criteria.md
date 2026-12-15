# 发布验收标准与对外发布路径

> 本文定义"什么时候可以发布到社区/插件市场"以及"什么证据才算通过"。
> 测试方法见 [`qa-strategy.md`](qa-strategy.md)。
>
> 硬规则：**任何对外发布（npm publish、GitHub topic/About/Release 修改、社区发帖、
> 市场提交）都需要维护者（用户）明确确认**；没有对照实验证据时不得使用效果性措辞。
> 当前版本尚未达到社区/市场发布门槛，只处于内部 QA 阶段。

## 1. 发布阶段（Gates）

| Gate | 面向谁 | 必须满足 | 允许做什么 |
|---|---|---|---|
| **R0 开发基线** | 维护者 | 相关测试通过；无已知数据丢失/宿主加载失败 | 本地开发、分支提交 |
| **R1 QA 候选** | 维护者/自用 | R0 + 全自动测试 + 打包检查 + 已知限制文档 + 本轮缺陷修复 | 打预发布 tag、内部 canary；不对外宣传 |
| **R2 社区预览** | GitHub/DSH 社区早期用户 | R1 + 干净 profile 实机安装 + 连续自用观测 + 无未解决 P0/P1 + 安装/回滚说明 | GitHub prerelease、社区征求意见（需用户确认） |
| **R3 插件市场** | 市场用户 | R2 + npm 发布（或市场认可的源）+ 市场元数据/兼容矩阵 + 稳定窗口 + 至少 2 个独立环境验证 | 提交到插件市场/目录（需用户确认） |
| **R4 效果声明** | 需要在 README/发布说明中声称学习效果 | R3 + 预登记的 E3 对照实验（见 QA §6） | 在限定范围内声明效果；否则保持“实验性/未证明”措辞 |

Gate 是逐级推进的，不能用高级别市场曝光反推低级别证据已经成立。

## 2. 硬性验收标准（所有对外发布必须满足）

以下项目任一失败即阻断发布（Blocking）：

1. **自动化测试**
   - `node tests/unit.mjs`：全部通过。
   - `node verify_plugin.mjs`（真实 peer 依赖下）：`META_VERIFY_OK`。
   - `node tests/contract.mjs`：7 个工具的输出全部通过真实
     `@deepseek-ai/dsh-tools` 的 schema 校验，0 违例。
   - 所有 `lib/*.js`、`tests/*.mjs`、`verify_*.mjs`、`tools/*.mjs` 语法检查通过。
   - CI 在声明的 Node/OS 矩阵上为绿；不允许跳过关键测试。
2. **宿主合同**
   - 真实 DSH 目标版本能加载插件、没有 `skipping profile bundle` /
     `disabling profile plugin` / 安装拒绝；当前基线为 **DSH 0.3.0-rc.2**。
   - `meta_*` 恰好 7 个工具、无重复、无 schema 输出错误。
   - `meta_status` 报告中活动 SKILL 的 `host_visible=false` 数为 0；真实 loader 的
     可见目录包含全部预期技能（当前 25 条）。
   - 新生成的 SKILL 能在真实宿主中刷新可见；非法 YAML 被 `host_visible` 如实暴露。
3. **安全与治理不变量**
   - 闸门：通配符拒绝、受保护路径拒绝、未声明删除拒绝、声明后仅消费一次、TTL 生效、
     内容型工具不误伤、只读命令不误拦；提供 `meta_prepare` 的声明/审计。
   - 审计流水含 UTC 时间、ledger tag、prepare/allow/deny、archive/restore/compact、
     verify 等事件；不存在静默删除技能/账本的路径。
   - 归档而非删除；`pinned` 不可被自动归档；合并保留历史 `merged_from`。
   - 错误/日志不泄露凭据、不把大段用户内容落盘；失败消息有长度上限。
4. **数据与回滚**
   - manifest、账本、技能文件在正常路径与一轮 compact/restore 后一致。
   - 升级/回滚手册可执行：DSH 桌面壳重启、旧版本回退、系统 Node/CLI 回退（如适用）
     有明确步骤；不在文档中承诺不可验证的回滚。
5. **包装与安装**
   - `npm pack --dry-run` 包内文件严格符合白名单：`lib/**/*.js`、`cordis.patch.yml`、
     README、CHANGELOG、LICENSE、`docs/**`、package.json；不包含 tests、data、
     reports、node_modules、本机路径、临时备份。
   - 干净 `DSH_HOME`/profile 安装（npm tarball 或市场来源）后能启动并调用 7 个工具；
     不在安装/启动阶段写入真实技能库。
   - peer 依赖区间覆盖目标版本，并对声明区间内的代表旧版本复测；未验证的范围必须写明
     风险，不能用宽区间替代实测。
6. **文档与可维护性**
   - README/README.en/CHANGELOG/版本号一致；测试计数、安装方式、限制、已知边界与
     安全声明准确；链接可解析；`docs/qa-strategy.md` 与本文随版本更新。
   - 代码与文档不冲突；无过期的“稳定/已验证效果”声明。
7. **可观测指标**
   - `meta_status` 不再输出会被理解为成功率的 `rate`；只输出可解释的账本字段
     （`trials`、`successes`、语义说明）和宿主可见性。`tools/observe.mjs` 的历史
     schema 与现行输出必须标注清楚。
   - 任何效果相关展示必须注明证据等级；没有 E3 时写“未验证/实验性”。

## 3. 建议门槛（非自动测试可以完全判定）

### 3.1 自用 canary（R1 → R2）

初始建议门槛（首个 canary 后按实际使用强度复核）：

- 至少连续 7 天正常使用本插件；覆盖至少 20 个真实会话；
- 期间无 P0/P1 事故：无数据丢失、无宿主加载失败、无输出 schema 错误、无静默技能
  不可见；
- 至少经历一次真实的“失败 → 沉淀 → 新会话可见/检索”闭环（若期间没有新失败，写“未发生”，
  不伪造覆盖）；
- 收集并分类新的误学习/噪音样本；已知问题有工单/文档，不阻塞发布。

### 3.2 插件市场（R2 → R3）

初始建议门槛（可由维护者根据发布范围调整）：

- 至少完成 7 天 R2 社区预览，收集并处理反馈；
- 至少 2 个独立环境（不同机器/不同 DSH_HOME 或不同维护者）成功安装并调用工具；
- 发布后至少 30 天内无 P0/P1 事故，或有可验证的规避/回滚方案；
- npm 包（或市场认可的 Git 源）可用；市场元数据按渠道要求补齐；
- README 明确写出证据等级和已知限制；不宣称未证明的学习效果。

## 4. 缺陷等级与阻断规则

| 等级 | 示例 | 发布处理 |
|---|---|---|
| **P0** | 宿主无法加载；工具注册失败/崩溃；技能或审计数据不可恢复丢失；安全/凭据泄露；错误删除真实文件 | 立即停止使用/修复/回滚；发布阻断 |
| **P1** | 新技能静默不可见；工具输出 schema 错误；账本/manifest 损坏；闸门对已声明正常操作误拒或对常见删除误放行且未在 known-evasions 声明；发布包缺失关键文件/版本不一致 | 发布阻断，直到修复或有经批准的临时缓解 |
| **P2** | 检索排序差导致噪音；性能回归但未崩溃；非关键字段/文档不一致 | 记录并排期；可带已知问题发布但必须披露 |
| **P3** | 文案/排版/非关键链接错误 | 不阻断 |

已公开在 `docs/known-evasions.md` 的启发式边界不自动算 P0/P1，但若实际绕过造成破坏未
被文档化、或声明的保证失效，按对应等级升级处理。

## 5. 对外分发渠道与所需材料（截至 2026-12-15 的公开信息）

> 规则会变化；真正提交前以各仓库/官方页面当期说明为准。以下只准备材料，不执行
> 任何外部写操作。

### 5.1 npm（一键安装的前提）

- 公开包 `@sunwindy/dsh-tool-meta`（`publishConfig.access=public`）；当前本机未登录
  npm，需要维护者提供一次性登录或 granular publish token。
- 发布前：`npm pack --dry-run` 文件清单、版本/tag、README/CHANGELOG、代码测试。
- 外部动作：`npm publish --access public`（需用户确认）。

### 5.2 DSH 插件市场/索引

- DSH 的内置 **Plugins** 页面是官方安装入口；当前文档（`docs/user/guide/plugin-market`）
  说明 DSH 不随包附带索引源，Discover 需要用户自行添加 index URL（自定义插件索引）。
- 插件市场索引是 format 1 的 JSON（plugins + versions + 来源），可放在任意 HTTPS 静态
  主机；官方文档提供 index 生成器与校验器。索引只负责发现/来源，不背书内容。
- 进入社区市场/目录的常见前提（以指南和目录仓库当期规则为准）：
  - 公开 GitHub 仓库；`package.json` 有非空 `dsh.bundle.patch` 且 patch 在默认分支；
  - 建议提供 locale/图标/详情页，便于卡片展示；
  - 给 GitHub 仓库添加 `dsh-plugin` topic，部分市场（如 1024 Store/dsh 社区商店）
    会自动抓取并静态校验；
  - 发布 npm 后可解锁一键安装；未发布 npm 时可能只能浏览仓库链接；
  - `dsh-market` 明确要求不要向仓库发插件条目 PR，提交以该仓库 README 的入口为准；
  - `awesome-deepseek-harness-plugins` 等目录支持 catalog PR 或自动发现。
- 参考（外部，2026-12-15 查阅）：
  - DSH 官方插件索引文档：<https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market.md>
  - 社区指南《上架插件市场：完整指南》（第三方，2026-11-15 更新）：
    <https://cdn.jsdelivr.net/npm/dsh-document-view@1.1.1/docs/PUBLISHING.md>
  - 1024 Store 目录：<https://github.com/imsai-sh/awesome-deepseek-harness-plugins>
  - dsh-market：<https://github.com/dsh-market/dsh-market>

### 5.3 官方社区/社区公告

- 官方 DeepSeek Harness 仓库及其社区渠道（以发布时官方指引为准）适合发布：
  使用场景、真实观测数据、证据等级、已知限制、安装/回滚方法。
- 对外帖文必须给出：能复现的安装、证据等级（E0–E4）、局限与隐私说明；不得使用
  未证明的“自进化/越用越聪明”效果文案。
- 外部发帖/评论/PR 均需要用户确认后执行。

### 5.4 发布包应准备的材料

- [ ] npm tarball / registry 版本；SHA 或发布记录；
- [ ] README / README.en 更新：能做什么、不能做什么、安装/回滚、兼容矩阵；
- [ ] CHANGELOG 对应版本；Git tag / Release notes；
- [ ] locale 展示元数据与图标（如果目标渠道要求/建议）；
- [ ] 测试证据：CI 链接、单元/合同/集成/性能、DSH 实机日志摘要；
- [ ] 已知缺陷与边界（`known-evasions.md`、QA 文档链接）；
- [ ] 数据/隐私说明（哪些内容写入 `~/.dsh/skills` 和 audit；不会自动上传）；
- [ ] 安全与供应链检查结果（无凭据/本机路径/私有文件进入包）；
- [ ] 回滚说明（DSH 版本、系统 Node/CLI，若涉及安装层）。

### 5.5 需要用户明确确认的外部动作

- npm 登录/发布、GitHub topic/About 修改、Release/标签推送、社区发帖/评论、
  向 1024 Store/dsh-market/其他目录提交、修改任何第三方仓库。
- 本仓库在不确认前只做本地变更与测试，不执行上述外部写操作。

## 6. 当前状态（v0.7.0 基线，2026-12-15）

本轮已完成：

- 新增 [`qa-strategy.md`](qa-strategy.md)、本文，以及契约/性能/发布检查脚本与 CI 配置；
- 移除 `rate` 误导字段，改为 `ledger_definition` + 原始 `trials`/`successes` 语义；
- `node tests/unit.mjs` → **105/105**；`verify_plugin.mjs` → `META_VERIFY_OK`；
  `tests/contract.mjs` → `META_CONTRACT_OK`；
- 在干净临时副本安装真实 peer：`@deepseek-ai/dsh-tools@0.3.0-rc.2` 与 `0.2.2-rc.5`
  均通过 verify + contract；
- `tests/perf.mjs`（1,000 技能）→ 列举 120–430ms（缓存冷热波动）、检索 100–140ms、
  20 次 success 更新（每次重写 manifest）平均 85–115ms，满足硬上限；
- `verify_release.mjs` → `META_RELEASE_OK`；当前 npm pack 19 个文件，
  packed 约 85–86KB / unpacked 约 206KB（2026-12-15 本机读数）；
- 真实 DSH `0.3.0-rc.2` + Node `24.24.0` 会话中 v0.7.0 曾通过 profile HMR 重载加载：
  `meta_status` 25/25 可见、改用 `ledger_definition` 且不再输出 `rate`；
  `meta_search`/`meta_nourish`/`meta_claim`/`meta_board`/`meta_compact(dry_run)` 调用成功；
  干净 profile 安装仍待自动化；
- GitHub Actions [run 49521799152](https://github.com/sunwindy91/dsh-tool-meta/actions/runs/49521799152)
  全绿：unit（Node 22/24/26）、release、integration（真实 peer `0.2.2-rc.5`、`0.3.0-rc.2`），6/6 job。

仍未达标/待补（进入 R2/R3 前必须处理或明确接受）：

- 无预登记的对照效果实验（G3 证据空缺；不得使用效果性文案）；
- 自动维护/定期整理、库规模上限、噪音教训的持续治理尚未实现；
- 1,000 技能时每次 success 更新仍重写 manifest（写放大）；批量/节流方案未做；
- 真实 DSH 干净 profile 安装/E2E 仍为手工，尚未固化成可在发布前重复运行的脚本；
- npm 未登录、未发布；GitHub topic/Release、社区/市场提交均未执行；
- locale/图标等市场展示元数据与完整兼容矩阵未整理；
- 并发写、损坏恢复、权限/磁盘失败注入尚未形成自动化测试。

**Gate 判断**：CI 实跑与 v0.7.0 真机加载已完成，工程证据进一步推进；但干净 profile 安装、
自用 canary、稳定窗口和效果证据仍未完成，**尚未达到社区预览/插件市场发布门槛**。
**不**执行任何对外发布动作，除非用户另行确认。

## 7. 建议的迭代顺序（非承诺）

1. **v0.7.x hardening**：CI 已实跑变绿；把干净 profile 的真实 DSH 安装/启动/7 工具
   冒烟固化为脚本；补并发写、损坏恢复、权限失败测试。先不加新功能。
2. **v0.8 G2（可成长）**：库健康观测、环境噪音过滤（带“不误杀可学习失败”的反向测试）、
   可选自动维护/有界库，以及 success 账本写入的批量/节流（解决写放大）；保留所有归档/
   回滚能力。
3. **v0.9 G3（可验证成长）**：落地预登记 A/B 评测 harness 与首个 pilot；无论正负结果都
   公开数据与边界。
4. **v1.0 R2/R3（可传播）**：完成自用 canary 与社区预览反馈；补齐 locale/图标/市场元数据、
   npm 发布、仓库 topic/Release、社区公告与市场提交（全部仅在用户确认后执行）。

---

_相关文档：[`qa-strategy.md`](qa-strategy.md) · [`known-evasions.md`](known-evasions.md) ·
[`stability-and-impact.md`](stability-and-impact.md)_
