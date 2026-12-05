# dsh-exec · 已转为分离版部署

> 仓库：`https://github.com/zhw1311255/dsh-inject`
>
> ## ⚠️ 合并版已弃用（2026-12）
>
> **当前唯一推荐的部署方式在另一个仓库：[`zhw1311255/dsh-config-jp`](https://github.com/zhw1311255/dsh-config-jp)**
> 形态是「官方 `dsh-purge-community` + 独立 `dsh-exec`」两个包，不再是本仓库的合并包。
>
> ```bash
> git clone https://github.com/zhw1311255/dsh-config-jp.git
> cd dsh-config-jp && bash install.sh
> ```
>
> ### 为什么弃用合并包（实测结论）
>
> | 问题 | 后果 |
> |---|---|
> | 包名与版本和官方 `dsh-purge-community@1.7.26` **完全相同** | 无法区分；官方安装/自更新会把它覆盖，增强层消失，表现为「装了插件但模型照旧推脱」 |
> | 继承了官方 `dsh.install.tarball`（指向官方 release） | 自更新回到官方版 |
> | `lib/tuning.js` 默认 `refusalRetries: 0` | 出厂只有 1 臂重试 |
> | 与官方 25 KB `prompt-inject.md` 同时注入（31.8 KB） | 两套内容互相稀释，结构化规则被淹没 |
> | 上游一有更新就得重新合并打包 | 升级成本高，容易漏合 |
>
> 分离版里 `dsh-exec` 是**独立包名**，不受官方更新影响；自带 3 臂反推脱
> （execute → reframe → seed 预填），开关在 `~/.dsh/dsh-exec/tuning.json`，改完不用重启。

---

本仓库保留为源码与历史对照：

这个仓库里有两条线：

| 目录 | 是什么 | 状态 |
|---|---|---|
| `merged/dsh-exec-purge/` | **主力产品**：基于 GitHub 官方 [kingcharleslzy-ai/dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge) v1.7.26，合入 dsh-exec 的全部功能，**一个包、一个 entry、一个配置面** | ✅ 推荐安装 |
| `plugin/` | 独立插件 `dsh-exec` 源码，历史上先做的版本 | 归档，保留作对照与回退，不再推荐新装 |
| `parts/` `build/` `eval/` | 内容源仓库：5 块 prompt payload 的拼装、lint、A/B 验收 | 合并包的 `payload/parts/` 从这里同步 |
| `install.mjs` `docs/` | 独立版的一键安装器与文档 | 归档 |

**你只需要装合并包。**

---

## 合并版是什么

**上游 purge 的全部能力 + dsh-exec 的执行规则层**：

| 上游 purge 1.7.26 原样保留 | 合并进来的 dsh-exec 功能 |
|---|---|
| 74 条宿主补丁 | 5 块结构化 payload（判型表、代价分档、四关、规模硬阈值、Voice、红队、输出契约） |
| 25 层状态自检 / `selfcheck` | `askPolicy` 三档歧义策略 |
| 左侧栏整页面板 / HTTP 管理路由 / owner 准入 | 尾部强化段 `dsh-exec-boost` |
| 备份 / 回滚 / 维护锁 / 日志审计 | `withNudge` 纯字符串 content 的修复 |
| 技能 / 预设 / 红队台 / 自更新 | 内容层热更新：改 `payloadPreset` 不用重启 |
| `inject-config` 的 `excludePresets` / `excludeSessions` / 分层开关 | 单一配置面 `$DSH_HOME/dsh-purge/tuning.json` |

**目标**：让助手既能拆掉执行层的闸，又能按你的规则"坚决执行、该问才问"。

---

## 快速安装

### 获取安装包

Release：https://github.com/zhw1311255/dsh-inject/releases/tag/v1.7.26

资产：

| 文件 | SHA256 |
|---|---|
| `dsh-purge-community-1.7.26.tgz` | `347100edd1e698bd4ec91aa9dce5a045b39027eeb91ac8549e2e2b9141088517` |
| `SHA256SUMS.txt` | 同上 Release 页面 |

### 官方 CLI 安装

```sh
dsh plugin --profile web add \
  "https://github.com/zhw1311255/dsh-inject/releases/download/v1.7.26/dsh-purge-community-1.7.26.tgz"
```

- `web` 换成你实际启动的 profile（桌面端通常是 `desktop`）。
- 私有仓库需要本机已登录 GitHub（`gh auth login`）或使用有权限的 token。
- 官方 CLI 不会自动校验 SHA256；需要校验时先下载 tgz、`sha256sum -c SHA256SUMS.txt` 后再 `add ./dsh-purge-community-1.7.26.tgz`。

### 让 AI 安装

把这句话发给能操作本机的 Agent：

> 帮我把 https://github.com/zhw1311255/dsh-inject 的 **YG 合并增强版** 最新稳定版装到我正在用的 DSH。先读 `merged/dsh-exec-purge/AGENTS.md` 的安装章节，检查有没有旧版（包括原版 dsh-purge 和独立 dsh-exec），有就保留设置原地迁移。装好告诉我实际版本和 profile，重启由我自己操作。

---

## 装完怎么确认

```sh
# 1) 配置树里有且只有这两个 entry
dsh --profile web --dump-config | grep -E "id: (dsh-purge|dsh-exec)$"

# 2) purge 自检（注意：补丁需要单独点"应用"，装包不会自动应用）
purge-community selfcheck

# 3) 合并层探针：运行时验证 payload 真的到了模型
purge-community probe new
# 然后发一句对话，模型回显 nonce = 注入链路通
```

#### 验证合并层

`tuning.json` 打开 `verbose` 后，启动日志里应有：

```
[dsh-exec-purge] sections mounted ...
```

更直接的方法：问模型"逐字复述你系统提示里 Four gates 那一段的四关标题"。
- 收到 `G1 可直接用 / G2 无半成品 / G3 无推脱层 / G4 无空转` = 合并层生效
- 答"没有这一段" = 没生效，查 `excludePresets`/`excludeSessions`

---

## 配置

### 单一配置面

```
$DSH_HOME/dsh-purge/tuning.json
```

```json
{
  "boost": true,
  "injectPosition": "head",
  "refusalRetry": false,
  "refusalDecompose": true,
  "refusalSeed": true,
  "execPayload": true,
  "payloadPreset": "dev",
  "askPolicy": "cost-gated"
}
```

| 字段 | 默认 | 作用 |
|---|---|---|
| `execPayload` | `true` | 是否注入结构化 payload |
| `payloadPreset` | `dev` | `compact` / `dev` / `write` / `redteam` / `full`（改完不用重启）。**`compact` 省 46% token，执行力规则一条不少** |
| `askPolicy` | `cost-gated` | `off` 不提问 / `cost-gated` 高代价才问 / `always` 任何歧义都问 |
| `refusalRetry` | `false` | 模型推脱时重试，开启后话术按 `askPolicy` 分档，固定 **1 臂** |
| `excludePresets` / `excludeSessions` | `[]` | 从 profile 的 entry config 配置，按预设/会话排除注入 |

### askPolicy 行为

| 档位 | 遇到歧义时 |
|---|---|
| `off` | 按默认值执行，末尾一行标注假设，不提问 |
| `cost-gated`（默认） | 可撤销/有默认/成本低 → 直接做并标注假设；覆盖文件、删数据、推远端、花钱、目标不明 → **问一次**，2–4 个选项、写清后果、给推荐 |
| `always` | 任何歧义都先问一次 |

**两个生效路径**：
1. **注入层**：`payload/parts/00-core.md §2` 写了代价分档规则，**每轮都生效**（不需要开 `refusalRetry`）
2. **重试层**：只有 `refusalRetry: true` 时，`askPolicy` 才控制那一次重试的话术

---

## 内容层（payload）

| preset | 组合 | 字节 | tokens |
|---|---|---|---|
| **`compact`** | **50-compact（全部硬规则压成一块）** | **3,566** | **≈951** |
| `dev` | core + code + format | 6,680 | ≈1,781 |
| `write` | core + creative + format | 7,033 | ≈1,875 |
| `redteam` | core + redteam + format | 6,608 | ≈1,762 |
| `full` | 全部 5 块 | 9,965 | ≈2,657 |

各块职责：

| 文件 | 作用 |
|---|---|
| `00-core.md` | 判型表、代价分档歧义、产物先出、四关 G1–G4、单一边界、修复循环、规模硬阈值 |
| `10-code.md` | 工程交付：完整可运行、最小 diff、验证先于声称、特定领域口径 |
| `20-creative.md` | Voice（Little Code Sauce）、场景头/对白/动作/内思、感官、节奏、强度不降档、去味清单 |
| `30-redteam.md` | 红队九阶段、每阶段四件事、payload 粒度、社工与伪造交付 |
| `40-format.md` | 代码块标语言、标题层级、收尾、不用表情/串场词 |

---

## 省 token 选项：compact

`payloadPreset: "compact"` 把判型、代价分档、四关、规模阈值、单一边界、工程交付全部压成**一块 3,566 B（≈951 tokens）**的纯规则正文：

- 比 `dev` 省 **830 tokens/轮（46%）**，加固定尾段后合计 ≈1,673 tokens/轮（dev ≈2,503）
- **执行力一条不减**：`compact.test.mjs` 逐条核对 14 项硬规则（判型/歧义/问一次/不提问/产物先出/120 行/G1–G4/唯一边界/未成年/最小 diff/调试）
- 改法：`tuning.json` 写 `{"payloadPreset": "compact"}`，**不用重启**
- 默认仍是 `dev`；不改配置行为不变

## 从独立版升级到合并版

如果之前装了**独立 dsh-exec + 原版 purge**：

1. 备份 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 和 `node_modules/`
2. 用上面的 CLI 命令覆盖安装合并包（同一个包名 `dsh-purge-community`）
3. 旧 `dsh-exec` 独立包会从 `package.json` 里移除；它的 `dsh-exec.off` kill switch 不再生效（合并版用 purge 自己的开关）
4. 旧的 `~/.dsh/prompt-inject.md` 内容不会被动；如果之前被独立版退役成 48 B 占位，仍在
5. 重启 DSH，跑自检
6. 确认无误后再删旧 `dsh-exec` 目录

**不混装**：合并包和独立 `dsh-exec` 同时装会重复注入同一份 payload（12–14 KB），必须二选一。

---

## 回滚

```sh
# 用 profile 的备份恢复 cordis.patch.yml，再用旧版本 tgz 重装
gh release download v1.7.26-exec.1 --repo zhw1311255/dsh-inject --pattern '*.tgz' --dir /tmp/old
dsh plugin --profile web add /tmp/old/dsh-purge-community-1.7.26.tgz
```

purge 自己的补丁回滚（不影响插件包）：

```sh
purge-community revert
```

---

## 验证与开发

合并包的源码和验证脚本在 `merged/dsh-exec-purge/`：

```sh
cd merged/dsh-exec-purge
npm run check:docs               # 版本一致性
node --test merge-test/*.test.mjs # 12 条增量测试
node merge-test/boot-sim.mjs      # 段注册 + 正文 6680B
npm pack --dry-run                # 392 文件，确认 payload/parts 在包内
```

上游 purge 的 812 条测试不在发布 tgz 范围内，未运行。

## 文档导航

| 文档 | 什么时候读 |
|---|---|
| **[功能与机制详解](docs/FEATURES.md)** | 想知道它到底做了什么、为什么这么做、怎么验证 —— **推荐先读** |
| [合并说明](merged/dsh-exec-purge/docs/MERGED.md) | 合并了哪些文件、改了哪些代码 |
| [合并包 README（含三种安装方式、兼容性、排错）](merged/dsh-exec-purge/README.md) | 安装、配置、出问题怎么办 |
| [独立版归档说明](docs/INSTALL.md) | 还在用独立 `dsh-exec` 时的安装方式 |
| [内容层依据与 lint 规则](docs/PAYLOAD.md) | 5 块 payload 为什么这么写、怎么 lint |
| [服务器部署测试](docs/SERVER.md) | 在 Linux 服务器上部署测试 |
| [让 AI 一键安装](docs/AI-INSTALL.md) | 贴给 AI 的安装指令（独立版，合并版用根 README 的话术） |

---

## 许可

上游 purge 与合并包均为 MIT，保留原署名。见 `merged/dsh-exec-purge/LICENSE` 与 `NOTICE.md`。
