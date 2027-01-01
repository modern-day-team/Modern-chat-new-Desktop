import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { appendFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

interface ErrorInfo {
  message: string
  logPath: string
  logDir: string
}

let logDir = ''
let logPath = ''
let initialized = false
let errorShown = false
let dialogWin: BrowserWindow | null = null
let currentMessage = ''

function stamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

function formatArg(arg: unknown): string {
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`
  if (typeof arg === 'string') return arg
  try { return JSON.stringify(arg) } catch { return String(arg) }
}

export function writeLog(level: 'INFO' | 'WARN' | 'ERROR', ...args: unknown[]): void {
  if (!logPath) return
  try {
    const line = `[${stamp()}] [${level}] ${args.map(formatArg).join(' ')}\n`
    appendFileSync(logPath, line, 'utf8')
  } catch {
    // 日志文件不可写时不影响应用主流程
  }
}

function cleanupCurrentLog(): void {
  if (!logPath) return
  try {
    if (existsSync(logPath)) unlinkSync(logPath)
  } catch {
    // 忽略清理失败
  }
}

function errorWindowUrl(): { url?: string; file?: string; query?: Record<string, string> } {
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    const u = new URL(devUrl)
    u.searchParams.set('error', '1')
    return { url: u.toString() }
  }
  return { file: join(app.getAppPath(), 'dist', 'index.html'), query: { error: '1' } }
}

function showErrorDialog(message: string): void {
  if (errorShown) return
  errorShown = true
  currentMessage = message || '未知错误'
  writeLog('ERROR', '[未捕获错误]', currentMessage)

  const target = errorWindowUrl()
  dialogWin = new BrowserWindow({
    width: 580,
    height: 340,
    minWidth: 480,
    minHeight: 280,
    frame: false,
    resizable: false,
    show: false,
    backgroundColor: '#1b1f26',
    icon: join(app.getAppPath(), 'assets', 'icon.ico'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  dialogWin.once('ready-to-show', () => dialogWin?.show())
  dialogWin.on('closed', () => { dialogWin = null })
  if (target.url) void dialogWin.loadURL(target.url)
  else if (target.file) void dialogWin.loadFile(target.file, { query: target.query })
}

/** 在应用启动时尽早初始化：创建运行目录 logs/本次运行的 .log，并接管警告与错误 */
export function initCrashLogger(): void {
  if (initialized) return
  initialized = true
  const runDir = app.isPackaged ? dirname(app.getPath('exe')) : app.getAppPath()
  logDir = join(runDir, 'logs')
  try {
    mkdirSync(logDir, { recursive: true })
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const tag = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${process.pid}`
    logPath = join(logDir, `modern-chat-${tag}.log`)
    writeLog('INFO', 'Modern Chat 启动，日志文件：', logPath)
  } catch {
    logPath = ''
  }

  const origWarn = console.warn.bind(console)
  const origError = console.error.bind(console)
  console.warn = (...args: unknown[]) => { writeLog('WARN', ...args); origWarn(...args) }
  console.error = (...args: unknown[]) => { writeLog('ERROR', ...args); origError(...args) }

  process.on('uncaughtException', (err) => {
    showErrorDialog(err?.stack || String(err))
  })
  process.on('unhandledRejection', (reason) => {
    showErrorDialog(formatArg(reason))
  })

  app.on('render-process-gone', (_event, _webContents, details) => {
    showErrorDialog(`渲染进程异常退出：${details.reason}（exitCode=${details.exitCode}）`)
  })
  app.on('child-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      showErrorDialog(`子进程异常退出：${details.type} / ${details.reason}（exitCode=${details.exitCode}）`)
    }
  })

  // IPC 处理器抛错默认只在主进程打印，这里补上弹窗上报
  const origHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: (...args: unknown[]) => unknown) =>
    origHandle(channel, async (...args: unknown[]) => {
      try {
        return await listener(...args)
      } catch (err) {
        showErrorDialog(`IPC ${channel} 处理失败：${formatArg(err)}`)
        throw err
      }
    })) as unknown as typeof ipcMain.handle

  app.on('before-quit', () => {
    // 异常退出时保留日志供排查；正常退出清除本次运行生成的 .log
    if (!errorShown) cleanupCurrentLog()
  })

  ipcMain.handle('error:info', (): ErrorInfo => ({
    message: currentMessage,
    logPath,
    logDir
  }))
  ipcMain.handle('error:open-folder', () => {
    if (logPath) shell.showItemInFolder(logPath)
    setTimeout(() => app.exit(0), 150)
  })
  ipcMain.handle('error:quit', () => {
    app.exit(0)
  })
}

/** 绑定窗口渲染层错误日志（仅记录，不弹窗） */
export function attachWebContentsLogger(win: BrowserWindow): void {
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      const tag = level >= 3 ? 'ERROR' : 'WARN'
      writeLog(tag, `[renderer] ${message} (${basename(sourceId || 'unknown')}:${line})`)
    }
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    writeLog('ERROR', `[renderer load failed] ${errorCode} ${errorDescription} ${validatedURL}`)
  })
}

/** 主动上报错误并弹出提示 */
export function reportFatalError(message: string): void {
  showErrorDialog(message)
}
