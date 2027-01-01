import { app, dialog, ipcMain } from 'electron'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import koffi from 'koffi'

export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  permissions: string[]
  entry: {
    frontend?: string
    native?: string
    style?: string
    replace_css?: string
    replace_js?: string
  }
  render?: {
    vars: string[]
    allow_css_replace?: boolean
    allow_js_replace?: boolean
    allow_external_url_parse?: boolean
  }
  allow_data_access?: string[]
  dir?: string
  granted?: boolean
}

const OUT_CAPACITY = 1024 * 1024

function pluginsDir(): string {
  return join(app.getPath('userData'), 'plugins')
}

function grantFile(id: string): string {
  return join(pluginsDir(), id, 'granted.json')
}

const SENSITIVE_PERMISSIONS = [
  'conv:read',
  'conv:write',
  'message:read',
  'message:send',
  'message:render',
  'data',
  'net',
  'file:upload',
  'ai',
  'storage'
]

/** 核心数据相关能力：插件永远拿不到，除非用户显式弹窗同意。 */
const CORE_DATA_MARKERS = [
  'core', 'session', 'token', 'server', 'api', 'request', 'ws',
  'message', 'conv', 'chat', 'user', 'setting', 'account', 'db'
]

export function registerPluginHandlers(): void {
  const dllPath = app.isPackaged
    ? join(process.resourcesPath, 'native', 'plugins.dll')
    : join(app.getAppPath(), 'native', 'target', 'release', 'plugins.dll')

  const hostPath = app.isPackaged
    ? join(process.resourcesPath, 'native', 'plugin-host.exe')
    : join(app.getAppPath(), 'native', 'target', 'release', 'plugin-host.exe')

  let lib: ReturnType<typeof koffi.load>
  try {
    lib = koffi.load(dllPath)
    const set_host = lib.func('plugins_set_host_path', 'int', ['const char *'])
    if (set_host(hostPath) !== 0) {
      console.warn('[Modern Chat] plugin-host 运行时未就绪:', hostPath)
    }
  } catch (err) {
    console.warn('[Modern Chat] plugins.dll 加载失败:', err)
    return
  }

  const plugins_inspect = lib.func('plugins_inspect', 'int', ['const char *', 'char *', 'int'])
  const plugins_import = lib.func('plugins_import', 'int', ['const char *', 'const char *', 'char *', 'int'])
  const plugins_list = lib.func('plugins_list', 'int', ['const char *', 'char *', 'int'])
  const plugins_remove = lib.func('plugins_remove', 'int', ['const char *', 'const char *'])
  const plugins_check_sensitive = lib.func('plugins_check_sensitive', 'int', ['const char *', 'char *', 'int'])
  const plugins_native_load = lib.func('plugins_native_load', 'int', ['const char *', 'const char *', 'char *', 'int'])
  const plugins_native_call = lib.func('plugins_native_call', 'int', ['const char *', 'const char *', 'const char *', 'char *', 'int'])
  const plugins_render_vars = lib.func('plugins_render_vars', 'int', ['const char *', 'const char *', 'char *', 'int'])
  const plugins_native_unload = lib.func('plugins_native_unload', 'int', ['const char *'])

  const callOut = (fn: (...args: unknown[]) => number, ...args: unknown[]): string => {
    const buf = Buffer.alloc(OUT_CAPACITY)
    const size = fn(...args, buf, buf.length)
    return size < 0 ? '' : buf.subarray(0, size).toString('utf8')
  }

  const parseJson = <T>(raw: string, fallback: T): T => {
    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }

  const loadList = (): PluginManifest[] => {
    const list = parseJson<PluginManifest[]>(callOut(plugins_list, pluginsDir()), [])
    return list.map((item) => ({
      ...item,
      dir: join(pluginsDir(), item.id),
      granted: existsSync(grantFile(item.id))
    }))
  }

  /** 弹窗询问用户是否授予插件敏感权限；不点同意一律拒绝。 */
  async function confirmSensitive(manifest: Pick<PluginManifest, 'name' | 'id'>, perms: string[]): Promise<boolean> {
    const result = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['拒绝', '允许本次授权'],
      defaultId: 0,
      cancelId: 0,
      title: '插件权限请求',
      message: `插件「${manifest.name}」请求访问敏感数据`,
      detail: [
        '该插件请求以下权限：',
        ...perms.map((p) => `  • ${p}`),
        '',
        '敏感权限可能涉及聊天消息、会话、服务器连接信息或账号数据。',
        '未经你明确允许，插件无法读取任何核心数据。'
      ].join('\n')
    })
    return result.response === 1
  }

  // 重启后自动加载已安装插件的 Rust DLL（无需用户再次点击）
  for (const item of loadList()) {
    if (item.entry?.native) {
      const sensitive = parseJson<string[]>(
        callOut(plugins_check_sensitive, JSON.stringify(item.permissions ?? [])),
        []
      )
      if (!sensitive.length || item.granted) {
        callOut(plugins_native_load, pluginsDir(), item.id)
      }
    }
  }

  ipcMain.handle('plugin:list', () => loadList())

  ipcMain.handle('plugin:import', async () => {
    const picked = await dialog.showOpenDialog({
      title: '导入 Modern Chat 插件包',
      filters: [{ name: 'Modern Chat 插件包', extensions: ['modernchatplugin', 'modcp'] }],
      properties: ['openFile']
    })
    if (picked.canceled || !picked.filePaths.length) {
      return { ok: false, message: '' }
    }
    const src = picked.filePaths[0]
    const inspectRaw = callOut(plugins_inspect, src)
    const manifest = parseJson<PluginManifest | null>(inspectRaw, null)
    if (!manifest?.id) {
      return { ok: false, message: inspectRaw || '插件包无效' }
    }

    const sensitive = parseJson<string[]>(
      callOut(plugins_check_sensitive, JSON.stringify(manifest.permissions ?? [])),
      []
    )
    if (sensitive.length) {
      const allowed = await confirmSensitive(manifest, sensitive)
      if (!allowed) {
        return { ok: false, message: '已拒绝敏感权限授权，插件未导入' }
      }
    }

    const raw = callOut(plugins_import, src, pluginsDir())
    const imported = parseJson<PluginManifest | null>(raw, null)
    if (!imported?.id) {
      return { ok: false, message: raw || '导入失败' }
    }
    if (sensitive.length) {
      writeFileSync(grantFile(imported.id), JSON.stringify({ permissions: sensitive }), 'utf-8')
    }
    return { ok: true, manifest: imported, plugins: loadList() }
  })

  ipcMain.handle('plugin:remove', (_event, id: string) => {
    plugins_native_unload(id)
    plugins_remove(pluginsDir(), id)
    return { ok: true, plugins: loadList() }
  })

  /** 加载插件自身 DLL；不传入任何核心 DLL 句柄或凭据。 */
  ipcMain.handle('plugin:native-load', (_event, id: string) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return '插件不存在'
    const sensitive = parseJson<string[]>(
      callOut(plugins_check_sensitive, JSON.stringify(manifest.permissions ?? [])),
      []
    )
    if (sensitive.length && !manifest.granted) {
      return '未获得敏感权限授权，已拒绝加载'
    }
    return callOut(plugins_native_load, pluginsDir(), id)
  })

  /** 调用插件 DLL 方法；涉及核心数据的方法必须弹窗确认，否则拒绝。 */
  ipcMain.handle('plugin:native-call', async (_event, id: string, method: string, args: string) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return '{"error":"插件不存在"}'
    const lower = method.toLowerCase()
    const touchesCore = CORE_DATA_MARKERS.some((m) => lower.includes(m))
    if (touchesCore) {
      const allowed = await confirmSensitive(manifest, [`调用敏感方法 ${method}`])
      if (!allowed) return '{"error":"用户拒绝授权，禁止访问核心数据"}'
    }
    return callOut(plugins_native_call, id, method, args)
  })

  /** 前端插件请求敏感能力时由宿主弹窗确认。 */
  ipcMain.handle('plugin:confirm-sensitive', async (_event, id: string, capability: string) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return false
    return confirmSensitive(manifest, [capability])
  })

  /** 读取插件前端 JS 源码，供沙箱 iframe 加载（不暴露宿主 bridge）。 */
  ipcMain.handle('plugin:frontend-source', (_event, id: string) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest?.entry?.frontend) return ''
    const file = join(pluginsDir(), id, manifest.entry.frontend)
    if (!file.startsWith(pluginsDir()) || !existsSync(file)) return ''
    return readFileSync(file, 'utf-8')
  })

  /**
   * 插件私有数据空间：每个插件独立 userData/plugins/<id>/data.json。
   * 跨插件访问默认拒绝并返回 401；只有目标插件 manifest.allow_data_access
   * 显式声明了请求方插件 ID 或其 DLL 名称时才放行。
   */
  function checkDataAccess(
    targetId: string,
    requesterId: string,
    requesterDll?: string
  ): { ok: boolean } {
    const list = loadList()
    const target = list.find((p) => p.id === targetId)
    if (!target) return { ok: false }
    if (targetId === requesterId) return { ok: true }
    const allowed = target.allow_data_access ?? []
    const dllName = requesterDll ? basename(requesterDll) : ''
    const requester = list.find((p) => p.id === requesterId)
    const candidateNames = [requesterId, dllName, requester?.entry?.native ? basename(requester.entry.native) : '']
      .filter(Boolean)
      .map((s) => s.toLowerCase())
    if (candidateNames.some((name) => allowed.some((a) => a.toLowerCase() === name))) {
      return { ok: true }
    }
    return { ok: false }
  }

  ipcMain.handle('plugin:data-get', (_event, targetId: string, requesterId: string, requesterDll?: string) => {
    if (!checkDataAccess(targetId, requesterId, requesterDll)) {
      return { status: 401, error: '401 Unauthorized：数据空间访问被拒绝' }
    }
    const file = join(pluginsDir(), targetId, 'data.json')
    if (!existsSync(file)) return { status: 200, data: '{}' }
    return { status: 200, data: readFileSync(file, 'utf-8') }
  })

  ipcMain.handle('plugin:data-set', (_event, targetId: string, requesterId: string, value: string, requesterDll?: string) => {
    if (!checkDataAccess(targetId, requesterId, requesterDll)) {
      return { status: 401, error: '401 Unauthorized：数据空间访问被拒绝' }
    }
    const file = join(pluginsDir(), targetId, 'data.json')
    writeFileSync(file, value, 'utf-8')
    return { status: 200, ok: true }
  })

  /** 插件声明自行解析外部 URL 属风险项：弹窗提醒，用户不同意一律拒绝。 */
  ipcMain.handle('plugin:confirm-external-urls', async (_event, id: string, urls: string[]) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return false
    const result = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['拒绝', '允许解析外部 URL'],
      defaultId: 0,
      cancelId: 0,
      title: '外部 URL 解析风险提醒',
      message: `插件「${manifest.name}」请求自行解析外部 URL`,
      detail: [
        '这些 URL 不在服务端媒体域名白名单内，插件自行加载外部资源存在数据泄露风险：',
        ...urls.slice(0, 8).map((u) => `  • ${u}`),
        '',
        '插件数据空间与核心数据空间完全隔离，但仍可能通过外部请求泄露元数据。',
        '未经你允许，插件不得解析这些 URL。'
      ].join('\n')
    })
    return result.response === 1
  })

  /**
   * 渲染变量：由插件 DLL 赋值，主进程只按 manifest.render.vars 白名单放行。
   * 未在白名单的变量一律返回 null；涉及核心数据的变量须弹窗同意，否则 null。
   */
  ipcMain.handle('plugin:render-vars', async (_event, id: string, requested: string[]) => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return {}
    const allowed = manifest.render?.vars ?? []
    const result: Record<string, unknown> = {}

    for (const key of requested) {
      if (!allowed.includes(key) || CORE_DATA_MARKERS.some((m) => key.toLowerCase().includes(m))) {
        result[key] = null
        continue
      }
      const consent = await confirmSensitive(manifest, [`读取渲染变量 ${key}`])
      if (!consent) {
        result[key] = null
        continue
      }
      const raw = callOut(plugins_render_vars, id, JSON.stringify([key]))
      let obj: Record<string, unknown> = {}
      try {
        obj = JSON.parse(raw) as Record<string, unknown>
      } catch {
        obj = {}
      }
      result[key] = obj[key] ?? null
    }
    return result
  })

  /** 读取插件 CSS / 替换用 JS（仅源码，不含任何核心数据） */
  ipcMain.handle('plugin:asset-source', (_event, id: string, kind: 'style' | 'replaceCss' | 'replaceJs') => {
    const list = loadList()
    const manifest = list.find((p) => p.id === id)
    if (!manifest) return ''
    const entry = manifest.entry ?? {}
    const rel = kind === 'style' ? entry.style : kind === 'replaceCss' ? entry.replace_css : entry.replace_js
    if (!rel) return ''
    const file = join(pluginsDir(), id, rel)
    if (!file.startsWith(join(pluginsDir(), id)) || !existsSync(file)) return ''
    return readFileSync(file, 'utf-8')
  })

  ipcMain.handle('plugin:relaunch', () => {
    app.relaunch()
    app.exit(0)
  })
}
