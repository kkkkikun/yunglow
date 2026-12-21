declare const process: { env: Record<string, string | undefined> }

import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const port = env.VITE_API_PORT || '8000'
  if (!/^\d{1,5}$/.test(port)) throw new Error('VITE_API_PORT 必须为端口号')
  const host = '127.0.0.1:' + port
  const origin = 'http://' + host
  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api': {
          target: origin,
          configure(proxy) {
            proxy.on('proxyReq', (proxyRequest, request) => {
              proxyRequest.setHeader('Host', host)
              if (request.headers.origin) {
                proxyRequest.setHeader('Origin', origin)
              }
            })
          },
        },
        '/tryon-worker': {
          target: 'http://127.0.0.1:8765',
          configure(proxy) {
            proxy.on('proxyReq', (proxyRequest) => {
              // 浏览器不得自带令牌；仅由开发服务器环境注入到本机工作进程。
              proxyRequest.removeHeader('x-yunglow-worker-token')
              const token = process.env.YUNGLOW_TRYON_WORKER_TOKEN
              if (token) proxyRequest.setHeader('X-Yunglow-Worker-Token', token)
            })
          },
        },
      },
    },
    test: {
      environment: 'node',
    },
  }
})
