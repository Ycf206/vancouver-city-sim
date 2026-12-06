import { ParkingBayDef } from '../types/map';

export const PARKING_BAYS: ParkingBayDef[] = [
  {
    id: 'bay_parallel',
    type: 'parallel',
    title: '平行泊車 (Parallel Park)',
    subtitle: 'ICBC 必考項目：兩車之間路邊平行泊車，距路邊 ≤ 30cm',
    instructions: [
      '1. 先與前車平排對齊，開右指揮燈 (E) 並做 360° 觀察 (Z/X/C 或拖曳滑鼠)',
      '2. 轉 R 波慢慢倒車，當車尾對齊後向右打盡方向盤',
      '3. 車身呈 45° 角後回正，進入車位再向左打方向盤擺直',
      '4. 保持與路邊石 (Curb) 距離 ≤ 30cm，角度偏差 ≤ 8°，轉 P 波拉手掣',
    ],
    center: { x: 10, z: 0 },
    rotationY: 0, // facing North (-Z)
    width: 2.55,
    length: 6.4,
    curbSide: 'right',
    spawn: { x: 6.6, z: -5.6, rotationY: 0 },
    obstacles: [
      // Front parked car (North of bay)
      { kind: 'car', x: 10, z: -6.3, rotationY: 0, width: 1.9, length: 4.5, height: 1.45, color: '#3b82f6' },
      // Rear parked car (South of bay)
      { kind: 'car', x: 10, z: 6.4, rotationY: 0, width: 1.9, length: 4.5, height: 1.45, color: '#64748b' },
      // Raised Vancouver curb on right side (x = 11.45)
      { kind: 'curb_block', x: 12.2, z: 0, rotationY: 0, width: 1.8, length: 24, height: 0.18, color: '#94a3b8' },
      // Practice safety cones on outer edge
      { kind: 'cone', x: 11.1, z: -3.4, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
      { kind: 'cone', x: 11.1, z: 3.4, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
    ],
  },
  {
    id: 'bay_reverse',
    type: 'reverse',
    title: '倒車入庫 (90° Reverse Park)',
    subtitle: '商場 / ICBC 考場標準 90° 倒車入格，不壓白線',
    instructions: [
      '1. 向前行駛至車位前方約 1.5 個車位位置，留意左右鏡與盲點',
      '2. 轉 R 波並觀察後視鏡與車尾 (X)，向右倒車切入白色車位框',
      '3. 調整方向盤保持車身置中，確保四隻車輪均在白線內',
      '4. 車尾靠近擋車石 (Wheel Stop) 後停定，轉 P 波拉手掣',
    ],
    center: { x: -16, z: -14 },
    rotationY: 0, // parked car faces South or North; bay accepts 0 or PI
    width: 2.85,
    length: 5.6,
    curbSide: 'rear',
    spawn: { x: -11.5, z: -5.5, rotationY: Math.PI / 2 }, // facing West along aisle
    obstacles: [
      // Left neighbor car
      { kind: 'car', x: -19.2, z: -14, rotationY: 0, width: 1.9, length: 4.5, height: 1.45, color: '#ef4444' },
      // Right neighbor car
      { kind: 'car', x: -12.8, z: -14, rotationY: 0, width: 1.9, length: 4.5, height: 1.45, color: '#e2e8f0' },
      // Rear concrete wheel-stop / curb wall
      { kind: 'curb_block', x: -16, z: -17.3, rotationY: 0, width: 10, length: 0.7, height: 0.25, color: '#cbd5e1' },
      // Guide cones
      { kind: 'cone', x: -17.5, z: -11.1, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
      { kind: 'cone', x: -14.5, z: -11.1, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
    ],
  },
  {
    id: 'bay_l_shape',
    type: 'l_shape',
    title: 'L 型窄巷泊車 (L-Shape Park)',
    subtitle: '窄路 L 型轉角入位測試，考驗轉向半徑與防擦碰技巧',
    instructions: [
      '1. 沿 L 型入口通道慢速行駛，切勿擦碰兩側雪糕筒及圍牆',
      '2. 觀察內側後視鏡，預留足夠迴轉空間後左轉切入目標車格',
      '3. 可使用 R 波微調車身角度至與框線平行（偏差 ≤ 8°）',
      '4. 完整停入綠框內並轉 P 波即過關',
    ],
    center: { x: -20, z: 22 },
    rotationY: Math.PI / 2, // oriented East-West inside the L pocket
    width: 2.9,
    length: 5.8,
    spawn: { x: -8, z: 10, rotationY: Math.PI }, // approaching Southward into L corridor
    obstacles: [
      // Outer East wall of L-corridor
      { kind: 'wall', x: -4.2, z: 16, rotationY: 0, width: 0.6, length: 18, height: 1.2, color: '#475569' },
      // Outer South wall of L-corridor
      { kind: 'wall', x: -14, z: 25.4, rotationY: 0, width: 20, length: 0.6, height: 1.2, color: '#475569' },
      // Inner corner wall (creates the L shape!)
      { kind: 'wall', x: -12.2, z: 13, rotationY: 0, width: 0.6, length: 10, height: 1.2, color: '#475569' },
      { kind: 'wall', x: -18, z: 18.2, rotationY: 0, width: 12, length: 0.6, height: 1.2, color: '#475569' },
      // Rear stop wall of L bay
      { kind: 'wall', x: -24.2, z: 22, rotationY: 0, width: 0.6, length: 7.4, height: 1.2, color: '#475569' },
      // Corner marker cones
      { kind: 'cone', x: -12.2, z: 18.2, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
      { kind: 'cone', x: -5.0, z: 24.4, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
    ],
  },
  {
    id: 'bay_hill',
    type: 'hill',
    title: '斜坡泊車 (ICBC Hill Park - Uphill w/ Curb)',
    subtitle: '溫哥華上斜路邊泊車：距路邊 ≤ 30cm + 前輪向左扭離路邊 (Away from Curb)',
    instructions: [
      '1. 開右指揮燈 (E)，駛上真實 7.5% 上斜坡道並停靠右側路邊 ≤ 30cm 內',
      '2. 上斜有路邊石 (Uphill with Curb)：按住 A 將前輪向左扭離路邊！',
      '3. 轉入 P 波並拉緊手掣 (Space)，確保溜車時前輪會頂住路邊石',
      '4. 系統會即時檢查你的前輪轉向角度與手掣狀態',
    ],
    center: { x: 24, z: 18 },
    rotationY: 0,
    width: 2.6,
    length: 6.2,
    curbSide: 'right',
    hillDirection: 'uphill',
    spawn: { x: 20.5, z: 27, rotationY: 0 },
    obstacles: [
      { kind: 'curb_block', x: 26.2, z: 18, rotationY: 0, width: 1.8, length: 22, height: 0.2, color: '#94a3b8' },
      { kind: 'cone', x: 25.1, z: 14.5, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
      { kind: 'cone', x: 25.1, z: 21.5, rotationY: 0, width: 0.35, length: 0.35, height: 0.65 },
    ],
  },
];
