# Quartz 属性批处理：项目交接

用中文沟通。以当前目录为独立项目，在这里维护 `frontmatter.bat`、`scripts/batch-frontmatter.mjs`、`scripts/batch-frontmatter.test.mjs` 和 `使用说明.md`。原 Quartz 仓库保留另一份工具，两份分别维护。这里的运行和测试不依赖原仓库；不要把启动器改回固定的跨盘路径，也不要将当前目录的修改自动同步过去。

- `frontmatter.bat` 根据自身位置启动 `scripts/batch-frontmatter.mjs`。脚本以本项目根目录解析相对路径，只处理根目录及其子目录。
- Node.js 22+。`package.json` 和 `package-lock.json` 锁定 `yaml` 与 `@clack/prompts` 等依赖，随目录放置的 `node_modules/` 供直接运行。必要时在这里 `npm ci`。
- 批量修改 `draft`、`unlisted`、`password`、`stealth`。不带参数或只传目录时交互；传入属性值时默认预览，加 `--write` 才写入。
- 正式写入前完成预检和原件备份。备份始终在本项目的 `.frontmatter-backups/`；不要提交或发布备份和含密码的原文。处理范围和恢复流程见 `使用说明.md`。
- 用 `npm test` 验证逻辑。写入验证只使用新建的临时文章；不要把工具维护当作用户授权去改真实文章。
