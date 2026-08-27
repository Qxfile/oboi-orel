import { defineConfig } from 'vite'

export default defineConfig({
  // relative base: works at domain root AND at GitHub Pages subpath /<repo>/
  base: './',
  server: { host: true, open: true },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three'
          if (id.includes('node_modules/gsap')) return 'gsap'
          return undefined
        },
      },
    },
  },
})
