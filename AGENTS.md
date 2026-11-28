# Quartz 属性批处理：项目交接

用中文沟通。以当前目录为独立项目，在这里维护 `frontmatter.bat`、`scripts/batch-frontmatter.mjs`、`scripts/batch-frontmatter.test.mjs` 和 `使用说明.md`。原 Quartz 仓库保留另一份工具，两份分别维护。这里的运行和测试不依赖原仓库；不要把启动器改回固定的跨盘路径，也不要将当前目录的修改自动同步过去。

- `frontmatter.bat` 是独立发布文件。改动 `scripts/standalone*.cs` 或 `scripts/standalone-launcher.bat.in` 后，运行 `scripts/build-standalone.ps1` 重新生成，不要手工编辑其内嵌程序。运行只需 Windows PowerShell 5.1 和 .NET Framework 4.7+，相对路径以 BAT 所在目录为准。
- 原 `scripts/batch-frontmatter.mjs` 使用 Node.js 22+，依赖由 `package.json` 和 `package-lock.json` 锁定。必要时运行 `npm ci`；发布独立版不包含 `node_modules/`。
- 项目采用 `GPL-3.0-only`，保留 YamlDotNet 的 MIT 许可证。发布独立版时，在同一个 Release 提供 Windows 包、单文件 BAT 和对应源码包（含构建脚本和同版本 YamlDotNet 源码）。
- 批量修改 `draft`、`unlisted`、`password`、`stealth`。不带参数或只传目录时交互；传入属性值时默认预览，加 `--write` 才写入。
- 正式写入前完成预检和原件备份。备份始终在本项目的 `.frontmatter-backups/`；不要提交或发布备份和含密码的原文。处理范围和恢复流程见 `使用说明.md`。
- 用 `npm test` 回归验证 Node.js 版；将生成的独立 BAT 复制到只包含临时文章的测试目录验证预览、预检与写入。不要把工具维护当作用户授权去改真实文章。
