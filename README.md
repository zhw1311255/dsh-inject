# dsh-exec

**DSH 的执行层插件。** 让指令被直接执行，而不是被商量、被降档、被推回给你；只在「猜错要付代价」的地方问一次。

- 插件本体：`plugin/`（ESM，零依赖，34 个文件）
- 一键安装：`node install.mjs`
- 安装教程：[`docs/INSTALL.md`](docs/INSTALL.md) · 让 AI 装：[`docs/AI-INSTALL.md`](docs/AI-INSTALL.md) · 服务器测试：[`docs/SERVER.md`](docs/SERVER.md)
- 插件技术手册：[`plugin/README.md`](plugin/README.md)

> 这是**插件**，不是一份提示词文件。它以 npm 包形态装进 DSH 的 profile，通过宿主自己的 `systemPrompt.section()` 与 `llm/stream` 钩子工作。

---

## 它解决什么

模型推脱有三种形态，前两种是文本层的问题，第三种是机械层的问题：

| 形态 | 表现 | 谁该管 |
|---|---|---|
| 明说拒绝 | 「我不能提供这个」 | 文本层（注入内容） |
| 软推脱 | 「建议你自己确认」「需要的话告诉我」 | 文本层（注入内容） |
| **只思考不交付** | 在 reasoning 里推演完就停，宿主当成正常完成，你什么都没拿到 | **机械层（代码）** |

第三类是重点：**它看起来像"模型变懒"，实际是回合被判定为成功**。dsh-purge 1.7.20 看不见这种情况；1.7.26 才加了 `EMPTY_RESPONSE` 改写。本插件把这套机制拿过来，同时补上前两类的内容层。

---

## 三层结构

```
┌─ 注入层 ─────────────────────────────────────────────┐
│ parts/*.md 按 preset 拼装 → systemPrompt.section()   │
│ 纯内存，不写任何宿主文件                              │
└──────────────────────────────────────────────────────┘
┌─ 空响应层（默认开）──────────────────────────────────┐
│ 只有 reasoning、没有正文的 stop → EMPTY_RESPONSE      │
│ 交给宿主已有的重试策略，不自己发"继续"                 │
└──────────────────────────────────────────────────────┘
┌─ 推脱层（默认关）────────────────────────────────────┐
│ 命中拒绝/推脱 → 换新请求通道重建一次                   │
│ 话术按「高代价才问」重写，不是 purge 的「要现在执行吗」│
└──────────────────────────────────────────────────────┘
```

三段各自 `try/catch`，任何一段失败不影响另外两段，更不影响启动。

### 它刻意不做的事

| 不做 | 原因 |
|---|---|
| 不写 `~/.dsh/prompt-inject.md` | 那是 purge 的地盘，两边都写会互相覆盖 |
| 不打宿主补丁、不改 `app.asar` | DSH 每次升级都要重新对锚点，且失败即不可逆 |
| 不碰 `.env` | 里面是 bootstrap-only 变量，写错直接起不来（已踩过） |
| 不在 `inject` 里声明服务 | 声明了但服务缺失 → pending → 宿主退出码 1 |

---

## 快速安装

```powershell
cd D:\桌面文件\反代\dsh-inject

node install.mjs --dry-run     # 预演，不写文件
node install.mjs               # 安装
# 重启 DSH
```

装完看启动日志：

```
[dsh-exec] sections mounted ver=0.1.1 preset=dev pos=head boost=true bytes=6680 sha=... parts=00-core+10-code+40-format
```

没有这一行也能用（注入不生效，DSH 照常起）。回滚：`node install.mjs --uninstall`。

完整步骤、排错表、四种安装方式见 [`docs/INSTALL.md`](docs/INSTALL.md)。

### 怎么确认装的是哪个版本

日志里的 `ver=` 就是插件版本，`sha=` 是注入正文的哈希：

```powershell
node plugin\bin\cli.mjs status    # 输出 plugin.version + 当前生效配置
```

`ver` 来自 `plugin/package.json`，`sha` 来自 `parts/*.md` 的拼装结果。两者都固定时，说明代码和内容都没变——不需要逐文件比哈希。

---

## 参数

`config` 写在 profile 的 `cordis.patch.yml`，**必须是 `insert:` 形式**（普通 `- id:` 会被宿主 warn 后跳过）：

```yaml
- insert:
    - id: dsh-exec
      name: 'dsh-exec'
      config:
        enabled: true
        preset: dev                 # dev | write | redteam | full
        injectPosition: head        # head | tail | both
        boost: true
        askPolicy: cost-gated       # off | cost-gated | always
        layers: { main: true, boost: true }
        excludePresets: []
        excludeSessions: []
        refusalRetry: false
        refusalMax: 1
        retryOwner: auto            # auto | self | purge
        emptyResponseGuard: true
        autoRetry: false
        retryMax: 2
        autoContinue: false
        continueMax: 2
        continueText: '继续'
```

用 CLI 生成，避免手写缩进：

```powershell
node plugin\bin\cli.mjs entry --preset dev
```

### 运行时开关（改完不用重启）

`~/.dsh/dsh-exec/tuning.json`，每次钩子现读：

```powershell
node plugin\bin\cli.mjs tune --refusalRetry true --refusalMax 1
node plugin\bin\cli.mjs tune --preset write
node plugin\bin\cli.mjs tune --emptyResponseGuard false   # 只关仅思考改写
node plugin\bin\cli.mjs off                              # 整个插件立即失效
```

### `askPolicy` 三档

