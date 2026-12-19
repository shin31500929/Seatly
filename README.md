# Seatly

タリーズコーヒー店舗向けの座席利用・離席管理システム。

## 1. 要件整理
- 本システムは「予約」ではなく「入店後の席利用管理」。
- 入口認証: 店内QR + 店舗Wi-Fi接続中 + 店舗ごとの受付時間内（GPSは実装しない）。
- 座席状態：空席/利用中/離席中（緑/赤/黄）。
- 利用上限2時間、離席上限30分、通知（10分前/5分前/終了）。
- 利用終了時：席解放、スタンプ付与、履歴保存。
  - スタンプは利用者が自分で終了したとき・店員が解放したときに付与。利用2時間・離席30分の上限による自動解放では付与しない。
- ロール：お客さま（USER）/店舗アカウント（STORE、1店舗に1つ）。
- Socket.IOでリアルタイム更新。

## 2. 機能一覧
- 認証: JWTログイン（利用者・店員・管理者で別々のログイン画面）、利用者はフルネーム＋生年月日で新規登録・ログイン（パスワードなし）。店舗アカウントはログインID＋パスワード（店員画面・管理画面のどちらにも同じアカウントで入る）。登録せずに使える「ゲスト」モードあり（席は使えるがスタンプは付かない）
- 入店認証: 店内QR（店舗Wi-Fiの接続元IPと受付時間で制限）
- 座席管理: 店舗別レイアウト、座席選択、状態更新
- セッション管理: 利用開始/離席/復帰/終了/強制解放
- 通知: 利用時間・離席時間の期限通知（10分前/5分前/終了/自動解放）。Socket.IOで本人の画面へすぐ届け、DBにも保存して後から取得可能
- スタンプ: レア度付きランダム付与、重複可、取得履歴
- 履歴: 利用履歴保存/参照
- 店員ダッシュボード: 混雑率、離席数、超過数
- 管理画面（自分の店舗だけ）: 座席モニター・強制解放、店舗名の変更、座席の追加・編集・削除・配置、席QR、入店設定、店舗Wi-Fi、パスワード変更

## 3. 非機能要件
- 保守性: Frontend/Backend分離、Prisma採用
- 拡張性: 認証方式ストラテジ設計、DB移行容易なORM層
- セキュリティ: Helmet/CORS/RateLimit/JWT/RBAC/入力検証
- 可用性: Socket.IOで即時更新
- 運用性: Docker Compose、GitHub Flow

## 4. システム構成図
```text
[Smartphone Web(React/Vite)]
   ├─ HTTPS REST -> [Express API]
   └─ WebSocket -> [Socket.IO]
                         │
                         └─ [Prisma] -> [SQLite (将来PostgreSQL)]
```

## 5. アーキテクチャ設計
- Frontend: React + TypeScript + React Router
- Backend: Express + Prisma + JWT + Socket.IO
- Domainルール: `backend/src/domain/sessionRules.ts`
- Entry認証拡張点: `backend/src/entryAuth.ts`

## 6. ディレクトリ構成
```text
.
├─ backend/
│  ├─ prisma/
│  │  ├─ schema.prisma
│  │  └─ seed.ts
│  └─ src/
│     ├─ app.ts
│     ├─ server.ts
│     ├─ auth.ts
│     ├─ entryAuth.ts
│     ├─ notifyScheduler.ts
│     ├─ socket.ts
│     └─ domain/sessionRules.ts
├─ frontend/
│  └─ src/
│     ├─ App.tsx
│     ├─ main.tsx
│     └─ index.css
└─ docker-compose.yml
```

## 7. ER図
```text
User 1---* Session *---1 Seat *---1 Store
User 1---* UsageHistory
User 1---* StampAcquisition *---1 StampDesign
User 1---* Notification
User(STORE) 0..1---1 Store 1---* WifiNetwork
```

## 8. テーブル設計
主要テーブル:
- `User(loginId, passwordHash, role, storeId)`（お客さまは nameKey + birthDate。STORE は storeId がユニーク＝1店舗1アカウント。loginId の列名は email のまま）
- `Store(name, layoutJson, entryOpenTime, entryCloseTime)`
- `WifiNetwork(storeId, name, addresses)`
- `Seat(storeId, code, type, state, x, y)`
- `Session(userId, seatId, state, peopleCount, gender, entryMethod, notified*)`
- `UsageHistory(sessionId, forced, startedAt, endedAt)`
- `StampDesign(rarity, weight, seasonTag)`
- `StampAcquisition(userId, stampId, acquiredAt)`
- `Notification(userId, kind, message)`

