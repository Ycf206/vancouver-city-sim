import React, { useEffect } from 'react';
import { Scene3D } from './world/Scene3D';
import { GameHUD } from './ui/GameHUD';
import { MapLoadingOverlay } from './ui/MapLoadingOverlay';
import { TrafficDataPanel } from './ui/TrafficDataPanel';
import { SettingsModal } from './ui/SettingsModal';
import { WorldMapModal } from './ui/WorldMapModal';
import { PhoneModal } from './ui/PhoneModal';
import { BackpackModal } from './ui/BackpackModal';
import { CompassTicketModal } from './ui/CompassTicketModal';
import { SkyTrainModal } from './ui/SkyTrainModal';
import { useGameStore } from './store/useGameStore';

export const App: React.FC = () => {
  const loadVancouverCityMap = useGameStore((s) => s.loadVancouverCityMap);

  useEffect(() => {
    loadVancouverCityMap();
  }, [loadVancouverCityMap]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-slate-950 select-none">
      <Scene3D />
      <GameHUD />
      <PhoneModal />
      <BackpackModal />
      <CompassTicketModal />
      <SkyTrainModal />
      <TrafficDataPanel />
      <SettingsModal />
      <WorldMapModal />
      <MapLoadingOverlay />
    </main>
  );
};

export default App;
