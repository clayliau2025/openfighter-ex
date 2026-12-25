# OpenFighter EX — AI Provider 與金鑰設定手冊 (`SETUP_AI_PROVIDERS.md`)

本手冊整理了 `OpenFighter EX` 在影像、語音、音樂、影片與部署 5 大能力上支援的所有供應商選項、免費零金鑰替代方案、預估花費與安全規範。**所有 API Key 皆為選配**——即使完全不填入任何金鑰，仍可使用免費或本機工具完成角色與場地製作。

---

## 1. 快速對照總表（含免費方案與申請入口）

| 能力類別 | Provider 選項 | 免費層／零金鑰替代 | 需信用卡？ | 官方申請入口 | `.env.local` 環境變數 |
|---|---|---|---|---|---|
| **生圖 / 概念圖 / 精靈表** | `agent-native` | 當前 AI 代理內建生圖工具（免填 Key） | 視平台 | 透過支援原生生圖之代理執行 | *(無)* |
| | `gemini` | 有免費額度層級 | 視區域 | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |
| | `openai` | 無長期免費 API 額度 | 是 | https://platform.openai.com/api-keys | `OPENAI_API_KEY` |
| | `fal` | 少量試用額度 | 視活動 | https://fal.ai/dashboard/keys | `FAL_KEY` |
| | `comfyui-local` | **100% 免費本機離線** | 否 | https://github.com/comfyanonymous/ComfyUI | *(無)* |
| | `manual` | **100% 免費**（手繪或外部軟體匯入 PNG） | 否 | *(無)* | *(無)* |
| **語音（TTS / 錄音）** | `edge-tts` | **100% 免費零金鑰 CLI** | 否 | https://github.com/rany2/edge-tts | *(無)* |
| | `recording` | **100% 免費**（手機錄 `.m4a` 自動母帶化） | 否 | 內建 `npm run forge:voice --master` | *(無)* |
| | `gemini-tts` | 有免費額度層級 | 視區域 | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |
| | `openai-tts` | 按量計費 | 是 | https://platform.openai.com/api-keys | `OPENAI_API_KEY` |
| | `elevenlabs` | 每月有限免費字數 | 否 | https://elevenlabs.io/app/settings/api-keys | `ELEVENLABS_API_KEY` |
| **音樂（BGM）** | `builtin-cc0` | **100% 免費 MIT / CC0 內建合成** | 否 | *(無)* | *(無)* |
| | `lyria` | 依平台方案 | 視區域 | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |
| | `suno-import` / `udio-import` | 僅限匯入已具備授權之 MP3 | 視方案 | 詳見第 5 節授權警示 | *(無)* |
| | `custom-mp3` | **100% 免費**（自備 CC0 / 原創 MP3） | 否 | *(無)* | *(無)* |
| **宣傳影片（Video）** | `ffmpeg-capture` | **100% 免費本機錄製與剪輯** | 否 | https://ffmpeg.org/ | *(無)* |
| | `gemini-veo` | 按秒計費 | 是 | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |
| | `sora` | 按量計費 | 是 | https://platform.openai.com/api-keys | `OPENAI_API_KEY` |
| | `fal-video` | 按秒計費 | 是 | https://fal.ai/dashboard/keys | `FAL_KEY` |
| **部署（Deploy）** | `cf-public` | **Cloudflare 免費方案**（公開） | 否 | https://dash.cloudflare.com/ | `CLOUDFLARE_API_TOKEN` |
| | `gh-pages-public` | **GitHub Pages 免費**（公開 Repo） | 否 | https://pages.github.com/ | *(使用 GitHub Actions)* |

---

## 2. 每製作 1 位完整角色之預估花費區間

以「1 張概念圖＋1 張選角立繪＋2 張動作精靈表（base/specials）＋2 張 8 格特效／動作圖＋2 段短語音」估算：