## 9. API設計
- `POST /api/auth/guest`（ゲストとして利用。名前・生年月日なしの一時的な利用者を作りトークンを返す。ゲストの利用ではスタンプを付与せず、管理者のアカウント一覧にも出ない）
- `POST /api/auth/register`（利用者の新規登録 `{ name, birthDate }`。作成されるのは常に一般利用者。同じ名前・生年月日は409 `Already registered`。名前は空白・全角半角の違いを吸収して照合）
- `POST /api/auth/customer-login`（利用者のログイン `{ name, birthDate }`。不一致は401 `Invalid customer credentials`）
- `POST /api/auth/login`（`{ loginId, password, portal: 'staff' | 'admin' }`。店舗アカウントのみ。トークンはログインした画面用で、`staff` のトークンでは管理画面のAPIは使えない）
- `POST /api/auth/store-signup`（`{ storeName, loginId, password }`。店舗と店舗アカウントを同時に作り、管理画面にログインした状態で返す。ID重複は 409 `ID already used`）
- `GET /api/stores`
- `GET /api/stores/:storeId/seats`
- `GET /api/sessions/current`（自分の利用中セッションと制限時間）
- `POST /api/sessions/start`
- `POST /api/sessions/:id/leave`
- `POST /api/sessions/:id/return`
- `POST /api/sessions/:id/end`
- 座席モニター（店員画面・管理画面のどちらのトークンでも使える。ログイン中の店舗だけ）
  - `GET /api/staff/seats`（店舗と、席ごとの利用中セッション・人数・制限時間。利用者名は出さない）
  - `POST /api/staff/sessions/:id/force-end`（ほかの店舗のセッションは 404）
  - `GET /api/staff/dashboard`
- 管理画面（管理画面でログインしたトークンだけ。ログイン中の店舗だけ）
  - `GET /api/admin/store` / `PATCH /api/admin/store`（店舗名）/ `DELETE /api/admin/store`（自分の店舗を削除。席・Wi-Fi・店舗アカウントも消え、利用履歴とスタンプは残る。利用中・離席中の席があれば 409 `Store has seats in use`）/ `PUT /api/admin/account/password`（`{ currentPassword, newPassword }`）
  - `GET /api/admin/seats` / `POST /api/admin/seats` / `PATCH /api/admin/seats/:seatId` / `DELETE /api/admin/seats/:seatId`（削除は空席のときだけ。席を消しても利用履歴は残る）
  - `PUT /api/admin/store/layout`（配置図）/ `GET /api/admin/store/seat-qr`（席QR）
  - `GET/PUT /api/admin/store/entry-settings`（受付時間・この店舗のWi-Fi・この端末の接続元IP）
  - 座席を変更すると Socket.IO で `store:layout-changed` を送り、利用者・店員の座席マップが読み直される
- `GET /api/stamps/me`
- `GET /api/history/me`
- `GET /api/notifications/me`
- Socket.IO: 接続時に `auth: { token }`（JWT）を渡すと本人用ルームに入り、期限通知が `notification` イベントで即時に届く（座席の更新はトークンなしでも全員に配信）
- プッシュ通知（Web Push）: `GET /api/push/public-key`（VAPID公開鍵）/ `POST /api/push/subscriptions`（この端末を通知先に登録。`PushSubscription.toJSON()` をそのまま送る）/ `POST /api/push/subscriptions/status`（`{ endpoint }` がログイン中の人の通知先か）/ `DELETE /api/push/subscriptions`（`{ endpoint }`）

### スマホへのプッシュ通知
- 期限の通知（利用終了・離席終了の10分前と5分前）と自動解放・店員による解放を、画面を閉じていても端末の通知で届ける。画面を開いているときは今まで通り画面内にも出る。
- お客さまの座席画面の「📱 スマホに通知」から端末ごとにオン/オフする。ログアウトするとその端末には届かなくなる。
- 使える条件: https（または localhost）で開いていること。iPhone/iPad は iOS 16.4 以降で、Safari の「ホーム画面に追加」から開いたときだけ（Safari のタブのままでは使えない）。Android の Chrome、PC の Chrome/Edge/Safari/Firefox はそのままで使える。
- サーバーの設定: `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`（`mailto:` かhttpsのURL）。鍵は `npx web-push generate-vapid-keys` で作る。開発中に未設定なら最初の起動時に作って `backend/.vapid-keys.json` に保存する（本番では未設定だと送信しない）。鍵を変えると、登録済みの端末には届かなくなる（各自オンにし直し）。
- 宛先はブラウザのプッシュサービス（Google・Apple・Mozilla・Microsoft）のURLだけ受け付ける。もう使えない宛先（404/410）は自動で削除する。
- Service Worker は `frontend/public/sw.js`、アプリ情報は `frontend/public/manifest.webmanifest`。

