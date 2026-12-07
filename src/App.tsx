import React, { useEffect } from 'react';
import { Scene3D } from './components/Scene3D';
import { DrivingHUD } from './components/ui/DrivingHUD';
import { MapLoadingOverlay } from './components/ui/MapLoadingOverlay';
import { TrafficDataPanel } from './components/ui/TrafficDataPanel';
import { ParkingHUD } from './components/ui/ParkingHUD';
import { ICBCReportModal } from './components/ui/ICBCReportModal';
import { SettingsModal } from './components/ui/SettingsModal';
import { WorldMapModal } from './components/ui/WorldMapModal';
import { useSimStore } from './store/useSimStore';

export const App: React.FC = () => {
  const loadPointGreyDefaultMap = useSimStore((s) => s.loadPointGreyDefaultMap);

  // Automatically load the compiled 1:1 full City of Vancouver map with full-screen loading overlay!
  useEffect(() => {
    loadPointGreyDefaultMap();
  }, [loadPointGreyDefaultMap]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-slate-950 select-none">
      <Scene3D />
      <DrivingHUD />
      <ParkingHUD />
      <TrafficDataPanel />
      <SettingsModal />
      <WorldMapModal />
      <ICBCReportModal />
      <MapLoadingOverlay />
    </main>
  );
};

export default App;
