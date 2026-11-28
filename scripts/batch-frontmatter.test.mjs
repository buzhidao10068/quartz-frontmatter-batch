// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"
import {
  applyBatch,
  parseOptions,
  planBatch,
  REMOVE,
  updateFrontmatter,
} from "./batch-frontmatter.mjs"

const exec = promisify(execFile)
const script = fileURLToPath(new URL("./batch-frontmatter.mjs", import.meta.url))
const projectRoot = path.resolve(path.dirname(script), "..")

function metadata(source) {
  const match = /^\uFEFF?---[^\S\r\n]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[^\S\r\n]*(?:\r?\n|$)/m.exec(
    source,
  )
  assert.ok(match, "expected frontmatter")
  return parse(match[1])
}

async function fixture(t, files, parentDirectory = os.tmpdir()) {
  const parent = await fs.realpath(parentDirectory)
  const root = await fs.mkdtemp(path.join(parent, "quartz-frontmatter-test-"))
  t.after(async () => {
    // Only remove the exact temporary directory created by this test.
    assert.equal(await fs.realpath(root), root)
    assert.equal(path.dirname(root), parent)
    assert.ok(path.basename(root).startsWith("quartz-frontmatter-test-"))
    await fs.rm(root, { recursive: true, force: true })
  })
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, content)
  }
  return root
}

