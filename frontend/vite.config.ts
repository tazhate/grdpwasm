import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The built SPA is emitted into ../static so the existing Go proxy
// (`proxy -static static`) serves it alongside the make-generated main.wasm and
// wasm_exec.js. Those are NOT produced by Vite, so we must not wipe the output
// directory: emptyOutDir is false.
//
// `base: './'` makes the bundle's asset URLs relative, so the page works no
// matter what path the proxy serves it from.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: '../static',
    emptyOutDir: false,
    assetsDir: 'assets',
  },
  server: {
    port: 5173,
    // Dev convenience: run `make serve` (Go proxy on :8080) alongside
    // `npm run dev`, and these paths are forwarded to it so the WASM client and
    // the RDP WebSocket work with Vite hot-reload.
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/main.wasm': 'http://localhost:8080',
      '/wasm_exec.js': 'http://localhost:8080',
    },
  },
})
