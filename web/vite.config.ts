// @ts-nocheck
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'

const certificateDirectory = path.resolve(process.cwd(), '.local-https')
const certificateKey = path.join(certificateDirectory, 'server.key')
const certificateFile = path.join(certificateDirectory, 'server.crt')
const https =
  fs.existsSync(certificateKey) && fs.existsSync(certificateFile)
    ? { key: fs.readFileSync(certificateKey), cert: fs.readFileSync(certificateFile) }
    : undefined

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    https,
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
    },
  },
  test: {
    environment: 'node',
  },
})
