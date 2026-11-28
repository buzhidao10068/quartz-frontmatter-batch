# quartz-frontmatter-batch

在 Windows 上批量修改 Quartz Markdown 文章顶部的 YAML 属性：`draft`、`unlisted`、`password` 和 `stealth`。默认先预览，只有明确确认后才写入；写入前会检查全部目标文件并备份原件，文章正文保持原样。

## 快速开始：单文件版

适用于 Windows 10/11，需有 Windows PowerShell 5.1 和 .NET Framework 4.7 或更高版本。**无需安装 Node.js、Quartz 或其他依赖，也不需要联网。**

1. 从 [GitHub Releases](https://github.com/buzhidao10068/quartz-frontmatter-batch/releases/latest) 下载 `frontmatter.bat`。也可以下载附有[中文使用说明](./使用说明.md)和许可证的 Windows ZIP。
2. 将 BAT 放在要处理的笔记目录中。工具只处理 BAT 所在目录及其子目录。
3. 双击 `frontmatter.bat`，按提示选择目录和属性。
4. 检查预览清单，再选择「仅预览，结束」或「备份并写入」。

交互菜单会依次询问目标目录、是否包含子目录、三个布尔属性和密码操作。目录提示会显示 BAT 所在文件夹的完整路径，直接按 Enter 就使用该目录，也可以输入要处理的子目录。如果把 BAT 放在 Quartz 项目根目录而只想处理站点文章，请输入 `content` 或其子目录。设置真实密码时，建议在交互菜单中输入；输入内容不会显示，并会要求再输入一次。

## 可修改的属性

| 属性 | 用途 |
| --- | --- |
| `draft` | 设置为 `true` 标记草稿。设为 `false` 不保证发布，例如启用了 `ExplicitPublish` 的站点仍要求 `publish: true`。 |
| `unlisted` | 设置为 `true` 可从站点发现入口隐藏；知道链接的人仍可能访问。 |
| `password` | 设置或清除文章密码。是否加密由站点配置的 Quartz 插件决定。 |
| `stealth` | 设置为 `true` 让加密文章在解锁前从发现入口隐藏，需要支持该属性的加密插件和有效密码。 |

一次可选择修改多个属性；未选择的属性保持原样。清除密码不会自动修改 `unlisted` 或 `stealth`。此工具只批量修改当前已有文章，新文章不会自动继承这些值。

## 命令行用法

双击 BAT 进入交互菜单。也可在 PowerShell 中指定属性；以下命令首先只预览：

```powershell
# 预览子目录中要进行的更改
.\frontmatter.bat "笔记" --draft false --unlisted true

# 确认预览后再写入。写入前会备份原件
.\frontmatter.bat "笔记" --draft false --unlisted true --write

# 只修改一个属性：标为草稿
.\frontmatter.bat "笔记" --draft true --write

# 从已设置的 QUARTZ_PASSWORD 环境变量读取密码并开启隐身
.\frontmatter.bat "笔记" --password-env QUARTZ_PASSWORD --stealth true --write

# 清除密码并关闭隐身
.\frontmatter.bat "笔记" --clear-password --stealth false --write

# 只扫描所选文件夹这一层，并删除 draft 属性
.\frontmatter.bat "笔记" --draft remove --no-recursive

# 查看完整选项
.\frontmatter.bat --help
```

相对目录从 BAT 所在目录解析，与终端的当前目录无关。`"."` 表示 BAT 所在目录，也接受该目录下的完整路径；含空格的路径请加引号。只传目录名会进入交互模式。支持的参数如下：

| 参数 | 说明 |
| --- | --- |
| `--draft true/false/keep/remove` | 开启、关闭、保留或删除草稿属性。 |
| `--unlisted true/false/keep/remove` | 开启、关闭、保留或删除不列出属性。 |
| `--stealth true/false/keep/remove` | 开启、关闭、保留或删除隐身属性。 |
| `--password TEXT` | 设置统一密码；纯数字也保存为字符串。 |
| `--password-env NAME` | 从已设置的环境变量读取密码，减少 shell 转义问题。 |
| `--clear-password` | 删除 `password` 属性。 |
| `--no-recursive` | 不扫描所选目录下的子目录。 |
| `--dry-run` | 只预览；这是命令行的默认行为。 |
| `--write` | 完成整批预检和备份后写入。 |
| `--interactive` | 显示交互菜单。 |
| `--help` / `-h` | 显示帮助。 |

设为 `false` 和删除属性是两种操作。密码含引号、`&`、`%` 等字符时，建议在交互菜单中输入，或用 `--password-env` 从环境变量读取。工具不会在预览中显示密码；直接使用 `--password` 可能让密码留在终端历史中。

## 扫描范围和文件处理

- 处理 `.md` 文件，扩展名不区分大小写，包括 `index.md`；不修改图片、PDF、Canvas 等其他文件。
- 只允许选择 BAT 所在目录或其子目录。默认递归扫描，跳过以点开头或标为隐藏的文件和目录、`node_modules/`、`public/`、BAT 根目录的 `scripts/`、工具说明、符号链接和联接目录。不写入有硬链接的文章。
- 工具不套用 Quartz 的发布忽略规则。`private`、`templates` 等普通目录也会被扫描；只想处理其中一部分时，请指定更窄的目录。
- 遇到无效 YAML、重复键、未闭合的 frontmatter 或非 UTF-8 文件，会在写入前停止整批处理。工具不会在错误消息中输出 YAML 原文或密码。没有 frontmatter 时可以新增；只选择删除属性时，不会给文章添加空 frontmatter。
- 保留文章正文、原文件的 UTF-8 BOM 和换行风格。YAML 会重新序列化，缩进、引号等格式可能变化。未选择的属性值保持原样；删除属性时，也可能一并删除该属性的行内注释。
- 设置 `password` 不会加密磁盘上的 Markdown 源文件、备份或附件。请勿公开含真实密码的文章或备份。

## 备份和恢复

选择写入后，工具先预检所有待修改文件，再把原件保存到 BAT 所在目录的 `.frontmatter-backups/`。每个批次包含 `manifest.json` 和 `files/`；原件按相对路径保存在 `files/` 中，清单记录原目录和文件名。备份只包含本次计划修改的文章。仓库已忽略该备份目录；若把 BAT 复制到自己的笔记仓库，请在那个仓库也排除 `.frontmatter-backups/`，并避免把它放进网站发布目录。

恢复时，查看批次的 `manifest.json`，将 `files/` 下对应文件按相同相对路径复制回 `sourceDirectory`。覆盖前先检查之后是否又编辑过这些文章。如果写入中途遇到错误，工具会报告完成数量和备份位置，不会自动回滚已经写入的文件。

## 从源码运行和测试

本仓库也保留 Node.js 维护版，需 Node.js 22 或更高版本。安装锁定依赖后，可以在仓库根目录运行：

```powershell
npm ci
npm run frontmatter
npm test
```

独立版的源码在 `scripts/standalone*.cs`，由 `scripts/build-standalone.ps1` 构建。发布源码包包含对应的 YamlDotNet 上游源码和依赖许可证；只下载、运行 BAT 的用户无需 Node.js。

## 许可证

本项目采用 **GNU GPL v3，仅限第 3 版（GPL-3.0-only）**，全文见 [`LICENSE`](./LICENSE)。独立版还包含 MIT 许可的 YamlDotNet，其声明见 [`scripts/YamlDotNet.LICENSE.txt`](./scripts/YamlDotNet.LICENSE.txt)。每个 Windows Release 同时提供 BAT、Windows ZIP 和对应源码 ZIP。
