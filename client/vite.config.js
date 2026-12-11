import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false, // don't ship source maps to the public CDN
    assetsDir: 'assets', // hashed files -> cached long-term by CloudFront
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // split heavy vendor libs so app changes don't bust their cache
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('recharts') || id.includes('d3-')) return 'charts'
          if (id.includes('react-router')) return 'router'
          if (id.includes('react')) return 'react'
          return 'vendor'
        },
      },
    },
  },
})
