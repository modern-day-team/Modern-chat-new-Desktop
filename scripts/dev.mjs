import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'vite'
import electron from 'electron'

// 先编译主进程与预加载脚本，保证 npm run dev 一步可用
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.node.json'], {
  stdio: 'inherit'
})

const server = await createServer({
  server: { port: 5173 }
})
await server.listen()

const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/'
console.log(`[Modern Chat] Electron 加载开发地址：${url}`)

const env = { ...process.env, VITE_DEV_SERVER_URL: url }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electron, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env
})

child.on('exit', (code) => {
  server.close()
  process.exit(code ?? 0)
})
