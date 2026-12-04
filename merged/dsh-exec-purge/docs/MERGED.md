# dsh-exec-purge 合并包

基于 **dsh-purge-community 1.7.26**（GitHub 官方 tgz，SHA256 `a72948e4bec4a8428cc64112bbb82e25c7a6007be06f172d55153284ae9f017d`）的完整源码，把独立插件 `dsh-exec 0.1.2` 的内容层与话术层做进去。

**对外只有一个包、一个 entry、一个配置面**：`dsh-purge-community`。不再需要两个插件并存。

## 合并进来的东西

| 层 | 内容 |
|---|---|
| 内容层 | `payload/parts/` 5 块（判型表、代价分档、四关、规模硬阈值、Voice、红队、输出契约） |
| 注入段 | `dsh-exec`（order `GLOBAL_PROMPT_ORDER + 2`）与 `dsh-exec-boost`（`+50001`），与 purge 自己的段错开 |
| 话术层 | `askPolicy` 三档（`off` / `cost-gated` / `always`），替代 purge 的 `要现在执行吗` 结尾 |
| 修复 | `withNudge` 在 `system.content` 是纯字符串时不追加话术的上游 bug |

## compact preset（省 token，执行力不变）

`payload/parts/50-compact.md` 把 5 块 payload 的硬规则压成单块：

| | compact | dev |
|---|---|---|
| 字节 | 3,566 B | 6,680 B |
| tokens | ≈951 | ≈1,781 |
| 硬规则覆盖 | 14/14 | 14/14 |

`payloadPreset: "compact"` 省 830 tokens/轮（46%），默认仍是 `dev`。`compact.test.mjs` 逐条核对判型/歧义/问一次/不提问/产物先出/120 行/G1–G4/唯一边界/未成年/最小 diff/调试。

## 新增 tuning 字段

`$DSH_HOME/dsh-purge/tuning.json`（与 purge 共用同一个文件）：

```json
{
  "execPayload": true,
  "payloadPreset": "dev",
  "askPolicy": "cost-gated"
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `execPayload` | `true` | 是否注入结构化 payload |
| `payloadPreset` | `dev` | `dev` / `write` / `redteam` / `full` |
| `askPolicy` | `cost-gated` | `off` = 不提问；`cost-gated` = 高代价才问一次；`always` = 任何歧义都问 |

原有的 `refusalRetry` / `refusalDecompose` / `refusalSeed` 仍控制重试臂，语义不变。

## 验证

```bash
node --test merge-test/*.test.mjs   # 7 条增量测试
node merge-test/boot-sim.mjs        # 段注册 + 正文 6680 B
npm pack --dry-run                  # 确认 payload/ 在包里
```

## 不变的部分

purge 的 74 条宿主补丁、面板、HTTP 路由、owner 准入、备份回滚、技能、预设、红队台、自更新、审计 —— 全部原样保留。

## 安装

和 purge 官方装法一致：`dsh plugin --profile web add <本包 tgz>`，重启 DSH。
**不自动 apply、不自动重启** —— 按 AGENTS.md 的边界。
