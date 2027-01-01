import { app } from 'electron'
import { join } from 'node:path'

/** 按当前操作系统解析 Rust cdylib 文件名 */
export function nativeLibName(name: string): string {
  if (process.platform === 'win32') return `${name}.dll`
  if (process.platform === 'darwin') return `lib${name}.dylib`
  return `lib${name}.so`
}

/** 插件 RPC 宿主可执行文件名 */
export function nativeHostName(): string {
  return process.platform === 'win32' ? 'plugin-host.exe' : 'plugin-host'
}

/** Rust 发布产物目录：打包后 resources/native，开发时 native/target/release */
export function nativeBaseDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'native')
    : join(app.getAppPath(), 'native', 'target', 'release')
}
