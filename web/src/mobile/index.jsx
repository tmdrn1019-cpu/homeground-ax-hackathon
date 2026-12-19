import React from 'react';
import './styles.css';
import { SCREEN_IDS, useMobileController } from './hooks/useMobileController.js';
import { BottomBar, MobileHeader } from './components/Layout.jsx';
import { PhotoZoomModal } from './components/Visuals.jsx';
import { ScreenS01, ScreenS02, ScreenS03, ScreenS04, ScreenS47 } from './screens/HomeAndVehicleScreens.jsx';
import {
  ScreenS05,
  ScreenS06,
  ScreenS07,
  ScreenS08,
  ScreenS09,
  ScreenS54,
} from './screens/ReservationScreens.jsx';
import {
  ScreenS10,
  ScreenS11,
  ScreenS12,
  ScreenS13,
  ScreenS14,
  ScreenS23,
  ScreenS24,
  ScreenS53,
} from './screens/TripStartScreens.jsx';
import {
  ScreenS15,
  ScreenS16,
  ScreenS17,
  ScreenS18,
  ScreenS42,
  ScreenS43,
  ScreenS44,
  ScreenS52,
  ScreenS55,
  ScreenS56,
} from './screens/TripRunAndEndScreens.jsx';
import {
  ScreenS19,
  ScreenS20,
  ScreenS21,
  ScreenS22,
  ScreenS45,
  ScreenS46,
  ScreenS57,
} from './screens/PersonalExpenseScreens.jsx';

export { SCREEN_IDS } from './hooks/useMobileController.js';
export { createMockApi } from './mock/mockAdapter.js';

const SCREEN_MAP = {
  S01: ScreenS01,
  S02: ScreenS02,
  S03: ScreenS03,
  S04: ScreenS04,
  S05: ScreenS05,
  S06: ScreenS06,
  S07: ScreenS07,
  S08: ScreenS08,
  S09: ScreenS09,
  S10: ScreenS10,
  S11: ScreenS11,
  S12: ScreenS12,
  S13: ScreenS13,
  S14: ScreenS14,
  S15: ScreenS15,
  S16: ScreenS16,
  S17: ScreenS17,
  S18: ScreenS18,
  S19: ScreenS19,
  S20: ScreenS20,
  S21: ScreenS21,
  S22: ScreenS22,
  S23: ScreenS23,
  S24: ScreenS24,
  S42: ScreenS42,
  S43: ScreenS43,
  S44: ScreenS44,
  S45: ScreenS45,
  S46: ScreenS46,
  S47: ScreenS47,
  S52: ScreenS52,
  S53: ScreenS53,
  S54: ScreenS54,
  S55: ScreenS55,
  S56: ScreenS56,
  S57: ScreenS57,
};

function ScreenRenderer({ screenId, c }) {
  const renderFn = SCREEN_MAP[screenId] || ScreenS02;
  const view = renderFn({ c });

  return (
    <>
      <main className="m-main" key={screenId} data-screen={screenId}>
        {view.content}
      </main>
      <BottomBar activeTab={c.activeTab} onTabChange={c.handleTabChange} cta={view.cta} />
    </>
  );
}

export default function MobileApp({ api, actor, navigate }) {
  const setActor = arguments[0]?.setActor;
  const c = useMobileController({ api, actor, navigate, setActor });

  return (
    <div
      className={`m-shell ${c.keyboardOpen ? 'm-shell--keyboard' : ''}`}
      data-screen-id={c.screen}
      data-total-screens={SCREEN_IDS.length}
    >
      <MobileHeader
        actor={c.screen === 'S01' ? null : c.actor}
        hasMaintenanceAlert={c.maintenanceAlerts.length > 0}
        onOpenActor={() => c.go('S01')}
        onOpenAlerts={() => c.go('S47', { returnTo: c.screen })}
        onGoHome={() => c.go('S02')}
      />

      {c.toast && (
        <div className="m-toast" role="status" aria-live="polite">
          <span>{c.toast}</span>
        </div>
      )}

      <ScreenRenderer key={c.screen} screenId={c.screen} c={c} />

      <PhotoZoomModal
        open={Boolean(c.zoomModal)}
        title={c.zoomModal?.title}
        imageUrl={c.zoomModal?.imageUrl}
        fallbackNode={c.zoomModal?.fallbackNode}
        onClose={() => c.setZoomModal(null)}
      />
    </div>
  );
}
