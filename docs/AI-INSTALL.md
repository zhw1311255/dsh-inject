# 让 AI 一键安装

把下面整份内容贴给任意能执行命令的 AI（DSH 自己、Claude Code、Cursor、Codex 等）。它包含完整的边界、步骤、验收标准和回滚方式，AI 照做即可，不需要额外解释。

---

## 复制以下全部内容给 AI

````text
你的任务：在 Windows 上安装 dsh-exec 插件（DSH 的执行层插件）。严格按顺序执行，每步核对输出。

## 仓库位置
D:\桌面文件\反代\dsh-inject

## 硬性禁止（违反任一条即视为失败）
1. 不许修改 C:\Users\<用户>\.dsh\.env，一个字都不许。里面只应有 API key。
2. 不许在 .env 里写 DSH_PERMISSION_MODE —— 那是 bootstrap-only 变量，写进去 DSH 直接起不来。
3. 不许改 D:\dsh\resources\app\app.asar，不许打宿主补丁，不许动 D:\dsh 下任何文件。
4. 不许点 dsh-purge 面板里的「更新」按钮（解包布局会报 Invalid package 且回滚同样失败）。
5. 不许用 Add-Content -Encoding utf8 手写 YAML（PowerShell 5.1 会塞 BOM 把 YAML 弄坏）。
6. 不许跳过 --dry-run 直接装。

## 步骤

### 1. 环境检查
执行：
  node -v
  Test-Path "D:\桌面文件\反代\dsh-inject\install.mjs"
  Test-Path "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml"

判定：node 主版本 ≥ 18；两个 Test-Path 都为 True。
任一为 False 就停下报告，不要继续。

### 2. 预演
执行：
  cd "D:\桌面文件\反代\dsh-inject"
  node install.mjs --dry-run

判定：退出码 0，输出里出现「前置检查通过」，并且打印出要追加的受管块（含 `- insert:` 与 `id: dsh-exec`）。
退出码非 0 就停下，把完整输出贴给用户。

### 3. 正式安装
执行：
  node install.mjs

判定：输出里必须同时出现这两行
  ✓ 段已挂上：2 个，注入正文 6680 B
  安装完成
若出现「✗ 安装中止」或「自检未通过」，立即执行第 6 步回滚，然后把错误原文贴给用户。

### 4. 核对落盘结果
执行：
  Select-String -Path "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" -Pattern "dsh-exec managed block"
  Get-Content "$env:USERPROFILE\.dsh\prompt-inject.md" -Raw
  (Get-ChildItem "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-exec" -Recurse -File).Count

判定：
- patch 文件里有 "dsh-exec managed block"
- prompt-inject.md 内容为 <!-- prompt content is injected by dsh-exec -->
- 插件文件数 = 34

### 5. 报告给用户
把这三件事说清楚：
- 装了什么（插件目录 + patch 受管块 + 退役的旧 payload 体积）
- 备份文件的确切路径（cordis.patch.yml.bak-exec-* 和 prompt-inject.md.bak-exec-*）
- 下一步：重启 DSH，并在启动日志里找这一行
  [dsh-exec] sections mounted ver=0.1.1 preset=dev pos=head boost=true bytes=6680 sha=...
  找不到这一行也正常，DSH 照样能起，注入不生效而已，用第 6 步回滚。

### 6. 回滚（仅在失败或用户要求时执行）
执行：
  node install.mjs --uninstall
判定：输出「卸载完成」，并且 cordis.patch.yml 与 .bak-exec-* 备份哈希一致。

## 不许自作主张的事
- 不许「顺手」升级 dsh-purge。
- 不许「顺手」修改 .dsh 下的其它配置。
- 不许为了让自检通过而改插件的 config 默认值。
- 不许在没读输出前就断言成功；每条判定必须引用实际输出。

## 关键事实（供你判断，不要凭印象反驳）
- 宿主对 cordis.patch.yml 的语义：普通 `- id:` 条目按 id 匹配已有条目，匹配不到只 warn 并跳过；
  只有 `- insert:`（不带 id）才会新增条目。所以 entry 必须写成 insert 形式。
- 插件 `export const inject = []` 是故意的：声明服务但服务缺失会让 loader pending，宿主退出码 1。
- 插件不写任何宿主文件，最坏情况是注入不生效，不会导致 DSH 起不来。
````

---

## AI 装完之后你可以自己复核

```powershell
# 当前生效配置
node D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs status

# 与 purge 的归属判定（谁负责重试、旧 payload 是否已退役）
node D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs purge

# 一键停机（不卸载、不重启）
node D:\桌面文件\反代\dsh-inject\plugin\bin\cli.mjs off
```

## 为什么给 AI 定这么死的规则

因为踩过：

| 踩过的坑 | 后果 | 现在的规则 |
|---|---|---|
| 把 `DSH_PERMISSION_MODE` 写进 `.env` | **DSH 直接起不来** | 禁止改 `.env`，权限走 profile 的 patch |
| 用 `Add-Content -Encoding utf8` 写 YAML | 文件中间塞 BOM，YAML 解析失败 | 只能用 `cli.mjs install`（Node 写无 BOM） |
| 用 `- id:` 写 entry | 宿主 warn 后跳过，**装了等于没装** | 必须 `- insert:`，且有测试锁死 |
| 没退役 `prompt-inject.md` | 双份注入 ≈ 21,200 tokens，旧指令和新内容打架 | 第 4 步强制退役并备份 |
| 点 purge 面板的更新按钮 | 解包布局报 `Invalid package ...app.asar`，回滚也失败 | 禁止；升级只用 `plugin add <tgz>` |
