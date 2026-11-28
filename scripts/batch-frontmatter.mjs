#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { isMap, isScalar, parseDocument, Scalar, visit } from "yaml"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const fields = ["draft", "unlisted", "password", "stealth"]
const ignoredDirectories = new Set(["node_modules", "public"])
const toolFiles = new Set([
  "agents.md",
  "readme.md",
  "使用说明.md",
  "frontmatter使用说明.md",
  "content/frontmatter使用说明.md",
])
export const REMOVE = Symbol("remove")

const help = `批量修改 Markdown 顶部的 draft、unlisted、password、stealth。

用法：
  .\\frontmatter.bat
  .\\frontmatter.bat "." --draft false --unlisted true
  .\\frontmatter.bat "笔记" --password "新密码" --stealth true --write
  .\\frontmatter.bat "笔记" --clear-password --stealth false --write

选项：
  --draft true|false|keep|remove      设置、保留或删除 draft
  --unlisted true|false|keep|remove   设置、保留或删除 unlisted
  --stealth true|false|keep|remove    设置、保留或删除 stealth
  --password TEXT                   设置密码（始终保存为字符串）
  --password-env NAME               从指定环境变量读取密码
  --clear-password                  删除 password 属性，取消该页密码
  --no-recursive                    只处理所选目录，不进入子目录
  --dry-run                         只预览（命令行默认行为）
  --write                           备份后写入文件
  --interactive                     按中文提示选择
  --help                            显示帮助

默认处理工具根目录；相对路径也以工具根目录为起点，只能选择其内部目录。
未指定的属性保持原样；默认递归处理 .md（大小写均可）。
跳过隐藏目录、node_modules、public、符号链接及本工具脚本和说明；不处理附件。
写入前检查全部文件并备份到本工具根目录的 .frontmatter-backups/。
不带参数或只指定文件夹时进入交互模式；密码输入会隐藏。
`

function validateChanges(changes) {
  for (const [field, value] of Object.entries(changes)) {
    if (!fields.includes(field)) throw new Error(`不支持的属性：${field}`)
    if (value === REMOVE) continue
    if (field === "password") {
      if (typeof value !== "string" || value.length === 0) {
        throw new Error("密码不能为空；取消密码请使用 --clear-password。")
      }
    } else if (typeof value !== "boolean") {
      throw new Error(`${field} 必须为 true 或 false。`)
    }
  }
}

function splitFrontmatter(source) {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : ""
  const text = source.slice(bom.length)
  const newline = text.match(/\r?\n/)?.[0] ?? "\n"
  const opening = /^---[ \t]*\r?\n/.exec(text)
  if (!opening) {
    if (/^---[ \t]*$/.test(text)) throw new Error("frontmatter 缺少结束的 ---。")
    return { bom, newline, body: text }
  }
  const rest = text.slice(opening[0].length)
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest)
  if (!closing) throw new Error("frontmatter 缺少结束的 ---。")
  return {
    bom,
    newline,
    opening: opening[0],
    yaml: rest.slice(0, closing.index),
    closing: closing[0],
    body: rest.slice(closing.index + closing[0].length),
  }
}

function readDocument(source) {
  // Do not include parser snippets in errors: they may contain existing passwords.
  const doc = parseDocument(source, { prettyErrors: false, uniqueKeys: true })
  if (doc.errors.length) {
    const error = doc.errors[0]
    throw new Error(`frontmatter YAML 无效（${error.code}，位置 ${error.pos?.[0] ?? 0}）。`)
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error("frontmatter 必须是 YAML 属性映射，不能是列表或单个值。")
  }
  return doc
}

