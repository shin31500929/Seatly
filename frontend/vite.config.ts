import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 開発サーバーは /api と /socket.io をバックエンドへ中継する。
// VITE_API_URL を空にして起動すると画面とAPIが同じアドレスになり、https のトンネル（cloudflared など）
// 1本でスマホから試せる（iPhone のプッシュ通知は https が必要）。
const backend = process.env.API_PROXY_TARGET ?? 'http://localhost:3001'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.app'],
    proxy: {
      '/api': backend,
      '/socket.io': { target: backend, ws: true },
    },
  },
})
