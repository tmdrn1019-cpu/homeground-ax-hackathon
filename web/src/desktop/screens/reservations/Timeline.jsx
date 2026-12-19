// S28 / S29 / S36 공통 타임라인 (원본 시안 PNG 레이아웃 기준: 이용일 바, 3분할 탭, 08~20시 1시간 타임라인).
import { Button, Empty, Icon, Input, Panel } from '../../ui.jsx';
import { fmtFullDate, fmtTime, todayKst, toIso } from '../../lib/format.mjs';
import {
  TIMELINE_HOURS,
  filterTimelineVehicles,
  pad2,
  shiftDay,
  slotReservation,
} from './logic.mjs';

const TABS = [
  ['all', '전체 차량'],
  ['available', '예약 가능'],
  ['mine', '내 예약'],
];

export default function Timeline({
  day,
  onDayChange,
  tab,
  onTabChange,
  vehicles,
  reservations,
  actor,
  userMap,
  onSelectFreeSlot,
  onSelectReservation,
  onSelectVehicle,
  selectedId,
  selectedVehicleId,
  footer,
}) {
  const today = todayKst();
  const rows = filterTimelineVehicles(vehicles, reservations, day, tab, actor?.id);
  const gridCols = `190px repeat(${TIMELINE_HOURS.length}, minmax(64px, 1fr))`;

  return (
    <Panel>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* 이용일 선택 바 (원본 시안의 상단 이용일 입력 바 + 이전/다음 날 제어) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="dk-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="doc" size={18} />이용일
          </span>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              padding: '8px 14px',
              borderRadius: 12,
              background: 'rgba(225, 234, 251, 0.55)',
              border: '1px solid rgba(191, 211, 246, 0.7)',
            }}
          >
            <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--title)', letterSpacing: '-0.01em' }}>
              {fmtFullDate(toIso(day, '09:00'))}
            </span>
            <div className="dk-actions" style={{ gap: 8 }}>
              <Button variant="secondary" onClick={() => onDayChange(shiftDay(day, -1))}>이전 날</Button>
              <div style={{ width: 184 }}>
                <Input
                  type="date"
                  value={day}
                  onChange={(e) => { if (e.target.value) onDayChange(e.target.value); }}
                  aria-label="이용일 선택"
                />
              </div>
              <Button variant="secondary" onClick={() => onDayChange(shiftDay(day, 1))}>다음 날</Button>
              {day !== today && (
                <Button variant="ghost" onClick={() => onDayChange(today)}>오늘</Button>
              )}
            </div>
          </div>
        </div>

        {/* 전체 폭 3분할 탭 (전체 차량 / 예약 가능 / 내 예약) */}
        <div
          role="tablist"
          aria-label="차량 필터"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 6,
            padding: 4,
            borderRadius: 12,
            background: 'rgba(237, 241, 246, 0.85)',
          }}
        >
          {TABS.map(([v, label]) => {
            const on = tab === v;
            return (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onTabChange(v)}
                style={{
                  border: 0,
                  height: 38,
                  borderRadius: 9,
                  fontSize: 14,
                  fontWeight: on ? 700 : 500,
                  background: on ? 'var(--info-bg)' : 'transparent',
                  color: on ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  transition: 'background .15s, color .15s',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* 타임라인 본체 (가로 스크롤은 내부만) */}
        {rows.length === 0 ? (
          <Empty
            text={
              tab === 'mine'
                ? '선택한 날짜에 내 예약이 없습니다'
                : tab === 'available'
                  ? '예약 가능한 법인차량이 없습니다'
                  : '등록된 법인차량이 없습니다'
            }
          />
        ) : (
          <div className="dk-timeline">
            <div className="dk-timeline-grid" style={{ gridTemplateColumns: gridCols }}>
              <div className="dk-tl-head dk-tl-car" style={{ textAlign: 'center' }}>차량</div>
              {TIMELINE_HOURS.map((h) => (
                <div key={h} className="dk-tl-head">{pad2(h)}시</div>
              ))}

              {rows.map((v, idx) => (
                <TimelineRow
                  key={v.id}
                  vehicle={v}
                  highlighted={selectedVehicleId ? v.id === Number(selectedVehicleId) : idx === 0}
                  day={day}
                  reservations={reservations}
                  actor={actor}
                  userMap={userMap}
                  selectedId={selectedId}
                  onSelectFreeSlot={onSelectFreeSlot}
                  onSelectReservation={onSelectReservation}
                  onSelectVehicle={onSelectVehicle}
                />
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', fontSize: 13, color: 'var(--muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 12, borderRadius: 4, background: 'var(--primary)', display: 'inline-block' }} />
            내 예약
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 12, borderRadius: 4, background: 'var(--info-bg)', border: '1px solid var(--blue2)', display: 'inline-block' }} />
            타인 예약
          </span>
          <span>빈 칸의 &quot;가능&quot;을 누르면 해당 차량과 시각으로 예약 폼이 채워집니다.</span>
        </div>

        {footer}
      </div>
    </Panel>
  );
}

function TimelineRow({ vehicle, highlighted, day, reservations, actor, userMap, selectedId, onSelectFreeSlot, onSelectReservation, onSelectVehicle }) {
  const rowBg = highlighted ? 'rgba(211, 232, 255, 0.45)' : undefined;
  return (
    <>
      <button
        type="button"
        className="dk-tl-car"
        title={`${vehicle.model} · ${vehicle.plate} 선택`}
        onClick={() => onSelectVehicle?.(vehicle)}
        style={{
          border: 0,
          textAlign: 'left',
          cursor: onSelectVehicle ? 'pointer' : 'default',
          background: highlighted ? 'rgba(219, 234, 254, 0.95)' : undefined,
          color: highlighted ? 'var(--primary)' : undefined,
          fontWeight: highlighted ? 700 : 600,
        }}
      >
        {vehicle.model} {vehicle.plate}
      </button>
      {TIMELINE_HOURS.map((h) => {
        const r = slotReservation(reservations, vehicle.id, day, h);
        if (!r) {
          return (
            <div key={h} className="dk-tl-cell" style={{ background: rowBg }}>
              <button
                type="button"
                className="dk-tl-free"
                aria-label={`${vehicle.model} ${vehicle.plate} ${pad2(h)}시 가능`}
                onClick={() => onSelectFreeSlot(vehicle, day, h)}
                style={{ color: highlighted ? 'var(--primary)' : undefined, fontWeight: highlighted ? 600 : 400 }}
              >
                가능
              </button>
            </div>
          );
        }
        const isMine = r.driver === actor?.id;
        const who = userMap.get(r.driver)?.name || `직원 #${r.driver}`;
        const range = `${fmtTime(r.start)}–${fmtTime(r.stop)}`;
        const isSelected = selectedId === r.id;
        return (
          <div key={h} className="dk-tl-cell" style={{ background: rowBg }}>
            <button
              type="button"
              className={`dk-tl-busy ${isMine ? 'dk-tl-mine' : ''}`}
              title={`${who} (${range})`}
              aria-label={`${vehicle.model} ${pad2(h)}시 ${who} 예약`}
              onClick={() => onSelectReservation(r)}
              style={{
                border: isSelected ? '2px solid var(--focus)' : '0',
                width: '100%',
                height: '100%',
                minHeight: 28,
                cursor: 'pointer',
                fontSize: 'inherit',
                lineHeight: '22px',
              }}
            >
              {who}
            </button>
          </div>
        );
      })}
    </>
  );
}
