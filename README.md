# quartz-frontmatter-batch

批量编辑 Quartz Markdown 文章顶部的 YAML 属性，支持 `draft`、`unlisted`、`password` 和 `stealth`。可以先预览受影响的文件，确认后再备份并写入，文章正文保持原样。

## 快速开始

需要 Windows 和 Node.js 22 或更高版本，无需安装 Quartz。

1. 从 [GitHub Releases](https://github.com/buzhidao10068/quartz-frontmatter-batch/releases) 下载文件名以 `-windows.zip` 结尾的运行包并完整解压。该 ZIP 已包含依赖。如果下载的是源码或通过 Git 克隆，请先在项目根目录运行 `npm ci`。
2. 把要处理的 `.md` 文件或笔记文件夹放到项目目录内，例如 `笔记/`。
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

更多参数、处理范围和恢复步骤见[使用说明](./使用说明.md)。维护时可运行 `npm test` 验证脚本行为。
