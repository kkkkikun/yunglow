declare const process: { env: Record<string, string | undefined> }

import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            proxyRequest.setHeader('Host', '127.0.0.1:8000')
            if (request.headers.origin) {
              proxyRequest.setHeader('Origin', 'http://127.0.0.1:8000')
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
})