### 入店QRトークン
- 形式: `store:<storeId>:<HMAC-SHA256署名>`（`ENTRY_QR_SECRET` で署名）
- 利用開始時、署名と `storeId` の一致を検証。別店舗のトークンや署名なしの `store:` は拒否。
- ローカル開発では `npm run prisma:seed` が入店URL（`?entry=<token>`）を出力するので、それを開くと入店済みになる。

### 利用時間の延長
- `POST /api/sessions/:id/extend`。残り10分以下（`extendWindowMinutes`）になったら、着席中（離席中は不可）に1時間（`extensionMinutes`）延長できる。1回まで（`maxExtensions`）。設定は `backend/src/config.ts`。
- 延長時も店舗Wi-Fiからの接続をサーバーで確認する（`Not on store Wi-Fi` で403）。店舗Wi-Fiの確認は「席の確保」と「延長」のときだけ行う。
- 残り10分の通知は、Wi-Fi接続の有無に関係なく「延長する場合は、Wi-Fiに接続し、延長ボタンを押してください」と案内する（延長できる人のみ）。
- 延長すると残り10分・5分・終了の通知がもう一度届く。自動解放は延長後の終了時刻で行う。

### 入店条件（店舗ごと）
利用開始（`POST /api/sessions/start`）は次をすべて満たすときだけ成功する。失敗時は 403 と理由を返す。
1. 正しい店内QRトークン（`Entry authentication failed`）。`entryMethod` は `QR` のみ受け付け、`WIFI`/`GPS` は拒否。
2. 店舗の受付時間内（`Outside entry hours`）。`Store.entryOpenTime`/`entryCloseTime`（`HH:MM`、`STORE_TIMEZONE` 既定 `Asia/Tokyo`）。未設定なら終日。終了が開始より前なら日付をまたぐ営業として扱う。
3. 店舗Wi-Fiからの接続（`Not on store Wi-Fi`）。その店舗の管理画面で登録した店舗Wi-Fi（`WifiNetwork`: 店舗ごと、名前 + 接続元IP/CIDR）のどれかに接続元IPが含まれるか。Wi-Fiが1つもない店舗は全員拒否（`Store Wi-Fi not configured`）。
   - ブラウザからはWi-Fi名（SSID）を取得できないため、店舗回線のグローバルIP（固定IP）で判定する。IPv6を使う回線はIPv6プレフィックスも登録する。
   - リバースプロキシ/ロードバランサの背後で動かす場合は `TRUST_PROXY`（例 `1`）を設定する。設定しないと全員がプロキシのIPに見える。
- 管理画面「Wi-Fi」でWi-Fiを登録・編集（そのWi-Fiにつないだ端末から「この端末の接続元IPを追加」で登録できる）。登録したWi-Fiはすべてその店舗で使う。
- seed は開発用Wi-Fi「開発用（localhost/LAN）」（127.0.0.1, ::1, 10/8, 172.16/12, 192.168/16）をデモ店舗に登録する。
- API: `GET/POST /api/admin/wifi`、`PATCH/DELETE /api/admin/wifi/:id`（ログイン中の店舗のWi-Fiだけ）、`PUT /api/admin/store/entry-settings`（`{ entryOpenTime, entryCloseTime }`）。

## 10. 権限設計
- USER: 自席利用操作、履歴/スタンプ閲覧
- STORE（店舗アカウント）: 1店舗に1つ。店舗名をラベルにして、店舗と同時に作る（管理画面のログインページの「店舗アカウントを作成」）。扱えるのは自分の店舗だけ
  - 店員画面でログイン: 座席モニター・強制解放
  - 管理画面でログイン: 座席モニター・強制解放 + 店舗/座席/席QR/入店設定/Wi-Fi/パスワード変更
- 店舗を削除すると、その店舗アカウントも消える
- アカウントは毎回DBの現在の値で判定する

## 11. 画面一覧
- ログイン画面は役割ごとに分かれている
  - 利用者: `/login`（新規登録もここ）
  - 店員画面: `/staff/login`（店舗アカウント）
  - 管理画面: `/admin/login`（同じ店舗アカウント。店舗アカウントの新規作成もここ）
  - 未ログインで `/staff/...` や `/admin/...` を開くと、それぞれのログイン画面へ案内する
  - 開けるのはログインした画面だけ。店員画面でログインした端末で管理画面を開くと、管理画面のログインを求める
