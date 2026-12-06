import React from 'react';
import { Scene3D } from './components/Scene3D';
import { DrivingHUD } from './components/ui/DrivingHUD';
import { TrafficDataPanel } from './components/ui/TrafficDataPanel';
import { ParkingHUD } from './components/ui/ParkingHUD';
import { ICBCReportModal } from './components/ui/ICBCReportModal';
import { SettingsModal } from './components/ui/SettingsModal';
import { WorldMapModal } from './components/ui/WorldMapModal';

export const App: React.FC = () => {
  return (
    <main className="relative w-screen h-screen overflow-hidden bg-slate-950 select-none">
      <Scene3D />
      <DrivingHUD />
      <ParkingHUD />
      <TrafficDataPanel />
      <SettingsModal />
      <WorldMapModal />
      <ICBCReportModal />
    </main>
  );
};

export default App;
