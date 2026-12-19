import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 開発サーバーは /api と /socket.io をバックエンドへ中継する。
// VITE_API_URL を空にして起動すると画面とAPIが同じアドレスになり、https のトンネル（cloudflared など）
// 1本でスマホから試せる（iPhone のプッシュ通知は https が必要）。
// 開発サーバー（npm run dev）はファイルを1つずつ配るので、トンネル越しだと最初の表示に時間がかかる。
// スマホで試すときは npm run phone（ビルドしてから配る）の方が速い。
const backend = process.env.API_PROXY_TARGET ?? 'http://localhost:3001'
const allowedHosts = ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.app']
const proxy = {
  '/api': backend,
  '/socket.io': { target: backend, ws: true },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { allowedHosts, proxy },
  // `npm run phone` 用。本番と同じくまとめて圧縮した画面を配るので、トンネル越しでも開くのが速い。
  preview: { port: 5173, allowedHosts, proxy },
})
