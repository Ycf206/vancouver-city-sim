# 溫哥華 3D 駕駛練習系統 (Vancouver 3D ICBC Driving Simulator)

基於 **React + TypeScript + Three.js (React Three Fiber) + Rapier 物理引擎** 建立的 3D 溫哥華駕駛與 ICBC 路試模擬練習系統。

## 核心功能
1. **TomTom 即時車流 / 擁擠度模擬**：支援填入免費 TomTom Traffic Flow API v4 Key 或使用溫哥華早晚高峰模擬器，自動換算 AI 車輛密度與車速，並遵守交通燈、STOP 標誌與行人禮讓規則。
2. **WASD 操控 + 滑鼠自由視角 / 盲點檢查**：支援按住滑鼠拖曳自由望前後左右，以及 `Q`（左盲點）、`E`（右盲點）、`X`（望車尾）快捷鍵，並接入 ICBC 觀察評分系統。
3. **溫哥華 OpenData v2.1 + OSM 實景街道生成**：
   - 內建溫哥華 Kitsilano（W Broadway & Macdonald / W 10th 綠色單車徑 / W 8th 單行道 / W 12th 內街泊車）預置實景街區。
   - 支援「標準 JSON 道路測試器」模式驗證動態 Canvas 貼圖 UV（雙黃線 `#F5B041`、溫哥華 3m/6m 白色虛線、綠色單車徑）、路口退縮多邊形防 Z-fighting 及斑馬線/停車線獨立貼花層。
   - 已串接 8 組 City of Vancouver Open Data API 與 OpenStreetMap Overpass API，可一鍵即時抓取實景街區（具 12 小時本地快取保護配額）。
4. **轉波操作、座椅高低前後與左/中/右即時倒後鏡**：支援自動波 (`P/R/N/D`) 與手動波 (`1-5/R/N` + `Shift` 離合器與死火模擬)、駕駛座椅高度/前後微調，以及三組即時渲染可調角度後視鏡。
5. **ICBC 路試即時扣分與評分表**：完整對應官方 ICBC Road Test Evaluation Form（Left Turn / Right Turn / Road Position / Vehicle Handling，95 分上限、Dangerous Action `DA`、Violation `V` 及重考等候表）。
6. **ICBC 泊車練習場**：平行泊車 (Parallel)、90° 倒車入庫 (Reverse)、L 型窄巷泊車 (L-Shape)、上斜泊車 (Hill Park)，具車身四角碰撞盒角度、路邊距離 (cm) 與壓線即時計算。
7. **行人與單車徑邏輯**：行人依行人燈過斑馬線（未讓行人觸發 DA）、單車沿綠色單車徑行駛（測試 BC 1 米安全距離與右轉盲點觀察）。

## 本地啟動
```bash
npm install
npm run dev
```

## 操作快捷鍵
- `W / S` 或 `↑ / ↓`：油門 / 煞車
- `A / D` 或 `← / →`：轉向
- 按住滑鼠拖曳：自由望四周（鬆開自動回正）
- `Q / E / X`：左盲點 / 右盲點 / 望車尾
- `Z / C / H`：左指揮燈 / 右指揮燈 / 死火燈
- `1 / 2 / 3 / 4`（或 `F / G`）：轉波 (`P/R/N/D` 或手波 `1-5`)
- `Shift`（手波模式）：離合器，`K`：死火重新著車
- `Space`：手掣 (Handbrake)
- `V`：切換駕駛艙 / 車尾 / 俯視視角，`M`：開關後視鏡，`R`：重設位置
