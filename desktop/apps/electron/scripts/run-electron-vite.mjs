import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)

function resolveCleanElectronRuntimeDir() {
  const electronPkgPath = require.resolve('electron/package.json')
  const electronPkg = JSON.parse(readFileSync(electronPkgPath, 'utf8'))
  const version = electronPkg.version
  const srcDistDir = join(dirname(electronPkgPath), 'dist')

  const baseDir = process.env.LOCALAPPDATA || tmpdir()
  const cleanDir = join(baseDir, 'fjnu-schedule-electron-runtime', version)
  const cleanExe = join(cleanDir, process.platform === 'win32' ? 'electron.exe' : 'electron')
  const cleanVersionFile = join(cleanDir, 'version')

  const versionMatches =
    existsSync(cleanVersionFile) &&
    readFileSync(cleanVersionFile, 'utf8').trim().replace(/^v/, '') === version

  if (!existsSync(cleanExe) || !versionMatches) {
    mkdirSync(cleanDir, { recursive: true })
    cpSync(srcDistDir, cleanDir, { recursive: true, force: true })
  }

  return cleanDir
}

function resolveElectronViteCli() {
  const pkgPath = require.resolve('electron-vite/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['electron-vite']
  if (!binRel) {
    throw new Error('Unable to locate electron-vite binary in electron-vite/package.json')
  }
  return join(dirname(pkgPath), binRel)
}

const args = process.argv.slice(2)
const env = { ...process.env }

if (process.platform === 'win32') {
  const cleanDir = resolveCleanElectronRuntimeDir()
  env.ELECTRON_OVERRIDE_DIST_PATH = cleanDir
  env.ELECTRON_EXEC_PATH = join(cleanDir, 'electron.exe')
}

const electronViteBin = resolveElectronViteCli()
const child = spawn(process.execPath, [electronViteBin, ...args], {
  stdio: 'inherit',
  env,
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
