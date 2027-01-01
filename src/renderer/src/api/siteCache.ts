// 站点配置全应用共享，避免每个会话/消息组件重复请求 /api/site
import { api, type SiteConfig } from './index'

let promise: Promise<SiteConfig> | null = null

export function getSiteOnce(): Promise<SiteConfig> {
  if (!promise) {
    promise = api.getSite().catch(
      () => ({ name: 'ModernChat', mediaDomains: [] } as unknown as SiteConfig)
    )
  }
  return promise
}