/** Edit only frontmatter. The Markdown body and UTF-8 BOM are preserved exactly. */
export function updateFrontmatter(source, changes) {
  validateChanges(changes)
  const parts = splitFrontmatter(source)
  const doc = readDocument(parts.yaml ?? "")
  const aliases = new Map()
  visit(doc, {
    Alias(_key, node) {
      const target = node.resolve(doc)
      if (!target) throw new Error("frontmatter 包含无法解析的 YAML 别名。")
      aliases.set(node, target)
    },
  })
  let changed = false
  for (const [field, value] of Object.entries(changes)) {
    if (value === REMOVE) {
      if (doc.contents !== null) changed = doc.delete(field) || changed
      continue
    }
    const old = doc.get(field, true)
    if (isScalar(old) && old.value === value) continue
    // Changing an anchor would also change unrelated fields that refer to it.
    if (old?.anchor) throw new Error(`${field} 使用 YAML 锚点，请先将它改为独立的值。`)
    const node = new Scalar(value)
    if (typeof value === "string") node.type = Scalar.QUOTE_DOUBLE
    if (old) {
      node.comment = old.comment
      node.commentBefore = old.commentBefore
      node.spaceBefore = old.spaceBefore
    }
    doc.set(field, node)
    changed = true
  }
  if (!changed) return source
  // Deleting an anchor must not break aliases or redirect them to an earlier anchor.
  visit(doc, {
    Alias(_key, node) {
      if (node.resolve(doc) !== aliases.get(node)) {
        throw new Error("修改会影响 YAML 别名，请先将相关锚点或别名改为独立的值。")
      }
    },
  })
  const yaml = doc.toString({ lineWidth: 0 }).replace(/\n/g, parts.newline)
  const opening = parts.opening ?? `---${parts.newline}`
  const closing = parts.closing ?? `---${parts.newline}`
  return `${parts.bom}${opening}${yaml}${closing}${parts.body}`
}

async function markdownFiles(directory, recursive, scopeRoot) {
  const files = []
  const entries = await fs.readdir(directory, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue
    const file = path.join(directory, entry.name)
    const relative =
      scopeRoot && path.relative(scopeRoot, file).split(path.sep).join("/").toLowerCase()
    if (entry.isDirectory()) {
      if (
        recursive &&
        relative !== "scripts" &&
        !ignoredDirectories.has(entry.name.toLowerCase())
      ) {
        files.push(...(await markdownFiles(file, recursive, scopeRoot)))
      }
    } else if (
      entry.isFile() &&
      !toolFiles.has(relative) &&
      path.extname(entry.name).toLowerCase() === ".md"
    ) {
      files.push(file)
    }
  }
  return files
}

/** Validate the entire batch before creating a backup or writing any article. */
export async function planBatch(directory, changes, { recursive = true, scopeRoot } = {}) {
  validateChanges(changes)
  if (!Object.keys(changes).length) throw new Error("没有选择需要修改的属性。")
  const scope = scopeRoot ? await fs.realpath(scopeRoot) : undefined
  const root = await fs.realpath(path.resolve(scope ?? process.cwd(), directory))
  if (scope) {
    const relative = path.relative(scope, root)
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`目标文件夹必须位于本工具目录内：${scope}`)
    }
    const segments = relative.toLowerCase().split(path.sep)
    if (
      segments[0] === "scripts" ||
      segments.some((segment) => segment.startsWith(".") || ignoredDirectories.has(segment))
    ) {
      throw new Error("不能选择工具脚本、依赖、备份、隐藏目录或 public 输出目录。")
    }
  }
  if (!(await fs.stat(root)).isDirectory()) throw new Error("指定路径不是文件夹。")
  const files = await markdownFiles(root, recursive, scope)
  const updates = []
  for (const file of files) {
    try {
      const original = await fs.readFile(file)
      let source
      try {
        source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original)
      } catch {
        throw new Error("文件不是有效的 UTF-8 编码，请先转换编码。")
      }
      const result = updateFrontmatter(source, changes)
      if (result !== source) updates.push({ file, original, result })
    } catch (error) {
      throw new Error(`${path.relative(root, file)}：${error.message}`)
    }
  }
  return { root, scanned: files.length, updates }
}