| 路線 | 影像與特效 | 語音配音 | 行銷海報與預告片 | 預估總花費（USD / 角色） |
|---|---:|---:|---:|---:|
| **零成本路線**（`manual` / `comfyui-local` + `edge-tts` 或手機錄音 + `ffmpeg-capture`） | `$0` | `$0` | `$0` | **`$0.00`** |
| **代理原生＋免費配音**（`agent-native` + `edge-tts` + `ffmpeg-capture`） | 內含於代理訂閱 | `$0` | `$0` | **`$0.00` 額外 API 費** |
| **Gemini 混合路線**（`gemini` + `gemini-tts` + `ffmpeg-capture`） | 約 `$0.15 – $0.45` | 約 `$0.00 – $0.02` | `$0` | **約 `$0.15 – $0.47`** |
| **OpenAI / Fal 混合路線** | 約 `$0.25 – $0.80` | 約 `$0.01 – $0.05` | `$0` | **約 `$0.26 – $0.85`** |
| **選配 AI 電影級短片**（追加 1–2 段 5s AI 影片） | — | — | 約 `$0.50 – $2.50` | 視影片秒數而定 |

> 實際價格以各供應商官方最新費率為準；建議開發初期預設使用 `ffmpeg-capture` 與 `edge-tts`，定案後再視需求開啟付費 Provider。

---

## 3. `.env.local` 設定範例與安全警告

執行 `npm run setup` 會自動由 `.env.example` 建立 `.env.local`（已被 `.gitignore` 排除）。手動建立範例如下：

```bash
cp .env.example .env.local
```

```dotenv
# 僅需填入您實際使用的金鑰，其餘保留空白即可
GEMINI_API_KEY=
OPENAI_API_KEY=
FAL_KEY=
ELEVENLABS_API_KEY=
CLOUDFLARE_API_TOKEN=
```

> **重要安全警告**
> - **絕對不要**將真實 API Key 或密碼貼進 AI 對話視窗。
> - **絕對不要**將 `.env.local`、`raw-photos/` 或私人內容包 `commit` 進公開 Git 儲存庫。
> - 每次提交前可執行 `npm run validate:privacy` 確認無敏感資訊外洩。

---

## 4. `npm run doctor` 健檢與常見錯誤排解

```bash
npm run doctor
```

| 症狀 / 錯誤碼 | 常見原因 | 解決方式 |
|---|---|---|
| `Pillow (PIL) not installed` | 系統 `python3` 缺少 Pillow | 執行 `pip3 install Pillow` |
| `ffmpeg not found` | 尚未安裝 `ffmpeg` | macOS：`brew install ffmpeg`；Ubuntu：`sudo apt install ffmpeg`；Windows：`winget install Gyan.FFmpeg` |
| `401 Unauthorized` | API Key 貼錯、含空白或已撤銷 | 檢查 `.env.local` 是否有多餘引號／換行，並重新發行金鑰 |
| `403 Forbidden` | 帳戶未開通對應 API 或地區限制 | 前往供應商主控台啟用計費／模型權限 |
| `429 / 503 Quota Exceeded` | 觸發免費層每分鐘請求限制或暫時過載 | 稍候 30–60 秒重試，或改用 `agent-native` / `edge-tts` / `manual` |
| `Cloudflare deploy 失敗` | 尚未登入 Wrangler 或 Token 權限不足 | 執行 `npx wrangler login`，或確認 Token 具備 Workers 編輯權 |

---

## 5. 授權與著作權提醒

1. **引擎與示範包授權**：`OpenFighter EX` 引擎採 **MIT License**，示範包（`packs/starter/`）與美術原稿（`art-source/`）採 **CC0 1.0**，詳見 `NOTICE.md`；使用者自行製作或透過第三方 AI 生成之私人素材，其著作權與合規責任歸使用者自行負責。
2. **音樂生成服務授權警示**：部分 AI 音樂服務（例如 **Suno 免費方案**）禁止將生成曲目用於商業用途或未標註授權之公開 MIT 散佈。公開發行遊戲時，請優先使用 `builtin-cc0` 或確認可公開散佈之 CC0 / MIT / 已購買商用授權的音樂檔案。
3. **字型與素材**：公開 Pack 僅允許使用 SIL OFL / Apache-2.0 / MIT 字型與 100% 原創或 CC0 資產，並於每次發佈前執行 `npm run validate:ip`。
