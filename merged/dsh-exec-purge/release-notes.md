# 1.7.26

## 合并构建：1.7.26-exec-merge

基于上游 `dsh-purge-community 1.7.26`，合并 `dsh-exec 0.1.2` 的内容层与话术层。版本号沿用 `1.7.26` 以保持 `check:docs` 与上游一致；本构建在 `docs/MERGED.md` 单独标记。

### 新增

- `payload/parts/` 5 块结构化 payload（判型表、代价分档、四关、规模硬阈值、Voice、红队、输出契约）
- `dsh-exec` / `dsh-exec-boost` 两个注入段，order 与 purge 自身段错开
- `askPolicy` 三档（`off` / `cost-gated` / `always`）控制歧义策略与重试话术
- `tuning.json` 新增 `execPayload` / `payloadPreset` / `askPolicy`

### 修复

- `withNudge` 在 `system.content` 为纯字符串时不追加话术的上游问题
- `exec-payload.js` 在 Windows 下使用 `fileURLToPath` 解析路径，避免 URL 编码路径导致找不到 parts

### 不变

74 条宿主补丁、面板、HTTP 路由、owner 准入、备份回滚、技能、预设、红队台、自更新、审计，全部沿用上游 1.7.26 实现。

### 验证

- `node --test merge-test/*.test.mjs`：7/7
- `node merge-test/boot-sim.mjs`：5 个段注册，dsh-exec 正文 6680 B，首行 `# Operating Core`
- `npm pack --dry-run`：391 文件，`payload/parts/` 全部在包内
- 上游 812 条测试不在 tgz 发布范围内，未运行
