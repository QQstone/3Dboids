import { defineConfig } from 'vite'

export default defineConfig({
  base: '/3Dboids/', 
  build: {
    outDir: 'dist',
  },
  server: {
    port: 5173, 
    open: true, 
  },
  resolve: {
    alias: {
      '@': '/src', 
    },
  },
})