import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// El panel se compila a .atril/admin y lo sirve el mismo Worker.
// Con `pnpm dev:admin` corre Vite con recarga en caliente y reenvía la API al Worker local.
export default defineConfig({
  root: 'src/admin',
  plugins: [vue()],
  // En un sitio, `atril` apunta esto a su extensions/panel.ts.
  resolve: { alias: { 'atril-site-panel': new URL('./src/admin/no-extensions.ts', import.meta.url).pathname } },
  build: { outDir: '../../.atril/admin', emptyOutDir: true },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/media': 'http://localhost:8787',
    },
  },
})