test("changes all four fields while preserving other metadata, comments and exact body", () => {
  const body = "\n# 中文正文\n\n---\n```yaml\ndraft: true\n```\n末尾空格  "
  const source = `---
# article metadata
title: "文章标题"
tags: [first, 中文]
publish: true
custom:
  nested: [1, false, null]
description: |
  第一行
  第二行
draft: true # keep this comment
password: old
---\n${body}`
  const changes = { draft: false, unlisted: true, password: "123456", stealth: true }
  const result = updateFrontmatter(source, changes)
  assert.deepEqual(metadata(result), { ...metadata(source), ...changes })
  assert.ok(result.endsWith(`---\n${body}`))
  assert.match(result, /# article metadata/)
  assert.match(result, /# keep this comment/)
  assert.match(result, /password: "123456"/)
  assert.equal(updateFrontmatter(result, changes), result)
})

test("passwords round-trip as strings, including YAML and shell special characters", () => {
  for (const password of [
    "000123",
    "true",
    "null",
    "# : & * % !",
    '中文\\路径 "密码"',
    "first\nsecond",
    " x ",
  ]) {
    const result = updateFrontmatter("正文\n", { password })
    assert.equal(metadata(result).password, password)
    assert.ok(result.endsWith("---\n正文\n"))
  }
})

test("preserves BOM, CRLF, closing marker and a body without final newline", () => {
  const source = "\uFEFF---  \r\ntitle: 标题\r\ndraft: true\r\n... \r\n\r\n正文\r\n末行"
  const result = updateFrontmatter(source, { draft: false, stealth: true })
  assert.ok(result.startsWith("\uFEFF---  \r\n"))
  assert.ok(result.endsWith("... \r\n\r\n正文\r\n末行"))
  assert.doesNotMatch(result, /(?<!\r)\n/)
  assert.deepEqual(metadata(result), { title: "标题", draft: false, stealth: true })
  assert.equal(
    updateFrontmatter("---\ndraft: true\n---", { draft: false }),
    "---\ndraft: false\n---",
  )
})

test("adds missing or empty frontmatter, but removal of absent fields is a byte-for-byte no-op", () => {
  for (const source of ["", "正文", "\uFEFF正文\r\n次行", "---\n---\n正文"]) {
    assert.equal(metadata(updateFrontmatter(source, { unlisted: true })).unlisted, true)
    assert.equal(updateFrontmatter(source, { password: REMOVE }), source)
  }
  const source =
    "---\ntitle: unchanged\ndraft: false\nunlisted: true\nstealth: true\npassword: old\n---\n正文"
  const result = updateFrontmatter(source, { draft: REMOVE, password: REMOVE })
  assert.deepEqual(metadata(result), { title: "unchanged", unlisted: true, stealth: true })
  assert.ok(result.endsWith("---\n正文"))
  const unusualFormatting = "---\ndraft:   false  # spacing\ntitle: 'keep quotes'\n---\n"
  assert.equal(updateFrontmatter(unusualFormatting, { draft: false }), unusualFormatting)
})

test("rejects malformed frontmatter before writing and does not expose YAML contents", () => {
  for (const source of [
    "---\npassword: [secret-do-not-print\n---\nbody",
    "---\ndraft: false\ndraft: true\n---\nbody",
    "---\n- secret-do-not-print\n---\nbody",
    "---\nsecret-do-not-print\n---\nbody",
    "---\npassword: secret-do-not-print",
    "---",
  ]) {
    assert.throws(
      () => updateFrontmatter(source, { draft: true }),
      (error) => {
        assert.doesNotMatch(error.message, /secret-do-not-print/)
        return true
      },
    )
  }
})

test("preserves independent anchors and prevents changing or removing a referenced anchor", () => {
  const source = "---\ndefault: &shared true\ndraft: *shared\ncustom: *shared\n---\nbody"
  assert.deepEqual(metadata(updateFrontmatter(source, { draft: false })), {
    default: true,
    draft: false,
    custom: true,
  })
  const anchored = "---\ndraft: &shared true\ncustom: *shared\n---\nbody"
  assert.throws(() => updateFrontmatter(anchored, { draft: false }), /锚点/)
  assert.throws(() => updateFrontmatter(anchored, { draft: REMOVE }), /别名/)
  const repeated = "---\nfirst: &shared false\ndraft: &shared true\ncustom: *shared\n---\nbody"
  assert.throws(() => updateFrontmatter(repeated, { draft: REMOVE }), /别名/)
  const unresolved = "---\ndraft: true\ncustom: *missing\n---\nbody"
  assert.throws(() => updateFrontmatter(unresolved, { draft: true }), /别名/)
})

test("recursive preview and apply affect only Markdown files and back up exact original bytes", async (t) => {
  const original = "\uFEFF---\r\ntitle: 示例\r\npassword: old\r\n---\r\n正文  \r\n"
  const files = {
    "笔记 文件夹/index.md": original,
    "笔记 文件夹/子目录/UPPER.MD": "子目录正文",
    "笔记 文件夹/private/note.md": "private",
    "笔记 文件夹/templates/note.md": "template",
    "笔记 文件夹/unchanged.md": "---\ndraft: false\n---\nunchanged",
    "笔记 文件夹/image.png": Buffer.from([0, 255, 128, 64]),
    "笔记 文件夹/file.canvas": "{}",
    "笔记 文件夹/.hidden.md": "hidden",
    "笔记 文件夹/.obsidian/note.md": "hidden folder",
    "笔记 文件夹/node_modules/note.md": "dependency",
    "笔记 文件夹/public/note.md": "output",
    "outside.md": "outside",
  }
  const root = await fixture(t, files)
  const directory = path.join(root, "笔记 文件夹")
  const plan = await planBatch(directory, { draft: false })
  assert.equal(plan.scanned, 5)
  assert.equal(plan.updates.length, 4)
  for (const [name, content] of Object.entries(files)) {
    assert.deepEqual(await fs.readFile(path.join(root, name)), Buffer.from(content))
  }
  const shallow = await planBatch(directory, { draft: false }, { recursive: false })
  assert.equal(shallow.scanned, 2)
  assert.equal(shallow.updates.length, 1)

  const { written, backup } = await applyBatch(plan, { backupRoot: path.join(root, "backups") })
  assert.equal(written, 4)
  const manifest = JSON.parse(await fs.readFile(path.join(backup, "manifest.json"), "utf8"))
  assert.equal(manifest.sourceDirectory, plan.root)
  assert.deepEqual(
    manifest.files,
    plan.updates.map(({ file }) => path.relative(plan.root, file)),
  )
  for (const update of plan.updates) {
    const copy = path.join(backup, "files", path.relative(plan.root, update.file))
    assert.deepEqual(await fs.readFile(copy), update.original)
    assert.equal(await fs.readFile(update.file, "utf8"), update.result)
  }
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name)
    if (!plan.updates.some((update) => update.file === file)) {
      assert.deepEqual(await fs.readFile(file), Buffer.from(content))
    }
  }
  const secondPlan = await planBatch(directory, { draft: false })
  assert.equal(secondPlan.updates.length, 0)
  const noBackup = path.join(root, "no-backup-needed")
  assert.deepEqual(await applyBatch(secondPlan, { backupRoot: noBackup }), { written: 0 })
  await assert.rejects(fs.access(noBackup), { code: "ENOENT" })
})