- 利用者: ログイン/新規登録、ホーム、スタンプ、履歴
- 店員画面: 座席モニター（リアルタイム座席マップ・残り時間・強制解放）のみ。表示するのはログイン中の店舗だけ（店舗の選択はない）
- 管理画面: 座席モニター（強制解放）、店舗・座席（店舗名・配置編集・パスワード変更）、席QR印刷、入店設定、Wi-Fi。ログイン中の店舗だけ

## 12. 画面遷移図
```text
ホーム -> 店舗/座席確認 -> 利用開始 -> 利用中 -> 離席/復帰 -> 利用終了
ホーム -> スタンプ
ホーム -> 履歴
```

## 13. 状態遷移図
```text
Seat: VACANT -> IN_USE -> AWAY -> IN_USE -> VACANT
Session: ACTIVE <-> AWAY -> ENDED/FORCE_ENDED
```

## 14. ワイヤーフレーム
```text
[Home]
+----------------+
| 店舗名 混雑率   |
| [C-01 赤] ...  |
| [デモログイン]  |
+----------------+
```

## 15. UIデザイン案
- カフェ調（背景: ベージュ、アクセント: ブラウン）
- モバイル優先、カードUI
- 状態色: 緑/赤/黄

## 16. Docker構成
- `frontend` (Vite dev server)
- `backend` (Express + Prisma)
- SQLiteはbackend内ボリューム永続化

## 17. Gitブランチ戦略
- GitHub Flow
- `main` から `feature/*` を切ってPR
- CI通過後に `main` へマージ
- CI: `.github/workflows/ci.yml`（backend: 型チェック+テスト / frontend: lint+ビルド）

## 18. コミット単位
1. scaffold(frontend/backend)
2. feat(schema/api/socket/rbac)
3. feat(ui/screens)
4. test(domain rules)
5. chore(docker/docs)

## 19. 実装ロードマップ
1. 基盤（認証/店舗/座席）
2. セッション管理（開始/離席/終了）
3. 通知と店員監視
4. スタンプと履歴
5. 管理者機能拡張

## 20. データベース初期データ
`backend/prisma/seed.ts`:
- お客さま（山田 花子）と店舗アカウント（shibuya）
- サンプル店舗1件
- 座席4席（カウンター/ソファ）
- スタンプ7種（ノーマル3・レア2・ウルトラレア2、確率は seed.ts の weight。seed を再実行すると既存DBにも追加・確率更新される）

## 21. テスト方針
- 単体: 時間通知・状態遷移ルール
- API: 認証、RBAC、セッション開始/終了
- E2E（将来）: モバイル動線

## 22. 実装コード
- Backend API: `backend/src/app.ts`
- 通知スケジューラ: `backend/src/notifyScheduler.ts`
- プッシュ通知: `backend/src/push.ts`, `frontend/src/push.ts`
- Socket.IO: `backend/src/socket.ts`
- Frontend UI: `frontend/src/App.tsx`

## 23. デプロイ手順
1. `docker compose up --build`
2. `docker compose exec backend npm run prisma:push`
3. `docker compose exec backend npm run prisma:seed`
4. Frontend: `http://localhost:5173`（店員画面は `/staff/login`、管理画面は `/admin/login`）
5. Backend: `http://localhost:3001`

---

## ローカル開発
```bash
cd backend
cp .env.example .env
npm install
npm run prisma:generate
npm run prisma:push
npm run prisma:seed
npm run dev

# 別ターミナル
cd frontend
npm install
npm run dev
```

### iPhoneでプッシュ通知を試す（https が必要）
iPhone のプッシュ通知は https でしか使えないため、LAN の `http://192.168.x.x:5173` では試せない。[cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) の無料トンネルで https のアドレスを作る。
```bash
brew install cloudflared            # 初回のみ
cd backend && npm run dev           # ターミナル1
cd frontend && VITE_API_URL= npm run dev   # ターミナル2（APIを開発サーバー経由にする）
cloudflared tunnel --url http://localhost:5173   # ターミナル3。表示された https://xxxx.trycloudflare.com を使う
```
iPhone の Safari でその https のアドレスを開き、共有ボタン →「ホーム画面に追加」→ ホーム画面の Seatly を開いてログイン →「通知をオンにする」。席のQRも同じアドレスで開いた管理画面（`/admin/qr`）から印刷・表示する。

### デモアカウント
- 利用者: 山田 花子 / 1990-01-01（フルネーム＋生年月日）
- 店舗アカウント（タリーズ渋谷店）: ID `shibuya` / パスワード `password123`（店員画面・管理画面のどちらにも入れる）
