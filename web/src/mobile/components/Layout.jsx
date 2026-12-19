import React from 'react';
import {
  BellIcon,
  BrandSlashes,
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DocIcon,
  EditIcon,
  HomeIcon,
  SendIcon,
  UserIcon,
} from './Icons.jsx';

export function MobileHeader({ actor, onOpenActor, onOpenAlerts, onGoHome }) {
  return (
    <header className="m-header">
      <button type="button" className="m-brand-btn" onClick={onGoHome} aria-label="ENScape Drive 홈">
        <BrandSlashes size={20} />
        <span>ENScape Drive</span>
      </button>
      <div className="m-header-actions">
        <button
          type="button"
          className="m-icon-btn"
          onClick={onOpenAlerts}
          aria-label="정비 알림"
          title="정비 알림"
        >
          <BellIcon size={20} />
        </button>
        <button
          type="button"
          className="m-icon-btn"
          onClick={onOpenActor}
          aria-label="직원 선택"
          title="직원 선택"
        >
          <UserIcon size={20} />
        </button>
        <button type="button" className="m-actor-chip" onClick={onOpenActor}>
          {actor ? `${actor.name} · ${actor.dept}` : '직원 선택 전'}
        </button>
      </div>
    </header>
  );
}

export function PageTitle({ icon, title, onBack }) {
  return (
    <div className="m-page-head">
      <div className="m-page-title-wrap">
        {icon && <span className="m-page-title-icon">{icon}</span>}
        <h1 className="m-page-title">{title}</h1>
      </div>
      {onBack && (
        <button type="button" className="m-back-btn" onClick={onBack} aria-label="이전" title="이전">
          <ChevronLeftIcon size={20} />
        </button>
      )}
    </div>
  );
}

export function GlassPanel({ children, className = '' }) {
  return <section className={`m-panel ${className}`.trim()}>{children}</section>;
}

export function SectionHeading({ icon, title, right }) {
  return (
    <div className="m-section-heading">
      <span className="m-section-heading-left">
        {icon && <span className="m-row-icon">{icon}</span>}
        <span>{title}</span>
      </span>
      {right}
    </div>
  );
}

