# 美術原稿資料夾（art-source）

這裡放角色的外觀設定、產圖 prompt，以及 AI 或繪師交出的原稿。遊戲不會直接讀這裡；用匯入指令檢查、去背、對齊後，成品才會進入 `packs/`。

四位入門角色 Kai、Nova、Volt、Titan 同時也是範例：想做自己的角色，複製其中一個資料夾改掉就行。

幫手（場外支援的夥伴）有自己的說明：[assists/README.md](assists/README.md)。

## 檔案說明

| 檔案 | 用途 |
| :-- | :-- |
| `GEMINI.md` | 給產圖 AI 看的工作說明 |
| `SHEETS.md` | 所有角色共用的動作圖 prompt |
| `<角色>/character.md` | 這位角色的長相、頭像與特效 prompt |
| `<角色>/raw/` | 產出的圖放這裡 |

## 使用流程

1. 在專案根目錄開啟能讀寫檔案又能產圖的 AI 工具，貼上：

   > 請閱讀 art-source/GEMINI.md，依照說明一次製作全部四位角色（kai、nova、volt、titan）的圖片，中途不用停下來問我。

2. AI 會依序完成每位角色的 7 張圖，四位共 28 張。中斷時再貼一次同一句話，它會跳過已完成的圖繼續做。
   只想做一位，就只寫那位的名字；想自己挑長相，就加一句「定裝圖先畫三張讓我選」。
3. 檢查圖片：

   ```bash
   npm run forge:import-art -- --fighter all
   ```

   檢查結果會列在畫面上，深色底的預覽圖在 `reports/art/<角色>/`。只查一位就把 `all` 換成角色名。
4. 角色已經存在於內容包時，加上 `--pack` 就會裝進遊戲（會先自動備份，可用 `npm run forge:undo` 還原）：

   ```bash
   npm run forge:import-art -- --fighter kai --pack starter
   ```

   摔技圖第 6 格（騰空平躺）的頭要在右邊。預覽裡方向反了，不用重畫，匯入時加 `--flip-throw 6`：

   ```bash
   npm run forge:import-art -- --fighter nova --flip-throw 6
   ```

如果你的 AI 只能聊天、不能寫檔，就手動複製 prompt，把下載的圖依 `GEMINI.md` 的檔名放進 `raw/`。

## 做自己的角色

1. 複製 `kai` 資料夾並改名（小寫英文、數字、底線），清空 `raw/`。
2. 改寫 `character.md`。`SHEETS.md` 不用改。
3. 建立可玩的角色：`npm run forge:new-fighter -- --id <角色> --name "<名字>" --en "<NAME>" --archetype shoto --pack my-pack`。
4. 產圖後依上面的流程匯入。

角色必須原創：不要指定現有作品、藝人或真人，也不要把真人照片放進這裡。