test("preflight errors and changes since preview prevent all article writes", async (t) => {
  const root = await fixture(t, {
    "notes/a.md": "first",
    "notes/z.md": "---\npassword: [secret-do-not-print\n---\nbody",
  })
  const directory = path.join(root, "notes")
  await assert.rejects(planBatch(directory, { draft: true }), /z\.md.*YAML/)
  assert.equal(await fs.readFile(path.join(directory, "a.md"), "utf8"), "first")
  await fs.writeFile(path.join(directory, "z.md"), Buffer.from([0xff, 0xfe, 0x00]))
  await assert.rejects(planBatch(directory, { draft: true }), /UTF-8/)
  await fs.writeFile(path.join(directory, "z.md"), "last")
  const plan = await planBatch(directory, { draft: true })
  await fs.writeFile(path.join(directory, "z.md"), "edited elsewhere")
  const backupRoot = path.join(root, "backups")
  await assert.rejects(applyBatch(plan, { backupRoot }), /预览后/)
  assert.equal(await fs.readFile(path.join(directory, "a.md"), "utf8"), "first")
  assert.equal(await fs.readFile(path.join(directory, "z.md"), "utf8"), "edited elsewhere")
  await assert.rejects(fs.access(backupRoot), { code: "ENOENT" })
})

test("does not traverse linked directories", async (t) => {
  const root = await fixture(t, { "notes/a.md": "first", "other/outside.md": "outside" })
  await fs.symlink(path.join(root, "other"), path.join(root, "notes", "linked"), "junction")
  const plan = await planBatch(path.join(root, "notes"), { draft: true })
  assert.equal(plan.scanned, 1)
})

test("validates CLI values, mutually exclusive flags and environment passwords", () => {
  const options = parseOptions(
    [
      "notes",
      "--draft",
      "false",
      "--unlisted",
      "keep",
      "--stealth",
      "remove",
      "--password-env",
      "TEST_PASSWORD",
      "--no-recursive",
      "--write",
    ],
    { TEST_PASSWORD: "secret" },
  )
  assert.deepEqual(options.changes, { draft: false, stealth: REMOVE, password: "secret" })
  assert.equal(options.recursive, false)
  assert.equal(options.write, true)
  assert.equal(options.interactive, false)
  assert.equal(parseOptions([]).interactive, true)
  assert.equal(parseOptions(["notes"]).interactive, true)
  assert.equal(parseOptions(["notes", "--draft", "true"]).write, false)
  assert.equal(parseOptions(["notes", "--clear-password"]).changes.password, REMOVE)
  for (const args of [
    ["notes", "--draft", "yes"],
    ["notes", "--password", ""],
    ["notes", "--password-env", "MISSING"],
    ["notes", "--password", "secret", "--clear-password"],
    ["notes", "--password-env", "TEST_PASSWORD", "--password", "secret"],
    ["notes", "--write", "--dry-run"],
    ["notes", "another"],
    ["notes", "--unknown"],
  ])
    assert.throws(() => parseOptions(args, {}))
})