async function checkUnchanged(update) {
  const stat = await fs.lstat(update.file)
  if (!stat.isFile() || (await fs.realpath(update.file)) !== update.file) {
    throw new Error(`文件路径已变化，请重新运行：${update.file}`)
  }
  if (stat.nlink > 1) throw new Error(`不写入有硬链接的文章：${update.file}`)
  if (!(await fs.readFile(update.file)).equals(update.original)) {
    throw new Error(`文件在预览后被其他程序修改，请重新运行：${update.file}`)
  }
}

export async function applyBatch(plan, { backupRoot } = {}) {
  if (!plan.updates.length) return { written: 0 }
  for (const update of plan.updates) await checkUnchanged(update)

  const parent = backupRoot ?? path.join(await fs.realpath(projectRoot), ".frontmatter-backups")
  await fs.mkdir(parent, { recursive: true })
  if (!backupRoot && (await fs.realpath(parent)) !== parent) {
    throw new Error(`备份目录不能指向其他位置：${parent}`)
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backup = await fs.mkdtemp(path.join(parent, `${stamp}-`))
  // Finish every backup before modifying the first article.
  for (const update of plan.updates) {
    const target = path.join(backup, "files", path.relative(plan.root, update.file))
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, update.original, { flag: "wx" })
  }
  const manifest = {
    sourceDirectory: plan.root,
    createdAt: new Date().toISOString(),
    files: plan.updates.map((update) => path.relative(plan.root, update.file)),
  }
  await fs.writeFile(path.join(backup, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n")

  let written = 0
  try {
    for (const update of plan.updates) {
      await checkUnchanged(update)
      await fs.writeFile(update.file, update.result, "utf8")
      written++
    }
  } catch (error) {
    throw new Error(`写入中断，已完成 ${written} 个文件。原始备份：${backup}\n${error.message}`)
  }
  return { written, backup }
}

export function parseOptions(args, env = process.env) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      draft: { type: "string" },
      unlisted: { type: "string" },
      stealth: { type: "string" },
      password: { type: "string" },
      "password-env": { type: "string" },
      "clear-password": { type: "boolean" },
      "no-recursive": { type: "boolean" },
      "dry-run": { type: "boolean" },
      write: { type: "boolean" },
      interactive: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help) return { help: true }
  if (positionals.length > 1) throw new Error("一次只能指定一个文件夹；含空格的路径请加引号。")
  if (values.write && values["dry-run"]) throw new Error("--write 和 --dry-run 不能同时使用。")
  const changes = {}
  for (const field of ["draft", "unlisted", "stealth"]) {
    const value = values[field]
    if (value === undefined || value === "keep") continue
    if (!["true", "false", "remove"].includes(value)) {
      throw new Error(`--${field} 只接受 true、false、keep、remove。`)
    }
    changes[field] = value === "remove" ? REMOVE : value === "true"
  }
  const passwordOptions = ["password", "password-env", "clear-password"].filter(
    (name) => values[name] !== undefined,
  )
  if (passwordOptions.length > 1) {
    throw new Error("--password、--password-env、--clear-password 只能选择一个。")
  }
  if (values["clear-password"]) changes.password = REMOVE
  else if (values["password-env"] !== undefined) {
    const password = env[values["password-env"]]
    if (!password) throw new Error("指定的密码环境变量未设置或为空。")
    changes.password = password
  } else if (values.password !== undefined) changes.password = values.password
  validateChanges(changes)
  return {
    directory: positionals[0],
    changes,
    recursive: !values["no-recursive"],
    write: values.write ?? false,
    dryRun: values["dry-run"] ?? false,
    interactive:
      values.interactive || args.length === 0 || (args.length === 1 && positionals.length === 1),
  }
}

class Cancelled extends Error {}

