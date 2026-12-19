import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../utils/format.js';
import RouteMap from './RouteMap.jsx';
import './routePreview.css';

const COUNTUP_MS = 900;
const STAY_PRESETS = [
  { label: '이동만', minutes: 0 },
  { label: '+30분', minutes: 30 },
  { label: '+1시간', minutes: 60 },
  { label: '+2시간', minutes: 120 },
  { label: '+3시간', minutes: 180 },
];

function useLookup(api, url, body) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const payload = body && JSON.stringify(body);
  useEffect(() => {
    if (!payload) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const data = await api.post(url, JSON.parse(payload));
        if (active) setResult({ payload, data, retry });
      } catch {
        if (active) setResult({ payload, error: true, retry });
      }
    }, url.endsWith('/places') ? 350 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, url, payload, retry]);
  const current = result?.payload === payload && result?.retry === retry ? result : null;
  return { ...current, reload: () => setRetry((n) => n + 1) };
}

function useCountUp(targetValue, enabled = true) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [value, setValue] = useState(reduced || !enabled ? targetValue : 0);

  useEffect(() => {
    if (!enabled || reduced || !Number.isFinite(targetValue)) {
      setValue(targetValue);
      return undefined;
    }
    let frame;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / COUNTUP_MS));
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(targetValue * eased);
      if (t < 1) frame = requestAnimationFrame(tick);
      else setValue(targetValue);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [targetValue, enabled, reduced]);

  return value;
}

function PlaceOptions({ api, field, text, choose }) {
  const { data, error, reload } = useLookup(api, '/route-preview/places', { query: text });
  useEffect(() => {
    if (text === '본사' && data?.length === 1) choose(data[0]);
  }, [text, data, choose]);
  if (error) return <button type="button" onClick={reload}>{field} 검색 실패 · 다시 시도</button>;
  if (!data) return <small>{field} 검색 중…</small>;
  if (!data.length) return <small>{field} 검색 결과가 없습니다. 주소를 더 자세히 입력하세요.</small>;
  return (
    <div className="route-place-group">
      <strong>{field} 위치 선택</strong>
      {data.map((p) => (
        <button key={[p.label, p.x, p.y].join(':')} type="button" onClick={() => choose(p)}>
          <span className="route-place-label">{p.label}</span>
          <small>{p.address}</small>
        </button>
      ))}
    </div>
  );
}

function minutes(seconds) {
  return Math.ceil(seconds / 60);
}

function formatDurationKo(totalMinutes) {
  const rounded = Math.max(0, Math.round(totalMinutes));
  if (rounded >= 60) {
    const h = Math.floor(rounded / 60);
    const m = rounded % 60;
    return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  }
  return `${rounded}분`;
}

function computeRecommendedReturn(startAtIso, roundTripMin, stayMinutes) {
  const startMs = Date.parse(startAtIso || '');
  if (!Number.isFinite(startMs)) return null;
  const rawMs = startMs + (roundTripMin + stayMinutes) * 60 * 1000;
  const step = 15 * 60 * 1000;
  const roundedMs = Math.ceil(rawMs / step) * step;
  const kst = new Date(roundedMs + 9 * 60 * 60 * 1000);
  const pad2 = (n) => String(n).padStart(2, '0');
  const dateStr = `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())}`;
  const timeStr = `${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}`;
  return {
    iso: `${dateStr}T${timeStr}:00+09:00`,
    dateStr,
    timeStr,
    sameDay: dateStr === String(startAtIso).slice(0, 10),
  };
}

