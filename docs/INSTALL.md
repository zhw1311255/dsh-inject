# 安装教程

dsh-exec 是 DSH（DeepSeek Harness）的执行层插件。装它只改三个地方，全部可逆：

| 改动 | 位置 | 可逆方式 |
|---|---|---|
| 放插件代码 | `<DSH_HOME>/profiles/<profile>/node_modules/dsh-exec/` | 删目录，或 `--uninstall` |
| 加一条 entry | `<DSH_HOME>/profiles/<profile>/cordis.patch.yml` | 删受管块，或 `--uninstall` |
| 退役旧 payload | `<DSH_HOME>/prompt-inject.md` | 自动备份，一条命令还原 |

**它不会**：启动 DSH、改 `.env`、打宿主补丁、改 `app.asar`、写任何宿主配置文件。

---

## 前置条件

- Node ≥ 18（`node -v` 确认）
- DSH 至少成功启动过一次（否则 profile 目录不存在）
- 默认 profile 是 `desktop`；web 端用 `--profile web`

确认环境：

```powershell
node -v
Test-Path "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml"
```

> **Linux 服务器**（如香港机器）请先看 [`SERVER.md`](SERVER.md)：那边 profile 是 `web` 不是 `desktop`，
> 且 `dsh --profile desktop` 会被 CLI 直接拒绝（`managed exclusively by the Electron application`）。
> 安装器会自动探测 profile，也可以显式 `--profile web`。

---

## 方式一：一键安装（推荐）

```powershell
cd D:\桌面文件\反代\dsh-inject

node install.mjs --dry-run     # 先预演，不写任何文件
node install.mjs               # 正式安装
```

装完**重启 DSH**。

### 它做的五步

```
[1/5] 备份 cordis.patch.yml        → cordis.patch.yml.bak-exec-<时间戳>
[2/5] 复制 plugin/ → node_modules/dsh-exec/
[3/5] 追加受管块（insert 形式，UTF-8 无 BOM）
[4/5] 退役 prompt-inject.md        → 备份后写 37 B 占位
[5/5] 自检：真 import + apply 到假宿主，确认段挂上、字节数对
```

第 5 步是关键的：它会在装完立刻证明「模块能加载、`name/inject/apply` 形状正确、段能挂上、注入正文 6680 B」。自检不过会**直接中止并提示回滚**，不会留一个半装状态。

### 参数

| 参数 | 作用 |
|---|---|
| `--dry-run` | 预演，只打印会做什么 |
| `--uninstall` | 卸载并还原 |
| `--no-retire` | 不动 `prompt-inject.md`（会让 purge 继续注入旧 payload，形成双份注入，一般不要用） |
| `--home <PATH>` | 指定 DSH_HOME，默认 `$env:DSH_HOME` 或 `~/.dsh` |
| `--profile <NAME>` | 默认 `desktop` |
| `--force` | 保留参数位，当前未使用 |

### 预期输出

```
dsh-exec 一键安装
  DSH_HOME  C:\Users\<you>\.dsh
  profile   desktop
      ✓ 前置检查通过
[1/5] 备份 profile patch 文件
      ✓ 已备份 → ...cordis.patch.yml.bak-exec-20261205-003914
[2/5] 安装插件到 profile 的 node_modules
      ✓ 已复制（14 个顶层条目）
[3/5] 把 entry 写进 cordis.patch.yml
      ✓ 已追加（757 B，insert 形式）
[4/5] 退役旧的 prompt-inject.md
      ✓ 原 72914 B 已备份 → ...prompt-inject.md.bak-exec-20261205-003914
      ✓ 已写入占位（防止 purge 补写内置提示词）
[5/5] 装后自检
      ✓ 模块可加载，name/inject/apply 形状正确
      ✓ 段已挂上：2 个，注入正文 6680 B

安装完成
```

---

## 方式二：让 AI 装

把 [`AI-INSTALL.md`](AI-INSTALL.md) 整份内容贴给任意能执行命令的 AI（DSH 自己、Claude Code、Cursor 等），它会按顺序执行、预演、自检、报告结果。

要点：AI 必须**先 `--dry-run`**、必须**先确认 profile 路径存在**、失败必须**用 `--uninstall` 回滚**，不许手改 `.env` 或宿主文件。

---

## 方式三：手工五步

不想跑脚本就手动做，等价：

```powershell
# 1 备份
Copy-Item "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" `
          "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml.bak-exec" -Force

# 2 放插件
$dst = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-exec"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item "D:\桌面文件\反代\dsh-inject\plugin\*" $dst -Recurse -Force

# 3 写 entry（幂等，自动 insert 形式）
node "D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs" install

# 4 退役旧 payload
node "D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs" retire

