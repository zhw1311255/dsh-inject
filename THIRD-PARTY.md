# 第三方组件与许可

本仓库是 MIT 许可（见 [LICENSE](LICENSE)）。仓库里包含或依赖以下第三方内容：

| 组件 | 许可 | 位置 | 说明 |
|---|---|---|---|
| dsh-purge Community（kingcharleslzy-ai/dsh-purge） | MIT | `merged/dsh-exec-purge/`（随附其 LICENSE 与 NOTICE.md） | 历史合并版：在其外壳内合入 dsh-exec。**已弃用**，仅作源码对照保留 |
| dsh-purge Community | MIT | 安装时由上游 Release 下载，**本仓库不二次分发** | `dsh-config-jp` 的 install.sh 会校验其 SHA-256 |

## 为什么合并版只做源码保留

合并版与官方包**同名同版本**，会被官方安装/自更新覆盖，且与官方注入文件双份叠加。
因此改为「官方 purge + 独立 dsh-exec」两个包部署，部署方式见
[zhw1311255/dsh-config-jp](https://github.com/zhw1311255/dsh-config-jp)。

## 上游声明

合并目录内的上游 LICENSE / NOTICE.md 原样保留，未做修改。
如上游许可条款变化，以那份文件为准。
