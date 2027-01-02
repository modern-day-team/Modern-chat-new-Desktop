/**
 * 全自动产物整理与 7z 打包：
 * 将 electron-builder 输出重命名为 Modern-chat-Desktop_{系统}_{架构}_{版本}
 * 并生成同名 .7z（内含解压即用的可执行程序）。
 *
 * 用法：node scripts/package.mjs [--platform=Windows|Linux|macOS] [--arch=x86_64|arm64] [--version=0.2.0]
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const [k, ...rest] = a.slice(2).split('=')
    return [k, rest.join('=') || true]
  })
)

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = `V${String(args.version || pkg.version).replace(/^[vV]/, '')}`
const platformMap = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }
const platform = args.platform || platformMap[process.platform] || 'Linux'
const rawArch = args.arch || (process.arch === 'x64' ? 'x86_64' : process.arch)
const arch = rawArch === 'x64' || rawArch === 'amd64' ? 'x86_64' : rawArch
const baseName = `Modern-chat-Desktop_${platform}_${arch}_${version}`

const releaseDir = join(root, 'release')
const outDir = join(root, 'dist-packages')
mkdirSync(outDir, { recursive: true })

const extOf = { Windows: '.exe', Linux: '.AppImage', macOS: '.dmg' }
const ext = extOf[platform]
if (!ext) throw new Error(`不支持的系统：${platform}`)

function find7z() {
  try {
    const p = require('7zip-bin').path7za
    if (p && existsSync(p)) return p
  } catch { /* 回退系统 7z */ }
  for (const name of ['7zz', '7z', '7za']) {
    try {
      const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]
      if (out && existsSync(out)) return out
    } catch { /* 继续探测 */ }
  }
  throw new Error('未找到 7z 工具，请安装 7zip-bin 或系统 7-Zip')
}

function pickInstaller() {
  if (!existsSync(releaseDir)) return null
  const files = readdirSync(releaseDir).filter((f) =>
    f.toLowerCase().endsWith(ext.toLowerCase()) && !f.includes('unpacked')
  )
  if (!files.length) return null
  // 优先匹配当前架构（electron-builder 生成的名称包含 x64/arm64）
  const archKey = arch === 'x86_64' ? 'x64' : arch
  const matched = files.find((f) => f.includes(archKey)) || files[0]
  return join(releaseDir, matched)
}

function findMacAppDir() {
  // electron-builder: --mac --x64 -> release/mac；--mac --arm64 -> release/mac-arm64
  const archKey = arch === 'x86_64' ? 'x64' : arch
  const dirs = existsSync(releaseDir)
    ? readdirSync(releaseDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && (e.name === 'mac' || e.name.startsWith('mac-')))
        .map((e) => e.name)
    : []
  const preferred = arch === 'arm64' ? 'mac-arm64' : 'mac'
  const chosen = dirs.find((n) => n === preferred) || dirs.find((n) => n.includes(archKey)) || dirs[0]
  if (!chosen) throw new Error(`未在 ${releaseDir} 找到 macOS 输出目录`)
  const base = join(releaseDir, chosen)
  const apps = readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith('.app'))
    .map((e) => e.name)
  if (!apps.length) throw new Error(`未在 ${base} 找到 .app 程序目录`)
  return { dir: base, app: apps[0] }
}

function findUnpackedDir() {
  if (platform === 'macOS') {
    const found = findMacAppDir()
    return { dir: found.dir, targets: [found.app] }
  }
  const prefix = platform === 'Windows' ? 'win' : 'linux'
  const archKey = arch === 'x86_64' ? 'x64' : arch
  const dirs = existsSync(releaseDir)
    ? readdirSync(releaseDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.startsWith(prefix) && e.name.endsWith('-unpacked'))
        .map((e) => e.name)
    : []
  const chosen =
    dirs.find((n) => n.includes(archKey)) ||
    dirs.find((n) => n === `${prefix}-unpacked`) ||
    dirs[0] ||
    `${prefix}-unpacked`
  return { dir: join(releaseDir, chosen), targets: ['.'] }
}

const installer = pickInstaller()
if (!installer) {
  throw new Error(`未在 ${releaseDir} 找到 ${ext} 安装包，请先执行 electron-builder`)
}
const installerOut = join(outDir, `${baseName}${ext}`)
copyFileSync(installer, installerOut)
console.log(`[package] 可执行包：${installerOut}`)

const { dir: unpackedDir, targets } = findUnpackedDir()
if (!existsSync(unpackedDir)) {
  throw new Error(`未找到可直接运行的目录：${unpackedDir}`)
}
const archiveOut = join(outDir, `${baseName}.7z`)
const sevenZip = find7z()
execFileSync(sevenZip, ['a', '-t7z', '-mx=7', '-y', archiveOut, ...targets], {
  cwd: unpackedDir,
  stdio: 'inherit',
  windowsHide: true
})
console.log(`[package] 7z 归档：${archiveOut}`)
console.log(`[package] 完成：${basename(installerOut)} + ${basename(archiveOut)}`)
