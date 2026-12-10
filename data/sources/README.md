# Archived Raw GeoJSON Sources (City of Vancouver Open Data)

本目錄存放建置 `public/maps/` 靜態運行地圖所使用的原始 City of Vancouver GeoJSON 資料檔。

| 檔案名稱 | 幾何類型 | 筆數 (Features) | 大小 | Git 追蹤狀態 | 編譯輸出目標 |
|---|---|---:|---:|---|---|
| `BuildingFootprint.geojson` | Polygon | 154,124 | 116.4 MB | 本地保留 (`.gitignore`) | `public/maps/buildings/{gx}_{gz}.json` (137 tiles, 153,218 棟) |
| `TrafficSpeedLimitSegment.geojson` | LineString | 3,157 | 850.2 KB | 已追蹤 | 合併寫入 `public/maps/roads/vancouver-city.json` |
| `TrafficTurnRestriction.geojson` | Point | 927 | 519.4 KB | 已追蹤 | `public/maps/roads/vancouver-turn-restrictions.json` 與主檔路口限制 |
| `TrafficCrosswalk.geojson` | Point | 432 | 73.2 KB | 已追蹤 | 合併寫入 `public/maps/roads/vancouver-city.json` (431 組市內斑馬線) |

## 重新編譯指令

```bash
node scripts/buildVancouverCityData.mjs
```

編譯時亦會自動結合 City of Vancouver Open Data v2.1 API（`public-streets`、`non-city-streets`、`traffic-signals`、`bikeways`、`one-way-streets`、`sidewalk-condition-rating`、`schools`、`elevation-contour-lines-1-metre-contours`）與 OpenStreetMap Overpass API（真實行車線數與橋樑/高架橋驗證）。
