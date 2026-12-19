// S39·S48·S49·S40·S50·S51 원본 시안 공통 UI 조각 (ops 전용)
import { Icon } from '../../ui.jsx';

export function VehicleHeaderCard({ vehicle, fallbackTitle = '전체 법인차량', fallbackSub = '선택된 기간 기준', tagText }) {
  const title = vehicle ? vehicle.model : fallbackTitle;
  const sub = vehicle ? vehicle.plate : fallbackSub;
  const tag = tagText ?? (vehicle ? (vehicle.owner == null ? '법인차량' : '개인차량') : '전체');
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '12px 16px',
        borderRadius: 12,
        background: 'rgba(225, 234, 251, 0.55)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <div
          aria-hidden="true"
          style={{
            width: 56,
            height: 40,
            borderRadius: 10,
            background: 'rgba(255, 255, 255, 0.72)',
            border: '1px solid var(--blue2)',
            display: 'grid',
            placeItems: 'center',
            color: 'var(--primary)',
            flexShrink: 0,
          }}
        >
          <Icon name="car" size={22} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--title)', lineHeight: '22px' }}>{title}</div>
          <div className="dk-muted" style={{ fontSize: 13 }}>{sub}</div>
        </div>
      </div>
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)', whiteSpace: 'nowrap' }}>{tag}</span>
    </div>
  );
}

export function ProgressBar({ pct, tone = 'info' }) {
  const fillColor = tone === 'danger'
    ? 'var(--danger)'
    : tone === 'warning'
      ? '#D97706'
      : 'var(--primary)';
  return (
    <div
      className="dk-bar-track"
      style={{ height: 10, borderRadius: 5 }}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        style={{
          width: `${Math.max(0, Math.min(100, pct))}%`,
          height: '100%',
          borderRadius: 5,
          background: fillColor,
        }}
      />
    </div>
  );
}

// S50 두 줄 막대 (위: 이름 + 수치, 아래: 전체 폭 막대)
export function MetricBar({ label, valueText, pct, color = 'var(--primary)' }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--title)' }}>{label}</span>
        <span className="dk-num" style={{ fontSize: 14, fontWeight: 700, color: 'var(--primary)' }}>
          {valueText}
        </span>
      </div>
      <div className="dk-bar-track" style={{ height: 10, borderRadius: 5 }} aria-hidden="true">
        <div
          style={{
            width: `${Math.max(0, Math.min(100, pct))}%`,
            height: '100%',
            borderRadius: 5,
            background: color,
          }}
        />
      </div>
    </div>
  );
}
