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
      },
    },
  },
  test: {
    environment: 'node',
  },
})
