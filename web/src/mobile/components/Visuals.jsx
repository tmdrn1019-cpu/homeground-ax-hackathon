import React from 'react';
import { CloseIcon, ExpandIcon } from './Icons.jsx';
import { formatDateTimeCompact, formatNumber, nowKstIso } from '../utils/format.js';

export function VehicleThumb({ model = '' }) {
  const m = String(model);
  const isMpv = m.includes('카니발') || m.includes('스타리아');
  const isGrey = m.includes('그랜저') || m.includes('쏘나타');

  return (
    <div className="m-car-thumb" aria-hidden="true">
      {isMpv ? (
        <svg width="78" height="48" viewBox="0 0 120 74" fill="none">
          {/* Ground shadow */}
          <ellipse cx="60" cy="61" rx="46" ry="5.5" fill="#CBD5E1" fillOpacity="0.65" />
          {/* Rear / side white MPV body (3/4 front-left angle) */}
          <path
            d="M15 44L19 32C21 26 26 21 34 18L56 14C69 12 85 13 96 17C102 19 105 24 106 31L108 44C108.5 48 106 52 102 53L72 56H22C16.5 56 13.5 51 15 44Z"
            fill="#F8FAFC"
            stroke="#94A3B8"
            strokeWidth="1.4"
          />
          {/* Side shoulder crease */}
          <path d="M52 38L105 33" stroke="#CBD5E1" strokeWidth="1.4" />
          {/* Front windshield + side cabin glass */}
          <path d="M32 28L44 17L65 15L58 29H32Z" fill="#1E293B" />
          <path d="M62 29L68 15.5L96 18.5L101 29H62Z" fill="#273449" />
          <path d="M77 17L76 29M89 18L89 29" stroke="#E2E8F0" strokeWidth="1.6" />
          {/* Front sculpted grille + headlights */}
          <path d="M18 38C25 36.5 39 36.5 47 38L45 46C37 47.5 24 47.5 18 45.5V38Z" fill="#1E293B" />
          <path d="M22 40H43M21 43H43" stroke="#64748B" strokeWidth="1" />
          <path d="M16 37L24 38L23 41L16 40.5Z" fill="#E2E8F0" />
          <path d="M40 38L51 37.5L49 41L40 41Z" fill="#E2E8F0" />
          {/* Lower bumper plate */}
          <rect x="24" y="47.5" width="15" height="4.5" rx="1" fill="#FFFFFF" stroke="#94A3B8" strokeWidth="0.8" />
          {/* Front & rear wheels */}
          <ellipse cx="64" cy="54" rx="9" ry="9.5" fill="#1E293B" />
          <ellipse cx="64" cy="54" rx="4.5" ry="5" fill="#CBD5E1" />
          <ellipse cx="97" cy="49.5" rx="7" ry="8" fill="#1E293B" />
          <ellipse cx="97" cy="49.5" rx="3.4" ry="4" fill="#CBD5E1" />
          <ellipse cx="22" cy="53" rx="6" ry="7" fill="#1E293B" />
        </svg>
      ) : (
        <svg width="78" height="48" viewBox="0 0 120 74" fill="none">
          <ellipse cx="60" cy="60" rx="47" ry="5" fill="#CBD5E1" fillOpacity="0.6" />
          {/* Sleek metallic grey or white sedan (3/4 front-left angle) */}
          <path
            d="M12 46L17 36C21 32 30 29 40 27L52 19C62 15 79 15 92 20L103 28C107 31 109 36 109 42V48C109 52 105 54 100 54H20C14 54 10.5 50.5 12 46Z"
            fill={isGrey ? '#94A3B8' : '#F1F5F9'}
            stroke={isGrey ? '#475569' : '#94A3B8'}
            strokeWidth="1.4"
          />
          {/* Hood highlight */}
          <path d="M22 36C34 33 48 33 60 35" stroke="#E2E8F0" strokeWidth="1.5" strokeOpacity="0.8" />
          {/* Windshield & side window */}
          <path d="M40 28L53 19.5L70 18.5L63 29H40Z" fill="#1E293B" />
          <path d="M66 29L73 19L92 22L97 30H66Z" fill="#273449" />
          <path d="M81 20.5L80 29.5" stroke={isGrey ? '#CBD5E1' : '#FFFFFF'} strokeWidth="1.5" />
          {/* Front grille & DRL */}
          <path d="M14 42C22 40 37 40 46 42L44 48C35 49.5 22 49.5 15 47.5L14 42Z" fill="#1E293B" />
          <path d="M15 39.5H48" stroke="#F8FAFC" strokeWidth="1.8" strokeLinecap="round" />
          {/* Wheels */}
          <ellipse cx="67" cy="53" rx="8.8" ry="9" fill="#1E293B" />
          <ellipse cx="67" cy="53" rx="4.5" ry="4.6" fill="#CBD5E1" />
          <ellipse cx="98" cy="49.5" rx="6.8" ry="7.6" fill="#1E293B" />
          <ellipse cx="98" cy="49.5" rx="3.4" ry="3.8" fill="#CBD5E1" />
          <ellipse cx="22" cy="52" rx="5.5" ry="6.5" fill="#1E293B" />
        </svg>
      )}
    </div>
  );
}

