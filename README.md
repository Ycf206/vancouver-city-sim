# 溫哥華城市模擬 (Vancouver City Sim)

基於 **React + TypeScript + Three.js (React Three Fiber) + Rapier 物理引擎** 建立的 1:1 溫哥華 3D 開放世界模擬遊戲（GTA 風格），可於網頁端直接遊玩，部署於 **Cloudflare Workers + Static Assets**。

## 核心特色
1. **GTA 風格開放世界（開車 ＋ 下車自由探索）**：隨時按 `F` 下車步行探索溫哥華街道、人行道、公園與橋樑，支援 `WASD` 移動、`Shift` 奔跑、`Space` 跳躍、第一／三人稱切換 (`V`)，以及步行時按 `G` 呼叫座駕至附近路面。
2. **完整保留 1:1 溫哥華靜態道路風格與高程地形**：涵蓋溫哥華市全境（17,858 條道路、52 段真實橋樑與高架橋、6,395 路口、3,762 條單車徑、431 組斑馬線、194 所學校、153,218 棟真實定向建築分塊與 1 米等高線真實坡度）。
3. **互動式 GTA 小地圖與全城導航大地圖**：按 `Tab` 展開全溫哥華大地圖，支援 BC Address Geocoder 地址搜尋、即時路線導航、瞬移傳送，並同步顯示玩家與停泊車輛位置。
4. **TomTom 即時溫哥華車流與 AI 城市生態**：透過 Cloudflare Worker `/api/tomtom-flow`（5 分鐘 Edge 快取）即時驅動城市車流密度與速度，搭配動態行人與單車騎士。
5. **未來可擴充城市系統藍圖（概念預留）**：程式碼已模組化分類，未來可逐步擴充公園互動、公共泳池、溫哥華警局 (VPD)、藥房補給與經典地標室內外系統。

## 專案架構分類
- `src/world/`：3D 城市世界（`road/` 道路風格與幾何、`environment/` 建築／交通燈／AI 車流與行人、`data/` 靜態地圖目錄與水體公園、`utils/` 投影／地形／空間索引／尋路）
- `src/player/`：載具與下車角色控制器（`PlayerController.tsx`、`PlayerAvatarMesh.tsx`）
- `src/ui/`：GTA 風格動態 HUD、全城大地圖、地址搜尋、資料清單與設定中心
- `src/store/`：`useGameStore.ts` 統一遊戲狀態管理
- `public/maps/`：整理後的靜態地圖運行資料（`manifest.json`、`roads/`、`regions/`、`buildings/`）
- `data/sources/`：原始 City of Vancouver GeoJSON 資料檔庫

## 操作快捷鍵
- **`F`**：下車自由探索 / 靠近座駕上車駕駛
- **步行探索**：`WASD` / 方向鍵移動 · `Shift` 奔跑 · `Space` 跳躍 · 滑鼠拖曳或 `Q/E` 旋轉視角 · `G` 呼叫座駕 · `V` 切換第一／三人稱
- **車輛駕駛**：支援「真實踏板 (`Shift` 油門 / `Space` 煞車 / `A·D` 轉向)」與「GTA 經典 (`W/S/A/D`)」雙模式（於系統設定切換）· `Q/E/H` 指揮燈 · `B` 手掣 · `1-4` 轉波 · `V` 切換跟車／駕駛艙／俯視
- **通用**：`Tab` 全城大地圖 · `M` 開關後視鏡（駕駛模式）· `R` 重設回起點

## 本地開發與建置
```bash
npm install
npm run dev
npm run build
```
