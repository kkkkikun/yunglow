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
        ...(env.VITE_STORE_HD === 'true'
          ? {
              '/tryon-worker': {
                target: 'http://127.0.0.1:8765',
              },
            }
          : {}),
      },
    },
    test: {
      environment: 'node',
    },
  }
})
