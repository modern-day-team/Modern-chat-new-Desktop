import { ref } from 'vue'
import zhCN from './zh-CN'
import enUS from './en-US'

export type Lang = 'zh-CN' | 'en-US'

const dictionaries: Record<Lang, Record<string, unknown>> = {
  'zh-CN': zhCN as unknown as Record<string, unknown>,
  'en-US': enUS as unknown as Record<string, unknown>
}

export const lang = ref<Lang>('zh-CN')

function lookup(dict: Record<string, unknown>, path: string): unknown {
  let node: unknown = dict
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node
}

export function t(path: string, params?: Record<string, string | number>): string {
  const raw = lookup(dictionaries[lang.value], path) ?? lookup(dictionaries['zh-CN'], path) ?? path
  let text = typeof raw === 'string' ? raw : String(raw)
  // 网页端字典里的 {'@'} / {'|'} 转义，避免直接显示花括号
  text = text.replace(/\{'([^']+)'\}/g, '$1')
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      text = text.split(`{${key}}`).join(String(value))
    }
  }
  return text
}

export function hasT(path: string): boolean {
  const raw = lookup(dictionaries[lang.value], path) ?? lookup(dictionaries['zh-CN'], path)
  return typeof raw === 'string'
}

export function setLang(next: Lang): void {
  lang.value = next === 'en-US' ? 'en-US' : 'zh-CN'
  document.documentElement.setAttribute('lang', lang.value)
}