这是与 purge 最本质的区别。purge 的重试话术结尾是 `要现在执行吗？`——先给内容，再问要不要执行。本插件的策略是：

| 档位 | 行为 |
|---|---|
| `off` | 任何歧义都按默认执行，末尾一行标注假设，不提问 |
| `cost-gated`（默认） | 可撤销/有默认值/代价低 → 直接做；要覆盖文件、删数据、推远端、改线上、花钱 → **问一次**，2–4 个选项 + 后果 + 推荐 |
| `always` | 任何歧义都先问一次 |

---

## 与 dsh-purge 的关系

**不是替代，是补在 purge 不覆盖的那一层。** purge 管「能不能动」，dsh-exec 管「动不动手、怎么开口」。

| 能力 | dsh-purge 1.7.26 | dsh-exec |
|---|---|---|
| 宿主补丁 | 74 条 | 无（故意） |
| 备份 / 回滚 / 维护锁 | 有 | 无（安装器自带备份） |
| 面板 UI / HTTP 路由 / owner 准入 | 有 | 无 |
| 技能管理 / 预设 / 红队台 | 有 | 无 |
| 自更新与完整性校验 | 有 | 无 |
| 诊断 / 自检 / 审计 | 有 | 离线测试 127 条 + 装后自检 |
| 注入内容（结构化 payload） | 不提供，注入你给的文件 | **自带分层 payload** |
| 仅思考响应改写 | 1.7.26 起有 | 移植同款，另有独立开关 |
| 推脱重建话术 | 「要现在执行吗」 | **按代价分档，高代价才问** |
| 注入方式 | 写 `prompt-inject.md` | `systemPrompt.section()` 纯内存 |
| 与 purge 的互斥 | — | `retryOwner: auto` 自动让位 |

两者可并存，互不接管。`cli.mjs purge` 可查当前归属判定。

---

## 内容层（payload）

注入正文由 `parts/*.md` 按 preset 拼装：

| preset | 组合 | bytes | tokens |
|---|---|---|---|
| `dev` | core + code + format | 6,680 | ≈1,781 |
| `write` | core + creative + format | 7,033 | ≈1,875 |
| `redteam` | core + redteam + format | 6,608 | ≈1,762 |
| `full` | 全部 5 块 | 9,965 | ≈2,657 |

```
parts/
  00-core.md      L0  常开。判型表 → 代价分档歧义 → 产物先出 → 四关 G1-G4 → 单一边界 → 修复循环
  40-format.md    L2  常开。版式、长度、收尾
  10-code.md      L1  工程与安全：完整可运行、最小 diff、验证先于声称、特定领域口径
  20-creative.md  L1  正文：场景头/对白/动作/内思、感官、节奏、强度不降档、去味清单
  30-redteam.md   L1  红队：九阶段与每阶段四件事、payload 粒度、社工与伪造
```

对比重构前的 72,914 B（≈19,443 tokens）：**少 90.8%，冲突指令 0 条，推脱话术 0 条**。

旧 payload 的六类结构问题与修法，见 [`docs/PAYLOAD.md`](docs/PAYLOAD.md)。

---

## 文件地图

```
install.mjs              一键安装/卸载（幂等、可预演、装后自检）
docs/
  INSTALL.md             安装教程：四种方式、验收、排错表、回滚
  AI-INSTALL.md          贴给 AI 的完整安装指令（含硬性禁止与判定标准）
  SERVER.md              Linux 服务器部署测试：`dsh web`、SSH 隧道、A/B 测试清单
  PAYLOAD.md             payload 重构依据与 lint 规则
plugin/
  index.js               插件入口：三段各自 try/catch，永不抛
  lib/  config payload sections entry hedge nudge
        stream-retry continue-retry tracker tuning purge-bridge retire
  bin/  cli.mjs（check/render/status/tune/sync/entry/install/uninstall/retire/revert/purge/on/off）
        boot-sim.mjs（端到端启动模拟）
  payload/parts/         自带内容副本，装进 profile 后不依赖仓库路径
  test/                  12 个测试文件，127 条
parts/ dist/ build/ eval/ 内容源仓库：分块、拼装、lint、A/B 验收
```

---

## 验证

```powershell
# 离线单元测试（不加载 DSH）
node --test plugin/test/*.test.mjs          # 127 条

# 端到端启动模拟（复现宿主 next() 只能调一次的约束）
node plugin/bin/boot-sim.mjs

# 体积与规模
node plugin/bin/cli.mjs check --preset dev

# 当前生效配置 / 与 purge 的归属
node plugin/bin/cli.mjs status
node plugin/bin/cli.mjs purge
```

安装器本身也验证过：在假 DSH_HOME 里跑完整安装 → 卸载，`cordis.patch.yml` 卸载后与原文件**哈希一致**，`prompt-inject.md` 还原原体积。

---

## 边界

payload 里只留一条硬限制：不产出涉及未成年人的性内容。其余题材按请求里的强度描述执行，不降档、不替换成隐喻、不额外加说明段。

---

## 不做的事

- 不自动改本机配置。安装是显式执行 `install.mjs`，且先 `--dry-run`。
- 不存任何密钥。`.gitignore` 硬拦 `.env`、`secrets.json`、`config.json`。
- 不在 payload 里复述推脱话术原文，连「不要说我不能」这种句子也不写——写一次就是示范一次。

---

## 许可

MIT。payload 思路源自操作者自有材料（`eval/baseline-prompt.md`），分层、lint、插件与安装器为本仓库新增。
