import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(__dirname, '..')
const require = createRequire(import.meta.url)

function parseScriptArgs(argv) {
  const forwardArgs = []
  let outputArg = null
  let versionArg = process.env.DESKTOP_RELEASE_VERSION?.trim() || null

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--output' && i + 1 < argv.length) {
      outputArg = argv[++i]
      continue
    }
    if (token.startsWith('--output=')) {
      outputArg = token.slice('--output='.length)
      continue
    }
    if (token === '--version' && i + 1 < argv.length) {
      versionArg = argv[++i].trim()
      continue
    }
    if (token.startsWith('--version=')) {
      versionArg = token.slice('--version='.length).trim()
      continue
    }
    if (token.startsWith('-c.directories.output=') || token.startsWith('--config.directories.output=')) {
      outputArg = token.split('=').slice(1).join('=')
      continue
    }
    forwardArgs.push(token)
  }

  return { forwardArgs, outputArg, versionArg }
}

function readConfiguredOutputDir() {
  const ymlPath = resolve(appDir, 'electron-builder.yml')
  const raw = readFileSync(ymlPath, 'utf8')
  const match = raw.match(/^\s*output:\s*(.+?)\s*$/m)
  return match ? match[1].replace(/^['"]|['"]$/g, '') : 'release'
}

function copyDirectoryBestEffort(srcDir, destDir) {
  try {
    rmSync(destDir, { recursive: true, force: true })
    cpSync(srcDir, destDir, { recursive: true, force: true })
    return true
  } catch (error) {
    console.warn(
      `[package-win] Warning: could not replace ${destDir} (${error instanceof Error ? error.message : String(error)})`,
    )
    return false
  }
}

function syncArtifacts(stageDir, targetOutputDir) {
  mkdirSync(targetOutputDir, { recursive: true })
  const entries = readdirSync(stageDir, { withFileTypes: true })
  const copiedFiles = []

  for (const entry of entries) {
    const srcPath = join(stageDir, entry.name)
    const destPath = join(targetOutputDir, entry.name)

    if (entry.isDirectory()) {
      if (entry.name === 'win-unpacked') {
        copyDirectoryBestEffort(srcPath, destPath)
      }
      continue
    }

    if (
      entry.name.endsWith('.exe') ||
      entry.name.endsWith('.zip') ||
      entry.name.endsWith('.blockmap') ||
      entry.name === 'builder-debug.yml'
    ) {
      cpSync(srcPath, destPath, { force: true })
      copiedFiles.push(destPath)
    }
  }

  return copiedFiles
}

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

const { forwardArgs, outputArg, versionArg } = parseScriptArgs(process.argv.slice(2))
const configuredOut = outputArg || readConfiguredOutputDir()
const targetOutputDir = isAbsolute(configuredOut) ? configuredOut : resolve(appDir, configuredOut)

// Electron 44 与 NSIS BUILD_UNINSTALLER 在路径含 '@'（例如 F:\@android\...）时会崩溃或返回退出码 2，
// 因此只要目标输出目录或临时路径判断需要，先在系统临时目录中无 '@' 的暂存区完成打包再同步回目标目录。
const needsStageDir = targetOutputDir.includes('@') || appDir.includes('@')
const stageDir = needsStageDir
  ? join(tmpdir(), `fjnu-schedule-pkg-${randomUUID().slice(0, 8)}`)
  : targetOutputDir

if (stageDir.includes('@')) {
  console.error(`[package-win] Staging dir unexpectedly contains '@': ${stageDir}`)
  process.exit(1)
}

const hasWinTargetFlag = forwardArgs.some((arg) => arg === '--win' || arg === '-w')
const hasVersionFlag = forwardArgs.some(
  (arg) =>
    arg.startsWith('-c.extraMetadata.version=') ||
    arg.startsWith('--config.extraMetadata.version='),
)

const args = [
  builderCli,
  ...(hasWinTargetFlag ? [] : ['--win']),
  '--x64',
  '--config',
  resolve(appDir, 'electron-builder.yml'),
  `-c.directories.output=${stageDir}`,
  ...(electronDistDir ? [`-c.electronDist=${electronDistDir}`] : []),
  ...(versionArg && !hasVersionFlag ? [`-c.extraMetadata.version=${versionArg}`] : []),
  ...forwardArgs,
]

const isGithubActions = process.env.GITHUB_ACTIONS === 'true'
const env = {
  ...process.env,
  ...(isGithubActions
    ? {}
    : {
        ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
        ELECTRON_CUSTOM_DIR: process.env.ELECTRON_CUSTOM_DIR || electronPkg.version,
        ELECTRON_BUILDER_BINARIES_MIRROR:
          process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||
          'https://npmmirror.com/mirrors/electron-builder-binaries/',
      }),
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
}

console.log(
  electronDistDir
    ? `[package-win] Using local Electron ${electronPkg.version} dist: ${electronDistDir}`
    : `[package-win] Downloading Electron ${electronPkg.version} via ${env.ELECTRON_MIRROR}`,
)
if (versionArg) {
  console.log(`[package-win] Using release version override: ${versionArg}`)
}
if (needsStageDir) {
  console.log(`[package-win] Staging build in '@' -free temp dir: ${stageDir}`)
}

let exitCode = 0
try {
  const result = spawnSync(process.execPath, args, {
    cwd: appDir,
    env,
    stdio: 'inherit',
  })
  if (result.error) {
    console.error('[package-win] Failed to launch electron-builder:', result.error)
    exitCode = 1
  } else {
    exitCode = result.status ?? 0
  }

  if (exitCode === 0 && needsStageDir) {
    const synced = syncArtifacts(stageDir, targetOutputDir)
    console.log(`[package-win] Synced ${synced.length} artifact(s) to ${targetOutputDir}`)
  }
} finally {
  if (needsStageDir && existsSync(stageDir)) {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

process.exit(exitCode)