export function SegmentControl({ options, value, onChange, ariaLabel }) {
  return (
    <div className="m-segment" role="tablist" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`m-segment-btn ${active ? 'm-segment-btn--active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function StatusPill({ children, tone = 'info' }) {
  return <span className={`m-pill m-pill--${tone}`}>{children}</span>;
}

export function WarningBanner({ children, tone = 'warn' }) {
  return (
    <div className={`m-banner m-banner--${tone}`} role="alert">
      {children}
    </div>
  );
}

export function InfoRow({ icon, label, value, pill, pillTone = 'info', highlight = false, muted = false, arrow = false, onClick }) {
  const rightContent = pill ? (
    <StatusPill tone={pillTone}>{pill}</StatusPill>
  ) : (
    <span
      className={`m-row-right ${highlight ? 'm-row-right--highlight' : ''} ${muted ? 'm-row-right--muted' : ''}`}
    >
      {value != null && <span>{value}</span>}
      {arrow && <ChevronRightIcon size={16} />}
    </span>
  );

  if (onClick) {
    return (
      <button type="button" className="m-row m-row--btn" onClick={onClick}>
        <span className="m-row-left">
          {icon && <span className="m-row-icon">{icon}</span>}
          <span className="m-row-label">{label}</span>
        </span>
        {rightContent}
      </button>
    );
  }

  return (
    <div className="m-row">
      <span className="m-row-left">
        {icon && <span className="m-row-icon">{icon}</span>}
        <span className="m-row-label">{label}</span>
      </span>
      {rightContent}
    </div>
  );
}

export function InputField({
  id,
  icon,
  label,
  value,
  displayValue,
  onChange,
  placeholder,
  type = 'text',
  inputMode,
  suffix,
  formatCommas = false,
  rightIcon = 'edit',
  readOnly = false,
  onClick,
  error,
  disabled = false,
  options,
}) {
  const isNativePicker = !options && (type === 'date' || type === 'datetime-local');
  const useCustomOverlay = isNativePicker && Boolean(displayValue);

  const shownTextValue = (() => {
    if (!formatCommas) return value;
    const raw = String(value ?? '').replace(/[,\s원kmKM]/g, '');
    if (raw === '' || !/^\d+$/.test(raw)) return value;
    return Number(raw).toLocaleString('ko-KR');
  })();

  const handleTextChange = (rawInput) => {
    if (formatCommas) {
      const cleaned = String(rawInput ?? '').replace(/[,\s원kmKM]/g, '');
      onChange?.(cleaned);
    } else {
      onChange?.(rawInput);
    }
  };

  const renderRightIcon = () => {
    if ((isNativePicker && !useCustomOverlay) || rightIcon === 'none') return null;
    if (rightIcon === 'chevron') return <ChevronDownIcon size={18} />;
    if (typeof rightIcon !== 'string') return rightIcon;
    return <EditIcon size={17} />;
  };

  return (
    <div className="m-field">
      {label && (
        <label className="m-field-label" htmlFor={id}>
          {icon && <span className="m-row-icon">{icon}</span>}
          <span>{label}</span>
        </label>
      )}
      <div
        className={`m-input-box ${error ? 'm-input-box--error' : ''} ${onClick ? 'm-input-box--clickable' : ''}`}
        onClick={onClick}
      >
        {options ? (
          <select
            id={id}
            className="m-select"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange?.(e.target.value)}
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : useCustomOverlay ? (
          <>
            <span className="m-input-display" aria-hidden="true">
              {displayValue}
            </span>
            <input
              id={id}
              className="m-input-overlay"
              type={type}
              value={value}
              disabled={disabled}
              onChange={(e) => onChange?.(e.target.value)}
            />
          </>
        ) : (
          <input
            id={id}
            className="m-input"
            type={type}
            inputMode={inputMode}
            value={shownTextValue}
            placeholder={placeholder}
            readOnly={readOnly}
            disabled={disabled}
            onChange={(e) => handleTextChange(e.target.value)}
            style={
              suffix
                ? { paddingRight: 64 }
                : isNativePicker
                  ? { paddingRight: 14 }
                  : undefined
            }
          />
        )}
        {suffix && <span className="m-input-suffix">{suffix}</span>}
        {((useCustomOverlay || !isNativePicker) && rightIcon !== 'none') && (
          <span className="m-input-right-icon">{renderRightIcon()}</span>
        )}
      </div>
      {error && <span className="m-field-error">{error}</span>}
    </div>
  );
}

const NAV_TABS = [
  { key: 'home', label: '홈', Icon: HomeIcon },
  { key: 'reserve', label: '예약', Icon: CalendarIcon },
  { key: 'trip', label: '운행', Icon: SendIcon },
  { key: 'history', label: '운행 내역', Icon: DocIcon },
];

export function BottomBar({ activeTab, onTabChange, cta }) {
  return (
    <footer className="m-footer">
      {cta && (
        <div className="m-cta-wrap">
          {cta.dual ? (
            <div className="m-btn-row">
              <button
                type="button"
                className="m-btn m-btn--secondary-cta"
                onClick={cta.left.onClick}
                disabled={cta.left.disabled}
              >
                {cta.left.label}
              </button>
              <button
                type="button"
                className={`m-btn ${cta.right.danger ? 'm-btn--danger' : 'm-btn--primary'}`}
                onClick={cta.right.onClick}
                disabled={cta.right.disabled}
              >
                {cta.right.label}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={`m-btn ${cta.variant === 'secondary' ? 'm-btn--secondary-cta' : 'm-btn--primary'}`}
              onClick={cta.onClick}
              disabled={cta.disabled}
            >
              {cta.label}
            </button>
          )}
        </div>
      )}
      <nav className="m-nav" aria-label="모바일 하단 메뉴">
        {NAV_TABS.map(({ key, label, Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              className={`m-nav-item ${active ? 'm-nav-item--active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onTabChange(key)}
            >
              <Icon size={20} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </footer>
  );
}
