# quartz-frontmatter-batch

批量编辑 Quartz Markdown 文章顶部的 YAML 属性，支持 `draft`、`unlisted`、`password` 和 `stealth`。可以先预览受影响的文件，确认后再备份并写入，文章正文保持原样。

本项目根据 [GNU GPL v3](./LICENSE) 授权（仅第 3 版，`GPL-3.0-only`）。独立版打包了 MIT 许可的 YamlDotNet，其许可证见 [`scripts/YamlDotNet.LICENSE.txt`](./scripts/YamlDotNet.LICENSE.txt)。

## 快速开始

适用于带有 Windows PowerShell 5.1 和 .NET Framework 4.7 或更高版本的 Windows，建议使用 Windows 10/11。只需一个 BAT 文件，无需安装 Node.js 或 Quartz。

1. 从 [GitHub Releases](https://github.com/buzhidao10068/quartz-frontmatter-batch/releases/latest) 下载 `frontmatter.bat`。也可以下载 ZIP 版，里面附有使用说明。
2. 把 BAT 放在笔记目录中。工具只处理 BAT 所在目录及其子目录。
3. 双击 `frontmatter.bat`，选择目录及要修改的属性，核对预览后选择「仅预览，结束」或「备份并写入」。

## 命令行示例

```powershell
# 预览：关闭草稿标记，将文章从站点发现入口隐藏
.\frontmatter.bat "笔记" --draft false --unlisted true

# 确认预览后，备份并写入相同的修改
.\frontmatter.bat "笔记" --draft false --unlisted true --write

# 查看全部选项
.\frontmatter.bat --help
```

相对路径以项目根目录为起点，默认包含所有子目录。设置真实密码时，建议在交互模式中输入，避免密码进入终端历史。

## 备份和恢复

工具先检查待处理文件，并在写入前将原件保存到项目根目录的 `.frontmatter-backups/`。需要恢复时，可按批次中的 `manifest.json` 找到原目录，再将 `files/` 中的文件按相对路径复制回去。

设置 `password` 不会加密本地 Markdown 源文件或备份。请勿提交或分享含密码的源文件和备份。

更多参数、处理范围和恢复步骤见[使用说明](./使用说明.md)。独立版源码位于 `scripts/standalone*.cs`，可用 Windows PowerShell 运行 `scripts/build-standalone.ps1` 重新生成 BAT；原 Node.js 版及其 `npm test` 测试仍保留在源码仓库。

每个采用 GPL 的 Windows 版本在同一 [Release](https://github.com/buzhidao10068/quartz-frontmatter-batch/releases) 中提供 `-source.zip` 对应源码包，内含构建脚本和内嵌版本的 YamlDotNet 源码。GPL 全文也随 BAT 和 Windows ZIP 分发。
