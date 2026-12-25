# 類似專案比較

查詢日期：2026-12-25。星數與更新日期會變動。這裡只整理設計方向，目前沒有使用下列專案的程式碼或素材。

## 結論

- 搜尋到的專案多半要安裝 Godot、Unreal 等工具，或自行編譯。我們的特色是**用瀏覽器就能玩、用 JSON 和圖片做角色、AI 工具能照流程協助製作**。
- 最值得補上的三件事：**單檔分享角色包**、**看得見的招式編輯器**、**連線對戰**。
- 多數程式語言不同，不能直接搬進來。能考慮直接使用的是連線套件 NetplayJS。

## 專案

| 專案 | 星數 | 技術 | 授權 | 值得參考 | 能否引用 |
| :-- | --: | :-- | :-- | :-- | :-- |
| [Ikemen GO](https://github.com/ikemen-engine/Ikemen-GO) | 1746 | Go | 引擎 MIT，附帶介面素材為 CC | 相容大量既有角色，社群因此龐大 | 程式可以，但語言不同；網路上流傳的角色多半不能用 |
| [Night Sky Engine](https://github.com/WistfulHopes/NightSkyEngine) | 349 | Unreal / C++ | MIT | 有碰撞框編輯器、連線對戰、完整教學網站 | 程式可以，但語言不同 |
| [Sakuga Engine](https://github.com/NoisyChain/Sakuga-Engine) | 268 | Godot / C# | MIT | 不寫程式做角色、架勢切換、內建連線 | 程式可以，但語言不同；素材要另外確認 |
| [Castagne](https://github.com/panthavma/castagne) | 157 | Godot | 以 MPL 2.0 為主 | 在引擎裡直接改招式、馬上試 | 只參考概念 |
| [OpenKumite](https://github.com/openkumite/openkumite) | 61 | Rust | MIT | 一個檔案就是一個遊戲，瀏覽器也能玩 | 只參考單檔的概念；它主要用來執行商業遊戲 |
| [OpenFight](https://github.com/nonameentername/openfight) | 46 | C++ | LGPL 3.0 | 招式指令寫在資料檔，可以自訂 | 只參考概念；示範角色的圖取自商業遊戲，不能使用 |

### 連線對戰套件

| 套件 | 星數 | 授權 | 狀態 | 評估 |
| :-- | --: | :-- | :-- | :-- |
| [NetplayJS](https://github.com/rameshvarun/netplayjs) | 575 | ISC | 最後更新 2024-10 | 瀏覽器用，授權可直接使用；配對要靠外部伺服器 |
| [GGPO](https://github.com/pond3r/ggpo) | 3636 | MIT | 最後更新 2024-06 | 這種連線技術的代表作，C++，適合當設計依據 |
| [Telegraph](https://github.com/thomasboyt/telegraph) | 28 | MIT | 已封存 | GGPO 的 TypeScript 版，適合參考，不建議依賴 |

## 可以做的改進

1. **單檔分享角色包**：把內容包匯出成一個檔案，朋友匯入就能玩。匯入時要檢查內容，並警告含有程式碼的包。
2. **看得見的招式編輯器**：在訓練模式顯示攻擊範圍，直接調整速度、距離、傷害，再存回 `fighter.json`。
3. **自訂招式指令**：目前每個招式欄位的指令是固定的，改成可以在 `fighter.json` 指定。
4. **連線對戰**：引擎已具備基礎。實測 36 種對戰組合、存檔再重播 2160 次，結果完全一致；每次存檔平均 0.26 毫秒，遠低於一個遊戲影格的 20.8 毫秒。還缺配對、網路延遲處理與介面。

## 打擊手感比較

讀過 Night Sky、Sakuga、Castagne 與 Ikemen GO 的原始碼，沒有實際遊玩。我們已有命中停頓、反擊加長停頓、方向性鏡頭推動、瞬間放大、震動、慢動作、撞牆與彈地。值得補強的是：

- **每招單獨設定停頓、震動與火花**：已完成，見 [HIT_FEEL.md](HIT_FEEL.md)。
- **反擊停頓依攻擊輕重拉開差距**：已完成。Night Sky 依攻擊等級加 0、2、4、8 影格；我們輕、中、重各加 1、3、5 tick。
- **更多受擊反應與姿勢**。Night Sky 有 17 種受擊反應，我們的命中效果有 6 種，入門角色只有 1 張受擊圖。

## 引用規則

- MIT、ISC：可以使用程式碼，必須保留原作者的版權與授權聲明，並寫進 `NOTICE.md`。
- MPL、LGPL、GPL：不把程式碼複製進來，只參考概念。
- 角色、圖片、聲音要另外確認來源，不能只看專案的授權。
