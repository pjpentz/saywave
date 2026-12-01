import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    // electron-store is ESM-only and imports Electron with `import electron from 'electron'`.
    // Leaving it external makes Electron's packaged CommonJS loader reject the `electron:` URL
    // before main can initialize. Bundle it into the main-process output instead.
    plugins: [externalizeDepsPlugin({ exclude: ['electron-store'] })],
    resolve: {
      alias: {
        '@common': resolve('src/common')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@common': resolve('src/common')
      }
    }
  },
  renderer: {
    // Bind the development renderer only to IPv4 loopback so Electron receives a
    // consistently reachable URL on hosts where `localhost` resolves to IPv6 first.
    server: {
      host: '127.0.0.1'
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer'),
        '@common': resolve('src/common')
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          main: resolve('src/renderer/index.html'),
          overlay: resolve('src/renderer/overlay.html'),
          editor: resolve('src/renderer/editor.html'),
          onboarding: resolve('src/renderer/onboarding.html'),
          menuBarHint: resolve('src/renderer/menu-bar-hint.html'),
          insertNudge: resolve('src/renderer/insert-nudge.html')
        }
      }
    },
    css: {
      postcss: '.'
    }
  }
})