async function interactiveOptions(options) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("交互模式需要终端。请使用命令行参数，运行 --help 查看用法。")
  }
  const prompts = await import("@clack/prompts")
  const ask = async (promise) => {
    const value = await promise
    if (prompts.isCancel(value)) throw new Cancelled()
    return value
  }
  prompts.intro("Quartz 文章属性批处理")
  if (!options.directory) {
    const directory = await ask(
      prompts.text({
        message: "文件夹路径（仅本工具目录及其子目录，相对路径以工具根目录为起点）",
        initialValue: projectRoot,
        validate: (value) => (value?.trim() ? undefined : "请输入文件夹路径。"),
      }),
    )
    options.directory = directory.trim().replace(/^"(.*)"$/, "$1")
  }
  options.recursive = await ask(
    prompts.confirm({
      message: "包含所有子文件夹？",
      initialValue: options.recursive,
    }),
  )
  for (const field of ["draft", "unlisted", "stealth"]) {
    if (Object.hasOwn(options.changes, field)) continue
    const value = await ask(
      prompts.select({
        message: `${field} 修改为`,
        options: [
          { value: "keep", label: "保持原样" },
          { value: "true", label: "true（开启）" },
          { value: "false", label: "false（关闭）" },
          { value: "remove", label: "删除该属性" },
        ],
      }),
    )
    if (value !== "keep") options.changes[field] = value === "remove" ? REMOVE : value === "true"
  }
  if (!Object.hasOwn(options.changes, "password")) {
    const mode = await ask(
      prompts.select({
        message: "password 修改为",
        options: [
          { value: "keep", label: "保持原样" },
          { value: "set", label: "设置统一密码" },
          { value: "remove", label: "清除密码（删除该属性）" },
        ],
      }),
    )
    if (mode === "remove") options.changes.password = REMOVE
    if (mode === "set") {
      const password = await ask(
        prompts.password({
          message: "输入统一密码",
          validate: (value) => (value ? undefined : "密码不能为空。"),
        }),
      )
      await ask(
        prompts.password({
          message: "再次输入密码",
          validate: (value) => (value === password ? undefined : "两次输入的密码不一致。"),
        }),
      )
      options.changes.password = password
    }
  }
  return { prompts, ask }
}

function printPlan(plan, changes) {
  console.log(`\n文件夹：${plan.root}`)
  console.log("修改属性：")
  for (const [field, value] of Object.entries(changes)) {
    const display =
      value === REMOVE ? "删除属性" : field === "password" ? "[已隐藏]" : String(value)
    console.log(`  ${field}: ${display}`)
  }
  for (const update of plan.updates)
    console.log(`  将修改 ${path.relative(plan.root, update.file)}`)
  console.log(`共扫描 ${plan.scanned} 个 Markdown 文件，需修改 ${plan.updates.length} 个。`)
}

export async function main(args = process.argv.slice(2)) {
  const options = parseOptions(args)
  if (options.help) return console.log(help)
  const interactive = options.interactive ? await interactiveOptions(options) : undefined
  const plan = await planBatch(options.directory ?? ".", options.changes, {
    ...options,
    scopeRoot: projectRoot,
  })
  printPlan(plan, options.changes)
  if (!plan.updates.length) return console.log("没有需要写入的变更。")
  if (interactive && !options.dryRun && !options.write) {
    options.write = await interactive.ask(
      interactive.prompts.select({
        message: "如何处理以上变更？",
        options: [
          { value: false, label: "仅预览，结束" },
          { value: true, label: "备份并写入" },
        ],
      }),
    )
  }
  if (!options.write) return console.log("预览完成，文件未修改。命令行加 --write 可执行写入。")
  const result = await applyBatch(plan)
  console.log(`已修改 ${result.written} 个文件。\n原始备份：${result.backup}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof Cancelled) {
      console.log("已取消，文件未修改。")
      process.exitCode = 130
    } else {
      console.error(`错误：${error.message}`)
      process.exitCode = 1
    }
  })
}
