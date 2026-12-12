# dsh-ps1-guard · 脚本编码守卫

[English](README.md) | **中文**

DeepSeek Harness 插件：执行 `.ps1` 之前，检查它有没有 BOM，没有且含非 ASCII 字符就补上 —— 让 Windows PowerShell 5.1 不再把中文路径解成乱码。

## 解决什么问题

`write` 工具写出来的 `.ps1` 是**无 BOM 的 UTF-8**，而 Windows PowerShell 5.1 用 `-File` 执行时按系统 ANSI（中文系统上是 GBK）解码。脚本里写 `D:\data\临时\out`，实际会落到 `D:\data\涓存椂\out` —— **不报错**，文件静默写到错的地方，看起来就是「文件不见了」。

不是理论风险，我们踩过两次：一次是一批下载分片，一次是应用安装包 —— 解包结果全进了乱码目录，而工具还报成功。

## 怎么挡

挂在 `tools/pre-execute` 上。命令执行前：

1. 从命令文本里认出所有 `.ps1` 路径（引号里的、裸写的、相对的、绝对的都认）；
2. 逐个检查文件：

| 文件状态 | 动作 |
|---|---|
| 无 BOM + 含非 ASCII 字节 | **补 `EF BB BF`** |
| 纯 ASCII | 不动（GBK 解出来和 UTF-8 一样） |
| 已有 BOM | 不动 |
| 超过 `maxBytes` | 不动 |

只加 3 个字节，什么都不删。PowerShell / git / 编辑器都认。

真的改了文件时，会往会话里发一条通知，说明改了哪个文件。

一个刻意的取舍：**只补在「执行」这个出口**，不改 `write` 工具 —— 那是 DSH 本体，每次升级都会覆盖。

## 装

```bash
dsh plugin install <本仓库>
```

或者用插件管理器（`install_bundle`）装 bundle。

纯 Host 插件，装完/升级后要重启 DSH。

## 配置

写在 `cordis.patch.yml` 或插件设置里：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `notify` | `true` | 补了 BOM 时往会话里说一声 |
| `maxBytes` | `1048576` | 大于这个字节数的脚本不处理 |

## 自测

```
node test.mjs
```

8 个场景：无 BOM 中文补 BOM / 纯 ASCII 不动 / 已有 BOM 不重复加 / 超大跳过 / 相对路径 + `powershell -File` / 命令里没有 `.ps1` / 文件不存在 / 一条命令两个脚本。

## 边界

- **只管 `.ps1`。** `.bat` / `.cmd` 按设计就是 ANSI（GBK），加 BOM 反而会让 cmd 把 BOM 当命令执行，得另想办法。
- **命令文本里出现 `.ps1` 路径就会检查**，不只是执行 —— `Get-Content x.ps1` 也会触发。BOM 无害，但那个文件在 git 里会多一次 diff。
- 只管走 DSH 工具层执行的脚本。计划任务、快捷方式、你自己开的终端里跑的脚本，它够不着。

## 许可

MIT

## 作者其他项目

- [dsh-soda-todo-nag](https://github.com/Ambulr/dsh-soda-todo-nag) — 长任务的 todo 纪律守卫
- [dsh-soda-auto-wake](https://github.com/Ambulr/dsh-soda-auto-wake) — 按会话的空闲自动唤醒
- [dsh-soda-download-radar](https://github.com/Ambulr/dsh-soda-download-radar) — 下载进度与速度雷达
- [dsh-soda-market-radar](https://github.com/Ambulr/dsh-soda-market-radar) — GitHub 与插件市场变化监视
- [dsh-soda-price-radar](https://github.com/Ambulr/dsh-soda-price-radar) — 多平台购物比价 skill
- [dsh-soda-restore](https://github.com/Ambulr/dsh-soda-restore) — 记忆体检、会话归档、作品图谱
- [dsh-soda-authoring](https://github.com/Ambulr/dsh-soda-authoring) — 插件与 skill 制作手册
- [dsh-soda-github-upload](https://github.com/Ambulr/dsh-soda-github-upload) — 安全的 GitHub 发布流程