function Journey({ api, start, end, startAt, appliedIso, onApplyReturnTime }) {
  const cardRef = useRef(null);
  const [stayMinutes, setStayMinutes] = useState(60);
  const [customTime, setCustomTime] = useState(null);

  const { data, error, reload } = useLookup(api, '/route-preview', {
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
  });

  useEffect(() => {
    if (data && cardRef.current && typeof cardRef.current.scrollIntoView === 'function') {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      cardRef.current.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    }
  }, [data]);

  const targetKm = data ? data.meters / 1000 : 0;
  const out = data ? minutes(data.outbound) : 0;
  const back = data ? minutes(data.inbound) : 0;
  const total = out + back;

  const animatedKm = useCountUp(targetKm, Boolean(data));
  const animatedMin = useCountUp(total, Boolean(data));

  const recommended = useMemo(
    () => (data ? computeRecommendedReturn(startAt, total, stayMinutes) : null),
    [data, startAt, total, stayMinutes],
  );

  if (error) return <button type="button" onClick={reload}>경로 조회 실패 · 다시 시도</button>;
  if (!data) return <small>왕복 경로 계산 중…</small>;

  const manual = customTime !== null;
  const selectedIso = manual ? fromDateTimeLocalValue(customTime) : recommended?.iso;
  const valid = Date.parse(selectedIso) > Date.parse(startAt);
  const isApplied = valid && selectedIso === appliedIso;
  const localTime = selectedIso?.slice(0, 16) || '';
  const displayTime = localTime.slice(0, 10) === toDateTimeLocalValue(startAt).slice(0, 10)
    ? localTime.slice(11)
    : localTime.slice(5).replace('T', ' ');

  return (
    <div ref={cardRef} className="route-result">
      <div className="route-stats">
        <div>
          <span>편도 거리</span>
          <b>{animatedKm.toFixed(1)} km</b>
        </div>
        <div>
          <span>예상 왕복 운전시간</span>
          <b>{formatDurationKo(animatedMin)}</b>
        </div>
      </div>

      <RouteMap path={data.path} />

      <small>갈 때 {out}분 · 올 때 {back}분 · 체류시간 제외</small>

      {recommended && (
        <div className="route-return-box">
          <div className="route-return-head">
            <span className="route-return-title">{manual ? '차량 반납 예정시각' : '예상 차량 반납시간 추천'}</span>
            <strong className="route-return-time">
              {displayTime || '—'}
            </strong>
          </div>
          <div className="route-stay-chips" role="group" aria-label="반납시간 선택">
            {STAY_PRESETS.map((preset) => (
              <button
                key={preset.minutes}
                type="button"
                className={`route-stay-chip ${!manual && stayMinutes === preset.minutes ? 'is-active' : ''}`}
                aria-pressed={!manual && stayMinutes === preset.minutes}
                onClick={() => {
                  setCustomTime(null);
                  setStayMinutes(preset.minutes);
                }}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className={`route-stay-chip ${manual ? 'is-active' : ''}`}
              aria-pressed={manual}
              onClick={() => setCustomTime(prev => prev ?? recommended.iso.slice(0, 16))}
            >
              직접 입력
            </button>
          </div>
          {manual ? (
            <label className="route-return-field">
              반납 예정 날짜와 시간
              <input
                type="datetime-local"
                value={customTime}
                min={toDateTimeLocalValue(startAt)}
                onChange={event => setCustomTime(event.target.value)}
                aria-invalid={!valid}
              />
              {!valid && <small role="alert">출발 일시 이후의 날짜와 시간을 입력해 주세요.</small>}
            </label>
          ) : (
            <small>
              왕복 {formatDurationKo(total)} + 업무 {stayMinutes > 0 ? formatDurationKo(stayMinutes) : '없음'} 기준 (15분 단위 올림)
            </small>
          )}
          {onApplyReturnTime && (
            <button
              type="button"
              className={`route-apply-btn ${isApplied ? 'is-applied' : ''}`}
              disabled={!valid || isApplied}
              onClick={() => onApplyReturnTime(selectedIso, displayTime)}
            >
              {!valid ? '반납시각을 확인해 주세요' : isApplied
                ? `반납 예정시각 ${displayTime} 반영됨`
                : `예상 반납시각(${displayTime}) 반영`}
            </button>
          )}
        </div>
      )}

      <small>현재 교통 기준 예상치입니다. 정산에는 계기판 기록을 사용합니다.</small>
    </div>
  );
}

export default function RoutePreview({ c }) {
  const draft = c.tripDraft;
  const origin = draft.origin.trim();
  const destination = draft.destination.trim();
  const start = draft.routeStart?.label === origin ? draft.routeStart : null;
  const end = draft.routeEnd?.label === destination ? draft.routeEnd : null;

  function select(field, slot, value, place) {
    c.setTripDraft((prev) =>
      prev[field].trim() === value ? { ...prev, [field]: place.label, [slot]: place } : prev
    );
  }

  function clearPlace(slot) {
    c.setTripDraft((prev) => ({ ...prev, [slot]: null }));
  }

  if (!draft.projectId || !origin || !destination || !c.api?.post) return null;
  const same = start && end && start.x === end.x && start.y === end.y;

  return (
    <section className="route-preview" aria-live="polite">
      {start ? (
        <div className="route-picked-row">
          <small>출발 · {start.address}</small>
          <button type="button" className="route-change-btn" onClick={() => clearPlace('routeStart')}>
            변경
          </button>
        </div>
      ) : (
        <PlaceOptions
          api={c.api}
          field="출발지"
          text={origin}
          choose={(p) => select('origin', 'routeStart', origin, p)}
        />
      )}

      {end ? (
        <div className="route-picked-row">
          <small>도착 · {end.address}</small>
          <button type="button" className="route-change-btn" onClick={() => clearPlace('routeEnd')}>
            변경
          </button>
        </div>
      ) : (
        <PlaceOptions
          api={c.api}
          field="목적지"
          text={destination}
          choose={(p) => select('destination', 'routeEnd', destination, p)}
        />
      )}

      {same && <small>출발지와 목적지가 같습니다.</small>}

      {start && end && !same && (
        <Journey
          api={c.api}
          start={start}
          end={end}
          startAt={draft.startAt}
          appliedIso={draft.appliedReturnAt === draft.stopAt ? draft.stopAt : null}
          onApplyReturnTime={(iso, hhmm) => {
            c.setTripDraft((prev) => ({ ...prev, stopAt: iso, appliedReturnAt: iso }));
            c.showToast?.(`예상 반납시각을 ${hhmm}로 반영했습니다.`);
          }}
        />
      )}
    </section>
  );
}
