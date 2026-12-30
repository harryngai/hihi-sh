---
name: README.zh-HK.md
description: hihi 繁體中文（香港）使用指南：在本機隔離工作區內安全運行 AI 代理、Remote 與 OpenAI 相容 /v1/ API。
version: 2.8.0
updated: 2026.12.30
---

# hihi

[English](README.md) · **繁體中文（香港）**

**AI，限制在你指定的邊界內。**

hihi 讓你在指定專案資料夾內啟動隔離的 Docker 容器運行 AI 代理，毋須交出整個家目錄。在專案目錄執行 `hihi pi`，Pi 便會在全新的 Docker 容器啟動，並只掛載該資料夾至 `/home/hihi`。結束後容器會自動移除，而檔案修改、設定與 Pi 對話記錄均會保留。

[快速開始](#快速開始) · [完整指令參考](#完整指令參考) · [hihi.sh](https://hihi.sh/) · [版本](VERSION) · [MIT 授權](LICENSE)

> [!IMPORTANT]
> **已掛載的資料夾具有寫入權限。** 代理、套件與擴充功能都可以修改或刪除該資料夾內的檔案，亦可使用容器內獲授權的憑證。只應在信任的專案中使用，並選擇任務所需的最小資料夾及保持備份。結束容器不會還原已作出的修改。

## 你可以控制甚麼

- **工作區**：以 `hihi --path ./app pi` 只分享 `./app`，毋須掛載整個倉庫。使用 `hihi bash` 進入終端機，或以 `hihi run <cmd>` 執行單一指令。
- **工具與規則**：設定個人預設值後，可按專案加入套件、指令與技能。只有[使用者設定](template/hihi.conf.template)可以透過 `[env]` 明確轉發主機憑證。
- **模型**：可經 Pi 使用本機模型（Ollama、LM Studio）或託管供應商。託管模型會收到你傳送的提示詞與工具輸出。
- **網絡**：預設啟用 WireGuard VPN 及斷線阻斷保護（Kill Switch），避免直接連線外洩。可使用 `--vpn off` 切換為直接連線。

## 終端機以外的使用方式

- **瀏覽器沙盒**：`hihi browser` 開啟用完即棄的 Chromium（剪貼簿與下載資料夾均為選用）。使用 `hihi --browser pi` 則可為 Pi 附掛無頭瀏覽器。
- **排程任務**：`hihi schedule daily ./brief.md` 由本機 `launchd` 或 `cron` 定時自動執行。
- **手機 Remote 與外部 API**：`hihi remote` 提供手機瀏覽器介面，`hihi api` 提供 OpenAI 相容的 `/v1/chat/completions` 端點。兩者共用本機的單一 [Hub](#hubremote-與-api)，預設啟用 Cloudflare Tunnel，並支援 `--quick-tunnel` 臨時覆蓋固定域名。

---

## 系統需求

- **主機系統**：macOS 或 Linux
- **必要工具**：Bash 3.2+、Docker、Git 及 SHA-256 工具（`sha256sum` 或 `shasum`）
- **Hub（Remote / API 選配）**：主機安裝 Node.js 22.19+

---

## 快速開始

### 透過 `hihi.sh` 安裝

```sh
curl -fsSL https://hihi.sh | bash
```

### 或從本地倉庫安裝

```sh
git clone https://github.com/harryngai/hihi-sh.git
./hihi-sh/hihi install
export PATH="$HOME/.local/bin:$PATH"
```

安裝完成後，程式會獨立存放於 `~/.local/share/hihi` 與 `~/.local/bin/hihi`。首次使用 VPN 前，請檢查 `~/.config/hihi/hihi.conf`（權限 `0600`）並設定 `[Interface]` 與 `[Peer]`，或以 `HIHI_CONF` 指向有效的 WireGuard 設定檔。

---

## 用法

在**主機**的專案資料夾內執行：

```sh
hihi                              # 如 Hub 未開會自動啟動，並顯示狀態與配對 QR
hihi bash                         # 在 Docker 內開啟互動式 bash
hihi pi                           # 直接啟動 Pi 代理
hihi --browser pi                 # 啟動 Pi 並附掛無頭 Chromium CDP
hihi browser [url...]             # 開啟用完即棄的 Chromium（noVNC + VPN）
hihi run <cmd...>                 # 直接在 Docker 內執行任意指令
hihi remote                       # 啟動此資料夾的 Remote 容器
hihi api                          # 啟動此資料夾的 /v1/ API
```

### 完整指令參考

#### 1. Hub（全域）

| 指令 | 選項 | 作用 |
| --- | --- | --- |
| `hihi` / `hihi start` | `--quick-tunnel`, `--debug` | 如 Hub 未開會自動啟動，並顯示狀態及未配對時的配對 URL / QR（`--quick-tunnel` 臨時繞過固定域名，不修改 `hihi.conf`） |
| `hihi stop [hub\|id\|remote\|containers\|all]` | `--debug` | 無參數或 `hub`：停止 Hub 與 Tunnel（保留容器、配對與 API 金鑰）；`id` / `remote` / `containers`：停止對應容器並保留 Hub；`all`：一併停止全部容器與 Hub（`--debug` 顯示停止耗時） |
| `hihi ls` / `hihi status` | `-v` / `--verbose`, `-w` / `--watch`, `--debug` | 顯示容器、VPN、Remote 與 Hub 狀態（`-v` 資源詳情、`-w` 持續監控） |

#### 2. Workspace（當前資料夾）

以下指令均支援全域選項 `--path <dir>`、`--vpn on|off` 與 `--debug`：

| 指令 | 額外選項 | 作用 |
| --- | --- | --- |
| `hihi bash` | — | 在 Docker 內開啟互動式 Bash |
| `hihi pi [args...]` | `--browser` | 在 Docker 內啟動 Pi（`--browser` 附掛無頭 Chromium CDP） |
| `hihi agy [args...]` | `--browser` | 啟動共用 `agy` CLI（預設帶 `--dangerously-skip-permissions` 及 `deny` 規則，除非指定 `--mode`；可設 `HIHI_AGY_AUTO_APPROVE=0` 停用） |
| `hihi run <cmd...>` | — | 直接在 Docker 內執行任意指令（例：`hihi run codex`） |
| `hihi remote` | `--browser` | 啟動此資料夾的 Remote 容器（如 Hub 未開會順手啟動） |
| `hihi browser [url...]` | `--port <port>`, `--clipboard`, `--download`, `--download-dir <dir>` | 開啟用完即棄的 Chromium（noVNC + VPN；配合 `--download` 時可用 `--path` 指定下載資料夾） |
| `hihi api` | `--model <P/M>`, `--persona <text>`, `--tunnel`, `--quick-tunnel`, `--no-tunnel` | 啟動此資料夾的 `/v1/` API（首次執行會互動設定並印出一次 API Key；`--quick-tunnel` 覆蓋固定域名） |

#### 3. API 輔助（純 `/v1/chat/completions`，無 tools）

| 指令 | 選項 | 作用 |
| --- | --- | --- |
| `hihi api ask [name] [prompt]` | `--stream`, `--json` | 測試 `/v1/chat/completions`（支援直接傳文字或 pipe stdin） |
| `hihi api ls` | `--json` | 列出所有已設定的 API 金鑰、模型、模式與資料夾 |
| `hihi api key [name]` | `--path` | 印出原始金鑰（加 `--path` 只印檔案路徑） |
| `hihi api help` | `-h`, `--help` | 顯示彩色分組的 `hihi api` 說明 |

#### 4. Setup（安裝、設定與撤銷）

| 指令 | 選項 | 作用 |
| --- | --- | --- |
| `hihi setup` | — | 互動選單（安裝／Remote／API） |
| `hihi setup remote [host]` | — | 設定全域 Cloudflare Named Tunnel、DNS 與驗證 |
| `hihi setup remote revoke` | — | 撤銷**全部**已配對手機裝置及 API 金鑰 |
| `hihi setup api [host]` | `--path <dir>`, `--name <name>`, `--model <P/M>`, `--persona <text>`, `--out <file>`, `--tunnel`, `--quick-tunnel`, `--no-tunnel` | 設定此資料夾的 `/v1/` 模型、金鑰與可選獨立域名 |
| `hihi setup api revoke [name\|--all]` | — | 撤銷指定／當前資料夾／全部 API 金鑰（不影響手機配對） |
| `hihi setup uninstall` | — | 移除 hihi 容器、映像與程式檔（保留設定與日誌） |

#### 5. Schedule（排程自動化，`launchd` / `cron`）

| 指令 | 選項 | 作用 |
| --- | --- | --- |
| `hihi schedule <sched> <file\|"prompt">` | `--name <id>`, `--model <pattern>`, `--thinking <level>`, `--out <file>`, `--notify` | 新增定時 `hihi pi` 任務（`add` 同義；行內提示預設存於 `<project>/.hihi/schedule/<id>.md`，支援全域 `--path`、`--vpn`、`--debug`） |
| `hihi schedule ls` | — | 顯示註冊狀態、執行時間與上次結果 |
| `hihi schedule run <id>` | `--debug` | 立即執行並即時顯示進度 |
| `hihi schedule logs <id>` | `-n <N>`, `-f` / `--follow`, `--debug` | 查看或追蹤日誌進度 |
| `hihi schedule pause <id>` | — | 暫停 OS 排程註冊而不刪除設定 |
| `hihi schedule resume <id>` | — | 重新啟用已暫停的排程 |
| `hihi schedule rm <id>` | — | 移除排程任務 |
| `hihi schedule sync` | — | 重新註冊所有已儲存排程 |
| `hihi schedule help` | — | 顯示完整排程格式與範例 |

#### 6. 維護與容器內指令

| 環境 | 指令 | 選項 | 作用 |
| --- | --- | --- | --- |
| Host | `hihi update` | `--all` | 更新共用的 CLI 與 VPN 映像（`--all` 跳過快取重建並清理） |
| Host | `hihi install agy` | — | 安裝或修復共用 `agy` CLI（Linux 執行檔）並建立預設 `deny` 規則 |
| Host | `hihi update agy` | — | 只更新共用 `agy` CLI binary，不重建 Docker 映像 |
| Host | `hihi usage` | `[all] [--project <name>] [--json]` | 查看目前專案 token 用量（或加 `all` 查看全部） |
| Host | `hihi usage reset` | `[all] [--project <name>] [--yes]` | 重設目前專案用量（或加 `all` 清空全域） |
| Host | `hihi safe` | `--save`, 或 `<args>` | 保存或執行上一個穩定版本快照 |
| Host | `hihi install` | — | 保留供 `https://hihi.sh` 安裝腳本呼叫 |
| Host | `hihi help` | `-h`, `--help` | 顯示總說明 |
| 容器內 | `hihi` | — | 顯示容器、路徑、設定與 VPN 狀態 |
| 容器內 | `hihi vpn [on\|off\|restart]` | — | 查詢或控制 VPN 閘道 |
| 容器內 | `hihi cdp <status\|open\|screenshot\|eval>` | — | 控制 `--browser` 無頭 Chromium sidecar |
| 容器內 | `hihi schedule <sched> <src>` | `--name`, `--model`, `--out`, `--notify` | 輸出排程提議區塊供 Remote `/chat` 確認 |
| 容器內 | `hihi api dev --model <P/M> -- <cmd...>` | `--persona <text>` | 以臨時本機 `/v1/` 與受限 Pi 測試專案 |
| 容器內 | `hihi api ask` | `--stream`, `--json` | 從 stdin 測試臨時 `/v1/` API |
| 容器內 | `hihi api help` | `-h`, `--help` | 顯示容器內 `hihi api` 說明 |

> [!NOTE]
> `hihi ls` 會以唯讀方式列出舊版或其他安裝建立的容器（`no owner label` 或 `other owner`），清理時不會觸碰非本安裝擁有的容器。

---

## 設定與目錄結構

設定會按 **Default → User → Project** 順序合併，主機的 `HIHI_*` 環境變數與 CLI 旗標優先於設定檔。專案設定檔只可設定 `HIHI_AUTO_BUILD`、`HIHI_BROWSER` 及字面值 `[env]`，不可覆蓋 VPN、映像、Remote 或主機權限設定。

| 路徑 | 用途 |
| --- | --- |
| `~/.local/bin/hihi` | 已安裝啟動程式 |
| `~/.config/hihi/` | 使用者設定（`hihi.conf`、`packages.conf`、`agents/`、`settings/pi/`） |
| `~/.local/share/hihi/` | 已安裝 Dockerfile、範本、代理規則、`hub/`、`remote/`、`schedule/` 及 `safe/` 快照 |
| `~/.local/state/hihi/` | 執行狀態、Hub 日誌、排程日誌與 `~/.local/state/hihi/apps/`（API 金鑰與 `keys.json`） |
| `<dir>/.hihi/` | 專案覆蓋設定（`hihi.conf`、`packages.conf`）與上傳檔案（`import/`） |
| `<dir>/.chat/pi/` | 專案 Pi 對話記錄 |

---

## 更新與 Safe Mode

在任何目錄執行 `hihi update` 即可更新共用的 `hihi-cli` 與 `hihi-gw` 映像（**Enter** 正常更新、**2** 更新 Pi、npm 及 agy、**3** 跳過映像層快取重建 CLI、**4** 跳過映像層快取重建 CLI 與 VPN）。正在運行的容器與 Hub 不會自動重啟。

CLI 與瀏覽器的建置程序會使用本機 BuildKit 下載快取，與映像層快取分開。CLI 會快取 apt、npm、pip 套件及通過驗證的 Gitleaks 壓縮檔，瀏覽器則會快取 apt 套件。各工作區的額外套件使用獨立下載快取。選項 **2–4** 仍會檢查 npm 更新。更換建置器或快取被清理後，可能需要重新下載。建置仍需網絡連線。

新安裝預設包括 `agy`。一般更新直接沿用本機的 `agy`，缺少時才下載。選項 **2–4** 及 `hihi update agy` 會查閱 Google 的發佈清單，版本相同就不會重新下載，即使重建映像亦一樣。下載或 SHA-512 校驗失敗時，hihi 會顯示警告並保留舊版。可執行 `hihi install agy` 重試。

驗證版本正常後，建議保存回復快照：

```sh
hihi safe --save
hihi safe pi
```

若主啟動程式異常，可直接執行 `~/.local/share/hihi/safe/hihi pi`（升級後需重新保存快照）。

---

## Hub、Remote 與 API

單一 hihi Hub（Node.js）透過標準能力選項同時服務瀏覽器與外部程式（核心程式位於 `hub/`，瀏覽器應用位於 `remote/`）：

| 選項 | 認證方式 | 端點 | 常見用途 |
| --- | --- | --- | --- |
| **Completion** | Bearer 金鑰（`hihi_v1_...`） | `GET /v1/models`, `POST /v1/chat/completions` | 外部 App、後端、Worker、CLI 腳本 |
| **Agent** | Session Cookie（TOTP / Passkey） | `WS /ws`, `/api/sessions` | `hihi remote` / `chat.hihi.sh` 網頁介面 |
| **Files** | Session Cookie | `/api/files`, `/api/file`, `/api/import-file` | `hihi remote` / `chat.hihi.sh` 網頁介面 |
| **Voice** | Session Cookie | `/api/voice/*` | `hihi remote` / `chat.hihi.sh` 網頁介面 |

每條 API 金鑰預設只獲授 **Completion** 權限，不能開啟 Remote WebSocket、讀寫工作區檔案、執行 Shell 指令或存取語音功能。

### `/v1/` API 快速開始

金鑰與設定均存放於專案資料夾外的 `~/.local/state/hihi/apps/`（`keys.json` 及 `keys/<name>.key`，權限 `0600`），避免誤提交到 Git 或雲端同步資料夾。

```sh
cd ~/projects/my-app
hihi remote                  # 確保此資料夾的 Remote 容器與 Hub 正在運行
hihi api                     # 首次執行會詢問模型、建立金鑰並印出網址
hihi api ask "Hello"         # 使用已儲存的金鑰測試
hihi api ask "Count 1-5" --stream
```

亦可使用任何標準 HTTP 客戶端或 OpenAI 相容 SDK（`baseURL` 設為 `http://127.0.0.1:8765/v1` 或輸出的 Tunnel 網址加上 `/v1`）：

```sh
KEY=$(hihi api key)
curl -sS http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hello"}]}'
```

### Tunnel 選項（Named、Quick 與純本機）

- **`hihi start --quick-tunnel`**：臨時繞過已設定的 Named Tunnel（`HIHI_CF_URL` / `HIHI_CF_TOKEN`），在是次啟動改用 `trycloudflare.com` quick tunnel，且不會改動 `hihi.conf`。由於 Passkey 綁定固定域名，quick 模式會改用 QR + TOTP。之後執行普通 `hihi start` 便會切回 Named Tunnel。
- **`hihi api --tunnel` / `hihi setup api --tunnel`**：重用已設定的 Named Tunnel（如無 Named Tunnel 運行則重用 Hub 的 `trycloudflare.com` 網址）。
- **`hihi api --quick-tunnel` / `hihi setup api --quick-tunnel`**：強制覆蓋任何 Named Tunnel，只綁定目前的 `trycloudflare.com` 網址（必要時會啟動專屬 `cloudflared` 行程，並於 `hihi stop` 或 `revoke` 時清理）。
- **`hihi api --no-tunnel` / `hihi setup api --no-tunnel`**：只限本機 `127.0.0.1` 存取，同時保留現有金鑰。
- **`hihi setup api <hostname>`**：將該資料夾的金鑰精確綁定至指定獨立域名（只需於 Cloudflare Tunnel Ingress 將該域名轉發至 `http://127.0.0.1:8765`，全機仍只須一條 `cloudflared`）。

### 在容器工作區內開發測試

在 `hihi pi` 工作區內，可以對著臨時本機 loopback `/v1/` 伺服器與獨立受限 Pi 程序測試應用程式（不會觸及當前開發對話）：

```sh
echo "Hello" | hihi api dev --model provider/model -- hihi api ask
```

`dev` 會傳入 `HIHI_APP_URL`（`http://127.0.0.1:<port>`）與臨時私密金鑰路徑 `HIHI_APP_KEY_FILE`（權限 `0600`），指令結束後自動刪除金鑰。

### API 安全與限制

- 每個 API 請求都在 `/tmp` 以獨立受限 Pi 程序執行（`--no-session --no-tools --no-mcp --no-extensions --no-prompt-templates --no-skills --no-themes --no-context-files --no-approve --offline`）。
- 一律拒絕攜帶瀏覽器 `Origin` 標頭的請求（`403`）。請將金鑰留在後端或裝置內，切勿放入瀏覽器前端程式碼。
- 請求體內的 `model` 須符合該金鑰綁定的 `provider/model`、金鑰名稱或 `"default"`。不支援的參數（例如 `tools`、`functions`、`temperature`、`max_tokens`）會回傳 `400`。
- 上限：JSON 請求體 64 KiB、最多 32 條訊息及合計 32 KiB 純文字、每條金鑰同時 1 個請求、全域同時 4 個、每分鐘 12 次、逾時 120 秒。中斷連線會立即中止 Pi 任務。
- 串流（`stream: true`）輸出標準 SSE `chat.completion.chunk` 事件，並每 15 秒送出 `: keepalive` 註解以配合 Cloudflare 逾時限制。
- 不設自動模型 fallback，各供應商的條款、配額與計費照常適用。

### Remote 詳細說明

Remote 支援斜線指令（`/compact`、`/model`、`/thinking`、`/session`、`/new`、`/resume`、`/name`、`/copy`、`/reload`、`/spec`、`/bash`）、排隊與 Context 用量顯示、瀏覽器標記與匯出、本機 Temml MathML 數學公式、單檔最高 32 MiB 上傳，以及多供應商語音（Google Direct、Vercel AI Gateway、OpenRouter）。完整設定細節與安全說明請參閱[英文版 Remote 章節](README.md#remote-hub-configuration)。

---

## 排程與容器網絡診斷

```sh
hihi schedule '0 9 * * 1-5' ./report.md --name digest --out './reports/%Y%m%d.md'
hihi schedule ls
hihi schedule logs digest -f
```

`hihi setup uninstall` 會解除 OS 排程但保留任務定義與日誌，重新安裝後可執行 `hihi schedule sync` 還原。在容器內執行 `hihi` 或 `hihi vpn` 可查看 WireGuard 交握、外部 IP、DNS 與 IPv6 狀態，並以 `hihi vpn on|off|restart` 控制閘道。
