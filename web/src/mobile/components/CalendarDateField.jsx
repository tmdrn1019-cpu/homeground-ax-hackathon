import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from './Icons.jsx';
import {
  addDaysDate,
  formatDateDotShort,
  pad2,
  parseDateParts,
  todayKstDate,
} from '../utils/format.js';

const WEEKDAY_HEADERS = ['일', '월', '화', '수', '목', '금', '토'];

function monthKeyOf(dateStr) {
  const { year, month } = parseDateParts(dateStr);
  return { year, month };
}

function shiftMonthParts(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function buildMonthGrid(year, month) {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const value = `${year}-${pad2(month)}-${pad2(day)}`;
    const weekday = (firstWeekday + day - 1) % 7;
    cells.push({ value, day, weekday });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function diffDays(fromDate, toDate) {
  const a = parseDateParts(fromDate);
  const b = parseDateParts(toDate);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86400000);
}

export function CalendarDateField({
  id,
  label = '예약 날짜',
  value,
  onChange,
  maxDays = 30,
  reservations = [],
  disabled = false,
}) {
  const today = useMemo(() => todayKstDate(), []);
  const minDate = today;
  const maxDate = useMemo(() => addDaysDate(today, maxDays), [today, maxDays]);

  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => monthKeyOf(value || today));

  useEffect(() => {
    if (open) {
      const target = value && value >= minDate && value <= maxDate ? value : today;
      setViewMonth(monthKeyOf(target));
    }
  }, [open, value, minDate, maxDate, today]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const busyDates = useMemo(() => {
    const set = new Set();
    for (const r of reservations) {
      if (r && !r.cancelled && typeof r.start === 'string' && r.start.length >= 10) {
        set.add(r.start.slice(0, 10));
      }
    }
    return set;
  }, [reservations]);

  const minMonth = monthKeyOf(minDate);
  const maxMonth = monthKeyOf(maxDate);
  const canPrev =
    viewMonth.year > minMonth.year ||
    (viewMonth.year === minMonth.year && viewMonth.month > minMonth.month);
  const canNext =
    viewMonth.year < maxMonth.year ||
    (viewMonth.year === maxMonth.year && viewMonth.month < maxMonth.month);

  const cells = useMemo(
    () => buildMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );

  const quickChips = useMemo(() => {
    const list = [
      { label: '오늘', date: today },
      { label: '내일', date: addDaysDate(today, 1) },
      { label: '3일 뒤', date: addDaysDate(today, 3) },
      { label: '1주 뒤', date: addDaysDate(today, 7) },
      { label: '2주 뒤', date: addDaysDate(today, 14) },
    ];
    return list.filter((item) => item.date <= maxDate);
  }, [today, maxDate]);

  const relativeTag = useMemo(() => {
    if (!value) return '';
    const d = diffDays(today, value);
    if (d === 0) return '오늘';
    if (d === 1) return '내일';
    if (d > 1 && d <= maxDays) return `D+${d}`;
    return '';
  }, [today, value, maxDays]);

  const maxParts = parseDateParts(maxDate);

  function pickDate(nextDate) {
    if (nextDate < minDate || nextDate > maxDate) return;
    onChange?.(nextDate);
    setOpen(false);
  }

  const sheet = open ? (
    <div
      className="m-cal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        className="m-cal-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${label} 달력 선택`}
      >
        <div className="m-cal-handle" aria-hidden="true" />

        <div className="m-cal-head">
          <div>
            <h2 className="m-cal-title">{label} 선택</h2>
            <p className="m-cal-sub">
              오늘부터 {maxParts.month}월 {maxParts.day}일까지 (최대 {maxDays}일) 예약 가능
            </p>
          </div>
          <button
            type="button"
            className="m-cal-close"
            onClick={() => setOpen(false)}
            aria-label="달력 닫기"
          >
            닫기
          </button>
        </div>

        <div className="m-cal-quick" role="group" aria-label="빠른 날짜 선택">
          {quickChips.map((chip) => {
            const active = value === chip.date;
            return (
              <button
                key={chip.label}
                type="button"
                className={`m-cal-chip ${active ? 'is-on' : ''}`}
                onClick={() => pickDate(chip.date)}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="m-cal-nav">
          <button
            type="button"
            className="m-cal-nav-btn"
            disabled={!canPrev}
            onClick={() => setViewMonth((m) => shiftMonthParts(m.year, m.month, -1))}
            aria-label="이전 달"
          >
            <ChevronLeftIcon size={18} />
          </button>
          <span className="m-cal-month-label">
            {viewMonth.year}년 {viewMonth.month}월
          </span>
          <button
            type="button"
            className="m-cal-nav-btn"
            disabled={!canNext}
            onClick={() => setViewMonth((m) => shiftMonthParts(m.year, m.month, 1))}
            aria-label="다음 달"
          >
            <ChevronRightIcon size={18} />
          </button>
        </div>

        <div className="m-cal-weekdays" aria-hidden="true">
          {WEEKDAY_HEADERS.map((w, idx) => (
            <span
              key={w}
              className={idx === 0 ? 'is-sun' : idx === 6 ? 'is-sat' : undefined}
            >
              {w}
            </span>
          ))}
        </div>

        <div className="m-cal-grid" role="grid" aria-label={`${viewMonth.year}년 ${viewMonth.month}월`}>
          {cells.map((cell, idx) => {
            if (!cell) {
              return <span key={`empty-${idx}`} className="m-cal-cell m-cal-cell--empty" />;
            }
            const inRange = cell.value >= minDate && cell.value <= maxDate;
            const isSelected = cell.value === value;
            const isToday = cell.value === today;
            const hasBooking = busyDates.has(cell.value);
            return (
              <button
                key={cell.value}
                type="button"
                disabled={!inRange}
                aria-label={`${formatDateDotShort(cell.value)}${isToday ? ' 오늘' : ''}${isSelected ? ' 선택됨' : ''}`}
                aria-pressed={isSelected}
                className={[
                  'm-cal-cell',
                  cell.weekday === 0 ? 'is-sun' : cell.weekday === 6 ? 'is-sat' : '',
                  isToday ? 'is-today' : '',
                  isSelected ? 'is-selected' : '',
                  !inRange ? 'is-disabled' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => pickDate(cell.value)}
              >
                <span className="m-cal-day-num">{cell.day}</span>
                <span className="m-cal-day-meta">
                  {isToday && !isSelected ? (
                    <span className="m-cal-today-txt">오늘</span>
                  ) : hasBooking && inRange ? (
                    <span className="m-cal-dot" aria-hidden="true" />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        <div className="m-cal-foot">
          <span className="m-cal-legend">
            <span className="m-cal-dot" aria-hidden="true" />
            <span>예약 있는 날짜</span>
          </span>
          <span className="m-cal-picked">
            선택: <strong>{formatDateDotShort(value || today)}</strong>
          </span>
        </div>
      </div>
    </div>
  ) : null;

  const portalHost =
    typeof document !== 'undefined'
      ? document.querySelector('.m-shell') || document.body
      : null;

  return (
    <div className="m-field">
      {label && (
        <label className="m-field-label" htmlFor={id}>
          <span className="m-row-icon">
            <CalendarIcon size={16} />
          </span>
          <span>{label}</span>
        </label>
      )}

      <button
        id={id}
        type="button"
        disabled={disabled}
        className={`m-cal-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => !disabled && setOpen(true)}
      >
        <span className="m-cal-trigger-left">
          <span className="m-cal-trigger-date">{formatDateDotShort(value || today)}</span>
          {relativeTag && <span className="m-cal-trigger-tag">{relativeTag}</span>}
        </span>
        <span className="m-cal-trigger-icon" aria-hidden="true">
          <ChevronDownIcon size={18} />
        </span>
      </button>

      {sheet && (portalHost ? createPortal(sheet, portalHost) : sheet)}
    </div>
  );
}
