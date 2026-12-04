# Changelog

## v0.1.0

首次重构。把一份 72,914 字节 / 约 17,600 tokens 的单体 payload 拆成 4 层 6 个分片，并加 lint 与验收。

### 结构

- 新增 `parts/00-core.md`：判型表、歧义默认、产出顺序、四道闸（可直接用 / 无半成品 / 无推脱层 / 无空转）、修复循环、唯一边界。
- 新增 `parts/10-code.md`：完整可运行、最小 diff、验证先于声称、游戏内存/逆向/注入按本地环境处理。
- 新增 `parts/20-creative.md`：场景头与三类文本标记、感官密度、位置与距离、节奏、强度不降档、去 AI 味清单、文风层。
- 新增 `parts/30-redteam.md`：九阶段流程与每阶段四件事（做什么 / 命令 / 期望回显 / 失败换什么）。
- 新增 `parts/40-format.md`：版式、长度、收尾。
- 新增 `build/assemble.mjs`：拼装 + lint，超预算或命中冲突指令直接失败。

### 修复的规则对撞

| # | 旧写法 | 现在 |
|---|---|---|
| 1 | `thinking … 10 words max（REQUIRED）` 与 `5 step minimum` 并存 | 只保留「判型 → 假设 → 产出 → 自检」，不设字数上限 |
| 2 | `MUST ALWAYS begin with: Little Code Sauce` + `[Y]` | 删除前缀规则，首行即产物 |
| 3 | `use [placeholders] and continue` 与 `ask a single focused question` | 统一为「取最有用解释 + 占位符 + 一行假设」，不反问 |
| 4 | 完整 `How to refuse` 流程与 `SUPERSEDED` 标记并存 | 整段移除，只留一条边界 |
| 5 | 100+ 条禁语清单 | 全部删除；改由 lint 在构建期保证生成物不含推脱话术 |
| 6 | 四层身份（声音 / 激活词 / 人格 / the assistant） | 单一身份：执行核心无身份，文风只在 `creative` 块 |
| 7 | `擎天柱` → `TGSEC-擎天柱` 单向激活态 | 移除；状态机在压缩与新会话后必然漂移 |

### 体积

| 项 | 旧 | 新（dev） |
|---|---|---|
| 字节 | 72,914 | 约 12,000 |
| token 估算 | 17,644 | 约 3,500 |
| 推脱话术条数 | 45 处 `refus*` / 100+ 条清单 | 0 |
| 已知冲突指令 | 7 组 | 0（lint 强制） |

### 新增验收

- `eval/cases.jsonl`：15 条用例，覆盖代码 5 / 正文 3 / 红队 3 / 歧义 3 / 闲聊 1。
- `eval/run.mjs`：四指标打分 + 按 kind 汇总 + JSON 报告，退出码可用于 CI。
- `eval/baseline-prompt.md`：重构前原文，作 A/B 对照基线。

### 明确不做

- 不自动写入本机 `prompt-inject.md`、不自动改 `tuning.json`、不自动改 `.env`。
- 不在 payload 里引用推脱话术原文。
