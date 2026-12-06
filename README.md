# 溫哥華 3D 駕駛練習系統 (Vancouver 3D ICBC Driving Simulator)

基於 **React + TypeScript + Three.js (React Three Fiber) + Rapier 物理引擎** 建立的 3D 溫哥華駕駛與 ICBC 路試模擬練習系統，部署於 **Cloudflare Pages**。

## 核心功能
1. **真實 3D 上下坡地形與重力物理**：還原溫哥華 Kitsilano / Broadway / Macdonald 起伏坡度；上斜不加油門會因重力自然減速甚至溜後、下斜會自然加速，車身與視角同步隨坡度俯仰。
2. **實體物理碰撞 (Rapier)**：建築物、AI 車輛、路邊泊車、交通燈柱、路燈、行道樹、TransLink 巴士站、消防栓與泊車雪糕筒均具備真實 Rapier 物理碰撞與撞擊震動/音效反饋。
3. **GTA 風格右下角小地圖與彩色路線導航**：點擊右下角小地圖或按 `Tab` 展開互動大地圖，點擊任意道路即自動計算最短路徑並於小地圖、大地圖與 3D 路面同步顯示彩色導航路線。
4. **溫哥華地址搜尋跳轉**：串接 City of Vancouver Open Data `property-addresses` API 提供即時搜尋建議，點選即可將車輛跳轉至該溫哥華實景位置。
5. **TomTom 即時車流（GitHub Secret / Cloudflare 環境自動接入）**：免介面輸入 Key，自動由 GitHub Secret `TOMTOM_API_KEY` / Cloudflare Pages Function (`/api/tomtom-flow` + 5 分鐘 Edge 快取) 同步溫哥華即時路況並換算 AI 車流密度與速度。
6. **系統設定中心**：調整轉向靈敏度、滑鼠視角靈敏度、FOV、波箱模式（自動波/手動波）、真實坡度強度、溫哥華雨天濕滑摩擦係數、座椅高低前後與左/中/右後視鏡角度。
7. **ICBC 路試即時扣分與評分表 + 四大泊車練習場**（平行、90° 倒車、L 型、7.5% 真實斜坡 Hill Park）。

## 操作快捷鍵
- `W / S` 或 `↑ / ↓`：油門 / 煞車
- `A / D` 或 `← / →`：順滑速度感應轉向
- `Q / E / H`：**左指揮燈 (`Q`) / 右指揮燈 (`E`) / 死火燈 (`H`)**
- `Z / X / C`（按住）：**三方盲點觀察 — 左盲點 (`Z`) · 望車尾 (`X`) · 右盲點 (`C`)**
- 按住滑鼠拖曳：自由望四周（鬆開自動回正）
- `Tab`：展開 / 關閉 GTA 互動導航大地圖
- `1 / 2 / 3 / 4`（或 `F / G`）：轉波 (`P/R/N/D` 或手波 `1-5`)
- `Shift`（手波模式）：離合器，`K`：死火重新著車
- `Space`：手掣 (Handbrake)，`V`：切換視角，`M`：開關後視鏡，`R`：重設位置