export function VehicleCard({
  vehicle,
  badge,
  badgePill = null,
  subtitle = null,
  subtitleTone = 'muted',
  selected = false,
  muted = false,
  disabled = false,
  onClick,
}) {
  const model = vehicle?.model || '차량 미선택';
  const plate = vehicle?.plate || '-';
  const badgeLabel = badge ?? (vehicle?.owner ? '개인차량' : '법인차량');
  const className = [
    'm-car-card',
    muted ? 'm-car-card--muted' : '',
    selected ? 'm-car-card--selected' : '',
    onClick && !disabled ? 'm-car-card--clickable' : '',
    disabled ? 'm-car-card--disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const rightBadge = badgePill ? (
    <span className={`m-pill m-pill--${badgePill.tone || 'info'} m-car-pill`}>{badgePill.label}</span>
  ) : (
    <span className={`m-car-badge ${disabled ? 'm-car-badge--muted' : ''}`}>{badgeLabel}</span>
  );

  if (onClick) {
    return (
      <button type="button" className={className} onClick={onClick} disabled={disabled}>
        <VehicleThumb model={model} />
        <span className="m-car-meta">
          <span className="m-car-name">{model}</span>
          <span className="m-car-plate">{plate}</span>
          {subtitle && <span className={`m-car-sub m-car-sub--${subtitleTone}`}>{subtitle}</span>}
        </span>
        {rightBadge}
      </button>
    );
  }

  return (
    <div className={className}>
      <VehicleThumb model={model} />
      <div className="m-car-meta">
        <div className="m-car-name">{model}</div>
        <div className="m-car-plate">{plate}</div>
        {subtitle && <div className={`m-car-sub m-car-sub--${subtitleTone}`}>{subtitle}</div>}
      </div>
      {rightBadge}
    </div>
  );
}

export function DashboardClusterSvg({ odoValue, tripValue = '0.0', timeText = '09:00', failed = false }) {
  const odoDisplay = failed ? '25,08?' : odoValue != null ? `${formatNumber(odoValue)} km` : '25,086 km';
  return (
    <svg viewBox="0 0 360 202" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="360" height="202" fill="#11161F" />
      <rect x="0" y="0" width="360" height="22" fill="#1C2331" />
      {/* Left Tachometer */}
      <circle cx="48" cy="130" r="64" fill="#0B0F17" stroke="#334155" strokeWidth="3" />
      <circle cx="48" cy="130" r="54" fill="none" stroke="#475569" strokeWidth="1.5" strokeDasharray="3 9" />
      <text x="58" y="96" fill="#CBD5E1" fontSize="11" fontWeight="600">3</text>
      <text x="74" y="114" fill="#CBD5E1" fontSize="11" fontWeight="600">4</text>
      <text x="82" y="138" fill="#CBD5E1" fontSize="11" fontWeight="600">5</text>
      <text x="76" y="162" fill="#EF4444" fontSize="11" fontWeight="700">6</text>
      <text x="19" y="114" fill="#94A3B8" fontSize="7.5">x1000 rpm</text>
      <line x1="48" y1="130" x2="8" y2="146" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
      <circle cx="48" cy="130" r="6" fill="#334155" />

      {/* Right Speedometer */}
      <circle cx="312" cy="130" r="64" fill="#0B0F17" stroke="#334155" strokeWidth="3" />
      <circle cx="312" cy="130" r="54" fill="none" stroke="#475569" strokeWidth="1.5" strokeDasharray="3 8" />
      <text x="275" y="102" fill="#CBD5E1" fontSize="10" fontWeight="600">80</text>
      <text x="296" y="88" fill="#CBD5E1" fontSize="10" fontWeight="600">120</text>
      <text x="322" y="94" fill="#CBD5E1" fontSize="10" fontWeight="600">140</text>
      <text x="266" y="128" fill="#CBD5E1" fontSize="10" fontWeight="600">40</text>
      <text x="270" y="150" fill="#CBD5E1" fontSize="10" fontWeight="600">20</text>
      <text x="302" y="112" fill="#94A3B8" fontSize="8">km/h</text>
      <line x1="312" y1="130" x2="274" y2="164" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
      <circle cx="312" cy="130" r="6" fill="#334155" />

      {/* Center Multi-info LCD */}
      <rect x="118" y="64" width="124" height="114" rx="8" fill="#171E2B" stroke="#2D384D" strokeWidth="1.5" />
      <text x="128" y="86" fill="#E2E8F0" fontSize="16" fontWeight="700">P</text>
      <text x="232" y="85" fill="#CBD5E1" fontSize="12" textAnchor="end">{timeText}</text>
      <line x1="126" y1="94" x2="234" y2="94" stroke="#2D384D" strokeWidth="1" />
      <text x="180" y="112" fill="#94A3B8" fontSize="10" textAnchor="middle">주행거리</text>
      <text x="180" y="136" fill="#F8FAFC" fontSize="18" fontWeight="700" textAnchor="middle">
        {tripValue} km
      </text>
      <text x="130" y="166" fill="#94A3B8" fontSize="10">16℃</text>
      {/* Highlighted ODO box */}
      <rect
        x="166"
        y="150"
        width="70"
        height="22"
        rx="4"
        fill="#1E293B"
        stroke={failed ? '#F87171' : '#F59E0B'}
        strokeWidth="2.2"
      />
      <text x="201" y="165" fill="#F8FAFC" fontSize="11.5" fontWeight="700" textAnchor="middle">
        {odoDisplay}
      </text>
    </svg>
  );
}

