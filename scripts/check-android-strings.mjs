#!/usr/bin/env node
/**
 * 校验 Android 字符串资源：
 *   1. strings.xml 内资源名不重复；
 *   2. Kotlin 源码里引用的 R.string.* 都真实存在；
 *   3. 列出未被引用的资源（仅提示，不算失败）。
 *
 * 用法：node scripts/check-android-strings.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()
const stringsPath = join(root, 'app/src/main/res/values/strings.xml')
const sourceRoot = join(root, 'app/src/main/java')

const xml = readFileSync(stringsPath, 'utf8')
const names = [...xml.matchAll(/<string name="([^"]+)"/g)].map((m) => m[1])

const duplicates = names.filter((name, index) => names.indexOf(name) !== index)
const declared = new Set(names)

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const used = new Map()
function record(name, file) {
  if (!used.has(name)) used.set(name, new Set())
  used.get(name).add(relative(root, file).replace(/\\/g, '/'))
}

for (const file of walk(sourceRoot).filter((f) => f.endsWith('.kt'))) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/R\.string\.([A-Za-z0-9_]+)/g)) record(match[1], file)
}

// 清单与 res/xml、res/layout 等通过 @string/xxx 引用，同样算作被使用
const resRoot = join(root, 'app/src/main/res')
for (const file of walk(resRoot).filter((f) => f.endsWith('.xml'))) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/@string\/([A-Za-z0-9_]+)/g)) record(match[1], file)
}
const manifest = join(root, 'app/src/main/AndroidManifest.xml')
if (statSync(manifest).isFile()) {
  const text = readFileSync(manifest, 'utf8')
  for (const match of text.matchAll(/@string\/([A-Za-z0-9_]+)/g)) record(match[1], manifest)
}

const missing = [...used.keys()].filter((name) => !declared.has(name))
const unused = [...declared].filter((name) => !used.has(name))

let failed = false
if (duplicates.length > 0) {
  failed = true
  console.error(`重复的资源名（${duplicates.length}）：${[...new Set(duplicates)].join(', ')}`)
}
if (missing.length > 0) {
  failed = true
  console.error(`引用了不存在的资源（${missing.length}）：`)
  for (const name of missing) {
    console.error(`  ${name} ← ${[...used.get(name)].join(', ')}`)
  }
}

console.log(`资源总数 ${declared.size}，被引用 ${used.size}，未引用 ${unused.length}`)
if (unused.length > 0) {
  console.log(`未引用示例：${unused.slice(0, 15).join(', ')}${unused.length > 15 ? ' …' : ''}`)
}

if (failed) process.exit(1)