test("CLI defaults to read-only preview, hides passwords, writes on request and creates a backup", async (t) => {
  const root = await fixture(t, { "笔记 文件夹/note.md": "original body" }, projectRoot)
  const directory = path.join(root, "笔记 文件夹")
  const secret = "test-only password %! 中文"
  const args = [script, directory, "--draft", "false", "--password-env", "TEST_PASSWORD"]
  const env = { ...process.env, TEST_PASSWORD: secret }
  const preview = await exec(process.execPath, args, { env })
  assert.match(preview.stdout, /预览完成/)
  assert.ok(!preview.stdout.includes(secret))
  assert.equal(await fs.readFile(path.join(directory, "note.md"), "utf8"), "original body")
  const write = await exec(process.execPath, [...args, "--write"], { env })
  assert.match(write.stdout, /已修改 1 个文件/)
  assert.ok(!write.stdout.includes(secret))
  const backup = write.stdout.match(/原始备份：([^\r\n]+)/)?.[1]
  assert.ok(backup)
  t.after(async () => {
    const expectedParent = await fs.realpath(path.join(projectRoot, ".frontmatter-backups"))
    const resolved = await fs.realpath(backup)
    assert.equal(path.dirname(resolved), expectedParent)
    assert.match(path.basename(resolved), /^\d{4}-\d{2}-\d{2}T/)
    await fs.rm(resolved, { recursive: true, force: true })
  })
  assert.equal(await fs.readFile(path.join(backup, "files", "note.md"), "utf8"), "original body")
  assert.deepEqual(metadata(await fs.readFile(path.join(directory, "note.md"), "utf8")), {
    draft: false,
    password: secret,
  })
  const help = await exec(process.execPath, [script, "--help"])
  assert.match(help.stdout, /--clear-password/)
  await assert.rejects(
    exec(process.execPath, [script, directory, "--draft", "invalid"]),
    (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /只接受/)
      return true
    },
  )
})

test("scope rejects parent directories, siblings and links leading outside the tool", async (t) => {
  const root = await fixture(t, {
    "tool/notes/note.md": "local",
    "tool/scripts/README.md": "tool docs",
    "tool/AGENTS.md": "instructions",
    "tool/使用说明.md": "guide",
    "tool/.frontmatter-backups/old.md": "backup",
    "tool-other/outside.md": "outside",
  })
  const scopeRoot = path.join(root, "tool")
  const plan = await planBatch(".", { draft: true }, { scopeRoot })
  assert.equal(plan.scanned, 1)
  assert.equal(plan.updates[0].file, path.join(scopeRoot, "notes", "note.md"))
  for (const target of ["..", "../tool-other", path.join(root, "tool-other")]) {
    await assert.rejects(planBatch(target, { draft: true }, { scopeRoot }), /本工具目录内/)
  }
  for (const target of ["scripts", ".frontmatter-backups"]) {
    await assert.rejects(planBatch(target, { draft: true }, { scopeRoot }), /不能选择/)
  }
  await fs.symlink(path.join(root, "tool-other"), path.join(scopeRoot, "external"), "junction")
  await assert.rejects(planBatch("external", { draft: true }, { scopeRoot }), /本工具目录内/)
})

test("CLI resolves relative paths from its own root and refuses outside targets", async (t) => {
  const root = await fixture(t, { "note.md": "local article" }, projectRoot)
  const relative = path.relative(projectRoot, root)
  const preview = await exec(process.execPath, [script, relative, "--draft", "true"], {
    cwd: os.tmpdir(),
  })
  assert.ok(preview.stdout.includes(root))
  assert.match(preview.stdout, /需修改 1 个/)
  const outside = await fixture(t, { "outside.md": "outside" })
  await assert.rejects(
    exec(process.execPath, [script, outside, "--draft", "true", "--write"]),
    (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /本工具目录内/)
      return true
    },
  )
  assert.equal(await fs.readFile(path.join(outside, "outside.md"), "utf8"), "outside")
})
