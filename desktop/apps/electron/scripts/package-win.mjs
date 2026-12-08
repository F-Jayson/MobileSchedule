import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(__dirname, '..')
const require = createRequire(import.meta.url)

// 1. 确保 Windows 图标已生成
const iconIco = resolve(appDir, 'resources/icon.ico')
if (!existsSync(iconIco)) {
  const iconRes = spawnSync(process.execPath, [resolve(__dirname, 'generate-app-icon.mjs')], {
    cwd: appDir,
    stdio: 'inherit',
  })
  if (iconRes.status !== 0) {
    process.exit(iconRes.status ?? 1)
  }
}

// 2. 读取已安装的 Electron 路径（优先 node_modules/electron/dist，回退到本地缓存运行时）
const electronPkgPath = require.resolve('electron/package.json')
const electronPkg = JSON.parse(readFileSync(electronPkgPath, 'utf8'))
const candidateDists = [
  join(dirname(electronPkgPath), 'dist'),
  ...(process.env.LOCALAPPDATA
    ? [join(process.env.LOCALAPPDATA, 'fjnu-schedule-electron-runtime', electronPkg.version)]
    : []),
]
const electronDistDir =
  candidateDists.find((dir) => existsSync(join(dir, 'electron.exe'))) ?? null

// 3. 解析 electron-builder CLI 入口
const builderPkgPath = require.resolve('electron-builder/package.json')
const builderPkg = JSON.parse(readFileSync(builderPkgPath, 'utf8'))
const builderBin =
  typeof builderPkg.bin === 'string'
    ? builderPkg.bin
    : builderPkg.bin?.['electron-builder'] ?? 'out/cli/cli.js'
const builderCli = resolve(dirname(builderPkgPath), builderBin)

const env = {
  ...process.env,
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
  ELECTRON_CUSTOM_DIR: process.env.ELECTRON_CUSTOM_DIR || electronPkg.version,
  ELECTRON_BUILDER_BINARIES_MIRROR:
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||
    'https://npmmirror.com/mirrors/electron-builder-binaries/',
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
}

const extraArgs = process.argv.slice(2)
const args = [
  builderCli,
  '--win',
  '--x64',
  '--config',
  resolve(appDir, 'electron-builder.yml'),
  ...(electronDistDir ? [`-c.electronDist=${electronDistDir}`] : []),
  ...extraArgs,
]

console.log(
  electronDistDir
    ? `[package-win] Using local Electron ${electronPkg.version} dist: ${electronDistDir}`
    : `[package-win] Downloading Electron ${electronPkg.version} via ${env.ELECTRON_MIRROR}`,
)
const result = spawnSync(process.execPath, args, {
  cwd: appDir,
  env,
  stdio: 'inherit',
})

if (result.error) {
  console.error('[package-win] Failed to launch electron-builder:', result.error)
  process.exit(1)
}
process.exit(result.status ?? 0)
