import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'speech-worker': resolve('src/main/speech-worker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          overlay: resolve('src/preload/overlay.ts')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          notch: resolve('src/renderer/notch.html'),
          notification: resolve('src/renderer/notification.html'),
          overlay: resolve('src/renderer/overlay.html'),
          pill: resolve('src/renderer/pill.html'),
          sidebar: resolve('src/renderer/sidebar.html'),
          spotlight: resolve('src/renderer/spotlight.html')
        }
      }
    },
    plugins: [tailwindcss(), react()]
  }
})
