<script setup lang="ts">
import { t } from '../i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { PluginManifest } from '../env.d'

const props = defineProps<{ plugin: PluginManifest }>()
const message = ref('')
const iframeRef = ref<HTMLIFrameElement | null>(null)
let source = ''
let styleCss = ''
let replaceCss = ''
let replaceJs = ''
let removeListener: (() => void) | null = null

const BOOTSTRAP = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font-family:inherit;color:#e8eaed;font-size:13px}
</style></head><body><div id="root" class="mc-plugin-scope"></div><script>
const id = '__PLUGIN_ID__';
const ALLOWED = __ALLOWED_VARS__;
const VARS = {};
let __seq = 0;
const varsProxy = new Proxy({}, {
  get(_t, key) { return (typeof key === 'string' && ALLOWED.includes(key)) ? (VARS[key] ?? null) : null; },
  has(_t, key) { return typeof key === 'string' && ALLOWED.includes(key) && VARS[key] != null; }
});
function post(type, payload){ parent.postMessage({ pluginId: id, type, payload }, '*'); }
function injectScopedCss(css) {
  if (!css) return;
  const s = document.createElement('style');
  s.setAttribute('data-plugin', id);
  s.textContent = css.replace(/(^|\\})\\s*([^{}]+)\\{/g, (_, pre, sel) =>
    pre + sel.split(',').map(x => '.mc-plugin-scope ' + x.trim()).join(', ') + ' {');
  document.head.appendChild(s);
}
async function loadModule(code) {
  const blob = new Blob([code], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  const mod = await import(url);
  URL.revokeObjectURL(url);
  return mod;
}
window.addEventListener('message', async (ev) => {
  const d = ev.data;
  if (!d || d.id !== id) return;
  if (d.type === 'plugin:boot') {
    try {
      injectScopedCss(d.styleCss);
      injectScopedCss(d.replaceCss);
      const mod = await loadModule(d.source);
      const api = {
        vars: varsProxy,
        requestVars: (names) => post('vars:request', names),
        toast: (text) => post('toast', String(text)),
        storage: {
          get: (targetId, dllName) => new Promise((resolve) => {
            const reqId = ++__seq;
            const h = (e) => { if (e.data?.type === 'plugin:data-result' && e.data.id === id && e.data.seq === reqId) { window.removeEventListener('message', h); resolve(e.data.payload); } };
            window.addEventListener('message', h);
            post('data:get', { targetId: targetId || id, dllName, seq: reqId });
          }),
          set: (value, targetId, dllName) => post('data:set', { value, targetId: targetId || id, dllName })
        },
        parseExternalUrls: (urls) => new Promise((resolve) => {
          const reqId = ++__seq;
          const h = (e) => { if (e.data?.type === 'plugin:external-urls-result' && e.data.id === id && e.data.seq === reqId) { window.removeEventListener('message', h); resolve(e.data.payload); } };
          window.addEventListener('message', h);
          post('external:urls', { urls, seq: reqId });
        }),
        callNative: (method, args) => post('native:call', { method, args }),
        requestSensitive: (capability) => new Promise((resolve) => {
          const h = (e) => { if (e.data?.type === 'plugin:sensitive-result' && e.data.id === id) { window.removeEventListener('message', h); resolve(e.data.payload); } };
          window.addEventListener('message', h); post('sensitive', capability);
        })
      };
      const mount = mod.mount || (mod.default && mod.default.mount);
      if (typeof mount === 'function') await mount(document.getElementById('root'), api);
      else document.getElementById('root').textContent = '__PLUGIN_NO_ENTRY__';
      if (d.replaceJs) {
        const rep = await loadModule(d.replaceJs);
        if (typeof rep.mount === 'function') await rep.mount(document.getElementById('root'), api);
      }
      post('ready', null);
    } catch (e) { post('error', String(e)); }
  } else if (d.type === 'plugin:vars-result') {
    Object.assign(VARS, d.payload || {});
    post('vars-applied', null);
  }
});
post('iframe-ready', null);
<\/script></body></html>`

const srcdoc = computed(() =>
  BOOTSTRAP
    .replace('__PLUGIN_ID__', props.plugin.id)
    .replace('__ALLOWED_VARS__', JSON.stringify(props.plugin.render?.vars ?? []))
    .replace('__PLUGIN_NO_ENTRY__', t('desktop.pluginNoEntry'))
)

function boot() {
  iframeRef.value?.contentWindow?.postMessage(
    {
      type: 'plugin:boot',
      id: props.plugin.id,
      source,
      styleCss,
      replaceCss,
      replaceJs
    },
    '*'
  )
}

onMounted(async () => {
  const handler = async (ev: MessageEvent) => {
    const data = ev.data
    if (!data || data.pluginId !== props.plugin.id) return
    if (data.type === 'iframe-ready') {
      boot()
    } else if (data.type === 'toast') {
      message.value = String(data.payload ?? '')
    } else if (data.type === 'error') {
      message.value = t('desktop.pluginLoadFailed', { msg: String(data.payload ?? '') })
    } else if (data.type === 'vars:request') {
      const names = Array.isArray(data.payload) ? data.payload.map(String) : []
      const values = await window.modernChat.pluginRenderVars(props.plugin.id, names)
      iframeRef.value?.contentWindow?.postMessage(
        { type: 'plugin:vars-result', id: props.plugin.id, payload: values },
        '*'
      )
      message.value = t('desktop.pluginVars', { vars: JSON.stringify(values) })
    } else if (data.type === 'data:get') {
      const { targetId, dllName, seq } = data.payload ?? {}
      const res = await window.modernChat.pluginDataGet(targetId || props.plugin.id, props.plugin.id, dllName)
      iframeRef.value?.contentWindow?.postMessage(
        { type: 'plugin:data-result', id: props.plugin.id, seq, payload: res.status === 200 ? res.data : res.error },
        '*'
      )
      if (res.status === 401) message.value = res.error ?? t('desktop.pluginDenied')
    } else if (data.type === 'data:set') {
      const { value, targetId, dllName } = data.payload ?? {}
      const res = await window.modernChat.pluginDataSet(targetId || props.plugin.id, props.plugin.id, JSON.stringify(value), dllName)
      if (res.status === 401) message.value = res.error ?? t('desktop.pluginDenied')
    } else if (data.type === 'external:urls') {
      const { urls, seq } = data.payload ?? {}
      const allowed = await window.modernChat.pluginConfirmExternalUrls(props.plugin.id, urls || [])
      iframeRef.value?.contentWindow?.postMessage(
        { type: 'plugin:external-urls-result', id: props.plugin.id, seq, payload: allowed },
        '*'
      )
      if (!allowed) message.value = t('desktop.pluginExternalDenied')
    } else if (data.type === 'native:call') {
      const { method, args } = data.payload ?? {}
      const result = await window.modernChat.pluginNativeCall(
        props.plugin.id,
        String(method ?? ''),
        JSON.stringify(args ?? {})
      )
      message.value = result
    } else if (data.type === 'sensitive') {
      const allowed = await window.modernChat.pluginConfirmSensitive(
        props.plugin.id,
        String(data.payload ?? t('desktop.sensitiveData'))
      )
      iframeRef.value?.contentWindow?.postMessage(
        { type: 'plugin:sensitive-result', id: props.plugin.id, payload: allowed },
        '*'
      )
      if (!allowed) message.value = t('desktop.pluginSensitiveDenied')
    }
  }
  window.addEventListener('message', handler)
  removeListener = () => window.removeEventListener('message', handler)

  const [js, css, rcss, rjs] = await Promise.all([
    window.modernChat.pluginFrontendSource(props.plugin.id),
    window.modernChat.pluginAssetSource(props.plugin.id, 'style'),
    window.modernChat.pluginAssetSource(props.plugin.id, 'replaceCss'),
    window.modernChat.pluginAssetSource(props.plugin.id, 'replaceJs')
  ])
  source = js
  styleCss = css
  replaceCss = rcss
  replaceJs = rjs
  if (!source && !rjs) {
    message.value = t('desktop.pluginNoEntry')
    return
  }
  boot()
})

onUnmounted(() => removeListener?.())
</script>

<template>
  <div class="plugin-host" :class="`plugin-host--${plugin.id}`">
    <iframe
      ref="iframeRef"
      class="plugin-host__frame"
      sandbox="allow-scripts"
      :srcdoc="srcdoc"
    ></iframe>
    <p v-if="message" class="plugin-host__msg">{{ message }}</p>
  </div>
</template>

<style scoped>
.plugin-host {
  border: 1px solid var(--mc-hairline);
  border-radius: 8px;
  background: var(--td-bg-color-secondarycontainer);
  overflow: hidden;
}

.plugin-host__frame {
  width: 100%;
  min-height: 120px;
  border: 0;
  display: block;
}

.plugin-host__msg {
  margin: 0;
  padding: 8px 12px;
  border-top: 1px solid var(--mc-hairline);
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
</style>