export function DashboardPreview({
  imageUrl,
  badgeLabel,
  odoValue,
  tripValue = '0.0',
  timeText = '09:00',
  failed = false,
  analyzing = false,
  onZoom,
}) {
  return (
    <div
      className="m-photo-frame"
      role="button"
      tabIndex={0}
      aria-label="계기판 사진 크게 보기"
      onClick={onZoom}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onZoom?.();
        }
      }}
    >
      {imageUrl ? (
        <img className="m-photo-img" src={imageUrl} alt={badgeLabel || '계기판 사진'} />
      ) : (
        <DashboardClusterSvg odoValue={odoValue} tripValue={tripValue} timeText={timeText} failed={failed} />
      )}
      {badgeLabel && <span className="m-photo-badge">{badgeLabel}</span>}
      {analyzing ? (
        <div className="m-analyzing-bar" aria-label="분석 진행 중" />
      ) : (
        onZoom && (
          <span className="m-photo-zoom-btn" aria-hidden="true">
            <ExpandIcon size={14} />
          </span>
        )
      )}
    </div>
  );
}

export function ReceiptPreview({
  imageUrl,
  dateText,
  unitPrice = '1,600원/L',
  liters = '20.00',
  amount = '32,000',
  partialFail = false,
  onZoom,
}) {
  const shownDate = dateText || formatDateTimeCompact(nowKstIso());
  return (
    <div
      className="m-receipt-frame"
      role="button"
      tabIndex={0}
      aria-label="영수증 크게 보기"
      onClick={onZoom}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onZoom?.();
        }
      }}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt="주유 영수증"
          style={{ width: '100%', maxHeight: 190, objectFit: 'contain', borderRadius: 8 }}
        />
      ) : (
        <div className="m-receipt-paper">
          <div className="m-receipt-title">주유 영수증 · 시연용</div>
          <div className="m-receipt-date">{shownDate}</div>
          <div className="m-receipt-line">
            <span>휘발유</span>
            <span>{unitPrice}</span>
          </div>
          <div className="m-receipt-line">
            <span>주유량</span>
            <span>{partialFail ? '— L' : `${liters} L`}</span>
          </div>
          <div className="m-receipt-line m-receipt-line--total">
            <span>결제금액</span>
            <span>{amount}원</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function PhotoZoomModal({ open, title = '사진 원본 확인', imageUrl, fallbackNode, onClose }) {
  if (!open) return null;
  return (
    <div className="m-modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="m-modal" onClick={(e) => e.stopPropagation()}>
        <div className="m-modal-head">
          <h3 className="m-modal-title">{title}</h3>
          <button type="button" className="m-icon-btn" onClick={onClose} aria-label="닫기">
            <CloseIcon size={20} />
          </button>
        </div>
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={title}
            style={{ width: '100%', maxHeight: '62dvh', objectFit: 'contain', borderRadius: 12, background: '#0F172A' }}
          />
        ) : (
          <div style={{ width: '100%', borderRadius: 12, overflow: 'hidden' }}>{fallbackNode}</div>
        )}
        <button type="button" className="m-btn m-btn--secondary" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}
