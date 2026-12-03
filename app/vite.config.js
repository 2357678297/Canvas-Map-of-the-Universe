import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const apiTarget = process.env.VITE_API_TARGET || 'http://localhost:3001'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: {
      '/api':      { target: apiTarget, changeOrigin: true },
      '/auth':     { target: apiTarget, changeOrigin: true },
      '/crypto':   { target: apiTarget, changeOrigin: true },
      '/api-keys': { target: apiTarget, changeOrigin: true },
      '/health':   { target: apiTarget, changeOrigin: true },
      '/admin-config.html': { target: apiTarget, changeOrigin: true },
      '/admin-pay.html':    { target: apiTarget, changeOrigin: true },
      '/qrcodes':           { target: apiTarget, changeOrigin: true },
    }
  },
  build: { outDir: './dist', emptyOutDir: true }
})
