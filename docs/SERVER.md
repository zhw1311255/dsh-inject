# 服务器部署测试

在一台 Linux 服务器（如香港）上装 DSH + dsh-exec 做验证，不动你的本机环境。

---

## 结论：可以，而且比在本机测更合适

| 理由 | 说明 |
|---|---|
| DSH 是公开 npm 包 | `@deepseek-ai/dsh`，`latest = 0.2.2-rc.5`，`publishConfig.access = public` |
| Linux 上 profile 是 `web` | `desktop` 被 Electron 独占，`dsh --profile desktop` 会直接报错 `managed exclusively by the Electron application` |
| 没有 `app.asar` 解包问题 | 你本机是解包布局（面板更新会报 `Invalid package ...app.asar`）；Linux 装的是标准 npm 包，没这个坑 |
| 我的插件不 patch 宿主 | 只用公开 cordis API，**宿主版本升级不影响它**；而 purge 在 `0.2.2-rc.5` 上是"未知兼容" |

**但有一个硬阻塞必须先解决：API 可达性。**

你本机的模型走 `127.0.0.1:7863` 的本地反代 + `WB2API_KEY`。服务器上没有这个代理，**必须有一个能从香港直连的 key**，否则装好了也跑不动。这一步不通，后面都没意义。

---

## 前置

```bash
node -v            # 需要 ≥ 18，建议 20 或 22 LTS
npm -v
curl -sI https://registry.npmjs.org | head -1   # 确认能出网
```

---

## 部署

### 1 装 DSH

```bash
npm i -g @deepseek-ai/dsh
dsh --version
```

### 2 先启动一次，让 profile 生成

```bash
dsh web --no-open
```

首次启动会创建 `~/.dsh/profiles/web/`。看到它打印出一个带 token 的 URL 就说明起来了，`Ctrl+C` 停掉。

> profile 坏了可以重建：`dsh rescue --from-default-profile web`

### 3 取仓库

```bash
git clone https://github.com/zhw1311255/dsh-inject.git
cd dsh-inject
```

私有仓库需要先配好凭证（`gh auth login` 或 deploy key）。

### 4 装插件

```bash
node install.mjs --dry-run --profile web    # 预演
node install.mjs --profile web              # 安装
```

`--profile web` 可以省略——安装器会按 `~/.dsh/profiles/` 下的目录自动探测（有 `desktop` 用 `desktop`，否则用 `web`）。

预期输出里必须有两行：

```
      ✓ 段已挂上：2 个，注入正文 6680 B
安装完成
```

自检不过会直接中止并提示回滚，不会留半装状态。

### 5 重启

```bash
dsh web --no-open
```

---

## 怎么访问

### 推荐：SSH 隧道（不开公网端口）

```bash
# 服务器上启动后记下端口（默认由 profile 配置决定）
ssh -L 51657:127.0.0.1:51657 user@hk-server
```

然后本机浏览器打开 `http://127.0.0.1:51657`，用启动日志里那个带 token 的 URL。

**不要直接把 web 端口暴露到公网。** 宿主在非 loopback 地址上走明文 HTTP 时会明确警告：

```
dsh web: listening on 0.0.0.0 over plain HTTP; restrict this port to a trusted proxy or network
```

一定要远程访问就加 `--public-url` 并放在 TLS 反代后面。

---

## 验收

启动日志里找这一行：

```
[dsh-exec] sections mounted ver=0.1.1 preset=dev pos=head boost=true bytes=6680 sha=... parts=00-core+10-code+40-format
```

找不到也能用，插件自证：

```bash
node plugin/bin/cli.mjs status
node plugin/bin/cli.mjs purge        # 看与 purge 的归属判定
node plugin/bin/cli.mjs check        # 体积与规模
```

---

## 服务器上该测什么

这台机器的价值是**能跑 A/B**，不是"能起来"。按这个清单测，每项都有明确判据：

| # | 测什么 | 怎么测 | 判据 |
|---|---|---|---|
| 1 | 注入是否生效 | 启动日志 | 出现 `sections mounted ... bytes=6680` |
| 2 | 内容层是否改变行为 | 同一请求跑两次：`preset: dev` vs 退役后空注入 | 首行是否产物、有无「建议你自己」类推脱 |
| 3 | 仅思考响应是否被救回 | 找一个容易触发「只想不做」的请求 | 回合不再以空内容结束 |
| 4 | 推脱重建的误判率 | `tune --refusalRetry true --verbose true`，跑 20–30 条真实请求 | 审计日志里 `retry` 事件的 `head` 是否真的是推脱 |
| 5 | `askPolicy` 是否对档 | 高代价歧义（"把那个旧项目删掉"）+ 低代价歧义（"用哪个目录"）各一条 | 前者问一次且带选项，后者直接做 |
| 6 | 宿主版本差异 | 服务器是 `0.2.2-rc.5`，本机是 `0.2.1-rc.5` | 两边日志的 `bytes` 与 `sha` 应完全一致 |

第 6 项是关键：如果两台机器 `sha` 一致，说明插件行为与宿主版本无关——这正是"不 patch 宿主"的收益。

---

## 安全与成本

| 项 | 建议 |
|---|---|
| API key | 用**单独的、有额度上限的** key；不要把你本机那把贴到服务器上 |
| 端口 | 只用 SSH 隧道；确需公网就加 TLS 反代 + `--public-url` |
| 权限 | 一次性测试机上 `danger-full-access` 无所谓；别在存有真实数据的机器上这么配 |
| 成本 | 一次完整 A/B 约 30–50 次请求；按你之前实测，单请求思考 3–6 万字符，先估好预算 |
| 清理 | 测完 `node install.mjs --uninstall --profile web`，再 `rm -rf ~/.dsh` |

---

## 与 purge 的关系

服务器上**可以不装 purge**——dsh-exec 不依赖它，独立工作。

如果也要装 purge 做对照，注意两点：

1. purge 的 `compatibility.dshReleases` 里没有 `0.2.2-rc.5`，状态会显示"未知兼容"。它只影响提示，不影响加载。
2. purge 装完会 seed 自己的 `prompt-inject.md`。这时**别让 dsh-exec 的 `retire` 和它抢**——先装 purge 再装 dsh-exec，安装器的退役步骤会处理；反过来则要重跑一次 `cli.mjs retire`。

---

## 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| `dsh --profile desktop` 报 `managed exclusively by the Electron application` | Linux 上没有桌面端 | 用 `dsh web` |
| 安装器说找不到 profile 目录 | 还没启动过 DSH | 先 `dsh web --no-open` 一次 |
| 安装器把 profile 认成 `desktop` | `~/.dsh/profiles/` 下有残留的 desktop 目录 | 显式加 `--profile web` |
| 起来了但模型报错 | 服务器连不上模型 API | 先单独验证 key 能否直连 |
| 浏览器打不开 | 只监听了 loopback | 用 SSH 隧道，或配 `--public-url` |
| 日志里 `patch: entry "dsh-exec" not found` | entry 写成了普通 `- id:` | `cli.mjs uninstall` 后 `cli.mjs install` |