# 5 重启 DSH
```

> **别用 `Add-Content -Encoding utf8` 手写 YAML。** PowerShell 5.1 会在文件中间塞 BOM，YAML 直接坏掉。`cli.mjs install` 用 Node 写 UTF-8 无 BOM，且按标记幂等。

---

## 方式四：作为依赖安装（长期稳定）

手工拷 `node_modules` 在下次 `pnpm install` 或 `dsh plugin add` 后可能被清掉。要像 purge 一样长期稳定：

```powershell
cd D:\桌面文件\反代\dsh-inject\plugin
npm pack                        # 产出 dsh-exec-0.1.0.tgz
```

编辑 `<DSH_HOME>/profiles/desktop/package.json`：

```json
{
  "dependencies": {
    "dsh-purge-community": "file:...",
    "dsh-exec": "file:C:/path/to/dsh-exec-0.1.0.tgz"
  }
}
```

然后在 profile 目录执行 `pnpm install`，再跑 `cli.mjs install` 写 entry。

---

## 验收

重启后看 DSH 启动日志，出现这一行且 DSH 正常打开，就算装好：

```
[dsh-exec] sections mounted ver=0.1.1 preset=dev pos=head boost=true bytes=6680 sha=ac345d294da1 parts=00-core+10-code+40-format
```

没有日志也能自证：

```powershell
node D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs status
node D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs purge    # 看与 purge 的归属判定
```

---

## 排错

按现象查，不按猜。

| 现象 | 原因 | 处理 |
|---|---|---|
| 启动日志有 `patch: entry "dsh-exec" not found` | 用了普通 `- id:` 而不是 `- insert:` | `cli.mjs uninstall` 后 `cli.mjs install` 重写 |
| 无日志但 DSH 能起 | entry 没被识别，或 `name` 解析不到 | 确认 `node_modules/dsh-exec/package.json` 存在；`cli.mjs status` 看 `sourceDirResolved` |
| 有 `section mount failed` | section 名或 order 被宿主拒 | 报告里贴出错误，改 `lib/sections.js` 的段名 |
| 注入生效但内容为空 | `excludePresets` / `excludeSessions` 命中，或 `layers.main:false` | `cli.mjs status` 看这三项 |
| 旧 payload 还在注入（token 偏高） | 没执行 retire | `cli.mjs retire`；或 `install.mjs` 不带 `--no-retire` 重跑 |
| 仅思考的回合变成报错 | 宿主不认 `EMPTY_RESPONSE` | `cli.mjs tune --emptyResponseGuard false` |
| 一次推脱触发两轮重试 | purge 的 `refusalRetry` 也开着 | `cli.mjs purge` 看归属；关 purge 那个，或 `tune --retryOwner purge` 让位 |
| DSH 起不来 | 极少见（本插件不写宿主文件） | `node install.mjs --uninstall`，重启；仍不行则用第 1 步的备份覆盖 patch |

---

## 卸载与回滚

```powershell
# 一键卸载：移除受管块、移走插件目录、还原 prompt-inject.md
node install.mjs --uninstall
```

实测卸载后 `cordis.patch.yml` 与原始文件**哈希一致**，`prompt-inject.md` 还原为原体积。

手动回滚：

```powershell
Copy-Item "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml.bak-exec-<时间戳>" `
          "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" -Force
Copy-Item "$env:USERPROFILE\.dsh\prompt-inject.md.bak-exec-<时间戳>" `
          "$env:USERPROFILE\.dsh\prompt-inject.md" -Force
```

**最快的一键停机**（不卸载、不重启）：

```powershell
node plugin\bin\cli.mjs off     # 创建 ~/.dsh/dsh-exec.off，整插件立即失效
node plugin\bin\cli.mjs on      # 恢复
```

---

## 常见问题

**Q：会不会和 dsh-purge 打架？**
不会。段名不重叠（`dsh-exec*` vs `dsh-purge*`/`dshpg-*`），不写 purge 的 `prompt-inject.md`，重试归属由 `retryOwner: auto` 自动让位。`cli.mjs purge` 可查当前判定。

**Q：装了以后 purge 还要不要？**
要。purge 管「能不能动」（宿主补丁、备份回滚、面板、技能、预设、自更新），dsh-exec 管「动不动手、怎么开口」。卸掉 purge 会失去那 9 项能力。

**Q：会不会影响 DSH 启动？**
设计上不会：`inject = []` 不声明服务（不会 pending）、`apply` 三段各自 try/catch 永不抛、不写任何宿主文件。最坏结果是「注入不生效，DSH 照常起」。

**Q：改注入内容要重装吗？**
不用。改仓库的 `parts/*.md` 后跑 `cli.mjs sync`（把内容复制进插件自带副本），或在配置里把 `sourceDir` 指向仓库直接读。改 `tuning.json` 更是连重启都不用。

**Q：怎么换成写作模式？**
`cli.mjs tune --preset write`，或把 entry 里的 `preset` 改成 `write` / `redteam` / `full`。

**Q：注入多少 token？**
`dev` 6,680 B ≈ 1,781 tokens；`write` 7,033 B；`redteam` 6,608 B；`full` 9,965 B ≈ 2,657 tokens。退役前 purge 注入的是 72,914 B ≈ 19,443 tokens。
