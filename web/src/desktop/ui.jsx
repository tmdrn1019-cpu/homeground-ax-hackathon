// 데스크톱 공통 부품. 모든 화면은 여기 부품과 desktop.css 클래스만 쓴다.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorText } from './lib/model.mjs';

export const DesktopContext = createContext(null);
// { api, actor, role, go(screen, params), users, vehicles, projects, userMap, vehicleMap, projectMap, reloadLookups, toast }
export const useDesktop = () => useContext(DesktopContext);

// 조건(deps)이 바뀌면 이전 결과를 지우고 다시 부른다. reload()는 결과를 둔 채 새로 고친다.
export function useAsync(fn, deps) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const seq = useRef(0);
  const run = useCallback((reset) => {
    const my = ++seq.current;
    setState((s) => ({ loading: true, error: null, data: reset ? null : s.data }));
    return Promise.resolve()
      .then(fn)
      .then((data) => { if (my === seq.current) setState({ loading: false, error: null, data }); return data; })
      .catch((error) => { if (my === seq.current) setState({ loading: false, error, data: null }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(true); return () => { seq.current += 1; }; }, [run]);
  const reload = useCallback(() => run(false), [run]);
  return { ...state, reload };
}

// 선 아이콘 (24 격자, currentColor). 장식용이라 기본 aria-hidden.
const ICONS = {
  car: <><path d="M5 11l1.6-4.4A2 2 0 0 1 8.5 5.3h7a2 2 0 0 1 1.9 1.3L19 11" /><rect x="3" y="11" width="18" height="6" rx="2" /><path d="M6 17v2M18 17v2M7 14h.01M17 14h.01" /></>,
  doc: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6M9 9h2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  send: <path d="M21 3L3 10.5l7.5 3L14 21z" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  edit: <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  calendar: <><rect x="3" y="4.5" width="18" height="16.5" rx="2" /><path d="M16 2.5v4M8 2.5v4M3 10h18" /></>,
  tool: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />,
  chart: <path d="M3 3v18h18M8 17v-5M13 17V8M18 17v-8" />,
  parking: <><circle cx="12" cy="12" r="9" /><path d="M10 17V7h3a3 3 0 0 1 0 6h-3" /></>,
  camera: <><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" /><circle cx="12" cy="13" r="3" /></>,
  check: <path d="M20 6L9 17l-5-5" />,
  alert: <><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></>,
  wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18M16 14.5h2" /></>,
  gauge: <path d="M12 14l3.5-3.5M3.3 19a10 10 0 1 1 17.4 0" />,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  fuel: <path d="M3 21h12M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M4 10h10M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.8a2 2 0 0 0-.6-1.4L18 5" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  download: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
};
export function Icon({ name, size = 20, className = '', label }) {
  return (
    <svg className={`dk-icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
      {ICONS[name] || ICONS.doc}
    </svg>
  );
}

export function Button({ variant = 'secondary', className = '', ...p }) {
  return <button type="button" className={`dk-btn dk-btn-${variant} ${className}`} {...p} />;
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={`dk-badge dk-badge-${tone}`}>{children}</span>;
}

export function Panel({ title, icon, actions, children, className = '' }) {
  return (
    <section className={`dk-panel ${className}`}>
      {(title || actions) && (
        <header className="dk-panel-head">
          {title && <h2 className="dk-panel-title">{icon && <Icon name={icon} size={22} />}{title}</h2>}
          {actions && <div className="dk-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHead({ title, icon, actions, children }) {
  return (
    <div className="dk-page-head">
      <div>
        <h1 className="dk-page-title">{icon && <Icon name={icon} size={30} />}{title}</h1>
        {children}
      </div>
      {actions && <div className="dk-actions">{actions}</div>}
    </div>
  );
}

export function Field({ label, icon, children, error, className = '' }) {
  return (
    <label className={`dk-field ${error ? 'is-error' : ''} ${className}`}>
      <span className="dk-label">{icon && <Icon name={icon} size={18} />}{label}</span>
      {children}
      {error && <span className="dk-field-error">{error}</span>}
    </label>
  );
}

export function Stat({ label, value, strong }) {
  return (
    <div className="dk-stat">
      <span className="dk-label">{label}</span>
      <span className={strong ? 'dk-stat-strong' : 'dk-stat-value'}>{value}</span>
    </div>
  );
}

// items: [[라벨, 값, 아이콘?, 강조?]]
export function KV({ items }) {
  return (
    <dl className="dk-kv">
      {items.filter(Boolean).map(([k, v, icon, strong]) => (
        <div key={k}><dt>{icon && <Icon name={icon} size={18} />}{k}</dt><dd className={strong ? 'dk-kv-strong' : undefined}>{v}</dd></div>
      ))}
    </dl>
  );
}

export function Segmented({ value, options, onChange, full }) {
  return (
    <div className={`dk-seg ${full ? 'dk-seg-full' : ''}`} role="group">
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} className={value === v ? 'is-on' : ''} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

export function Loading({ text = '불러오는 중' }) { return <div className="dk-state" role="status">{text}</div>; }
export function Empty({ text = '데이터가 없습니다' }) { return <div className="dk-state">{text}</div>; }
export function ErrorBox({ error, onRetry }) {
  return (
    <div className="dk-state dk-state-error" role="alert">
      <span>{errorText(error)}</span>
      {onRetry && <Button onClick={onRetry}>다시 시도</Button>}
    </div>
  );
}
export function Notice({ tone = 'warning', children }) {
  return <div className={`dk-notice dk-notice-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>{children}</div>;
}

// 비동기 결과 한 번에 그리기
export function AsyncView({ state, empty, children }) {
  if (state.loading && !state.data) return <Loading />;
  if (state.error) return <ErrorBox error={state.error} onRetry={state.reload} />;
  if (empty && empty(state.data)) return <Empty />;
  return children(state.data);
}

// columns: [{ key, label, align: 'right'|'left'|'center', width, render(row) }]
export function DataTable({ columns, rows, rowKey = (r) => r.id, onRowClick, selectedKey, emptyText = '조회 결과가 없습니다', maxHeight = 560 }) {
  if (!rows.length) return <Empty text={emptyText} />;
  return (
    <div className="dk-table-wrap" style={{ maxHeight }}>
      <table className="dk-table">
        <thead>
          <tr>{columns.map((c) => <th key={c.key} scope="col" style={{ minWidth: c.width, textAlign: c.align || 'center' }}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const k = rowKey(r);
            return (
              <tr key={k} className={`${onRowClick ? 'is-click' : ''} ${selectedKey === k ? 'is-selected' : ''}`}
                aria-selected={selectedKey != null ? selectedKey === k : undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRowClick(r); } } : undefined}
                tabIndex={onRowClick ? 0 : undefined}>
                {columns.map((c) => <td key={c.key} style={{ textAlign: c.align || 'center' }}>{c.render ? c.render(r) : r[c.key]}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pages, onChange }) {
  if (pages <= 1) return null;
  return (
    <div className="dk-pager">
      <Button disabled={page <= 1} onClick={() => onChange(page - 1)}>이전</Button>
      <span className="dk-pager-text">{page} / {pages}</span>
      <Button disabled={page >= pages} onClick={() => onChange(page + 1)}>다음</Button>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({ title, onClose, children, footer, wide }) {
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  // 열 때 창 안으로 포커스, Tab은 창 안에서만 돌고, 닫으면 원래 버튼으로 돌아간다.
  useEffect(() => {
    const before = document.activeElement;
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus(); // autoFocus 입력칸은 그대로
    const onKey = (e) => {
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll(FOCUSABLE)];
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0]; const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);
  const content = (
    <div className="dk-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className={`dk-modal ${wide ? 'dk-modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="dk-modal-head">
          <h2 className="dk-panel-title">{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label="닫기">닫기</Button>
        </header>
        <div className="dk-modal-body">{children}</div>
        {footer && <footer className="dk-modal-foot">{footer}</footer>}
      </div>
    </div>
  );
  const host = typeof document !== 'undefined' ? (document.querySelector('.dk') || document.body) : null;
  return host ? createPortal(content, host) : content;
}

export function ConfirmModal({ title, children, confirmText = '확인', danger, busy, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button onClick={onClose}>돌아가기</Button>
      <Button variant={danger ? 'danger' : 'primary'} disabled={busy} onClick={onConfirm}>{confirmText}</Button>
    </>}>{children}</Modal>
  );
}

// GET /photos/{id}는 데모 사용자 헤더가 필요해서 <img src>로 못 부른다. blob URL로 바꾼다.
export function usePhotoUrl(id) {
  const { api } = useDesktop();
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setUrl(null); setError(null);
    if (id == null) return undefined;
    let alive = true; let made = null;
    api.get(`/photos/${id}`).then((blob) => {
      if (!alive) return;
      if (!(blob instanceof Blob)) throw Object.assign(new Error('REQUEST_FAILED'), { detail: 'REQUEST_FAILED' });
      made = URL.createObjectURL(blob);
      setUrl(made);
    }).catch((e) => alive && setError(e));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [api, id]);
  return { url, error };
}

export function Photo({ id, alt, onOpen }) {
  const { url, error } = usePhotoUrl(id);
  if (id == null) return <div className="dk-photo dk-photo-empty">사진 없음</div>;
  if (error) return <div className="dk-photo dk-photo-empty">{errorText(error)}</div>;
  return (
    <button type="button" className="dk-photo" onClick={onOpen} aria-label={`${alt} 크게 보기`}>
      {url ? <img src={url} alt={alt} /> : <span className="dk-label">불러오는 중</span>}
    </button>
  );
}

// 출발·도착 사진을 나란히 크게 비교. items: [{ id, title, lines: [[k, v]] }]
export function PhotoCompare({ items, onClose }) {
  const [zoom, setZoom] = useState(1);
  return (
    <Modal title="사진 비교" wide onClose={onClose} footer={<>
      <Button onClick={() => setZoom((z) => Math.max(1, z - 0.5))} disabled={zoom <= 1}>축소</Button>
      <span className="dk-pager-text">{Math.round(zoom * 100)}%</span>
      <Button onClick={() => setZoom((z) => Math.min(4, z + 0.5))} disabled={zoom >= 4}>확대</Button>
    </>}>
      <div className="dk-compare">
        {items.map((it) => <CompareCell key={it.title} item={it} zoom={zoom} />)}
      </div>
    </Modal>
  );
}

function CompareCell({ item, zoom }) {
  const { url, error } = usePhotoUrl(item.id);
  return (
    <figure className="dk-compare-cell">
      <figcaption className="dk-panel-title">{item.title}</figcaption>
      <div className="dk-compare-view">
        {item.id == null ? <Empty text="사진 없음" /> : error ? <Empty text={errorText(error)} /> : url
          ? <img src={url} alt={item.title} style={{ width: `${zoom * 100}%` }} />
          : <Loading />}
      </div>
      {item.lines && <KV items={item.lines} />}
    </figure>
  );
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 엑셀 내려받기 버튼: 요청 중 표시, 오류 안내
export function DownloadButton({ path, filename, children, variant = 'primary', disabled }) {
  const { api, toast } = useDesktop();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const blob = await api.get(path);
      if (!(blob instanceof Blob)) throw Object.assign(new Error('REQUEST_FAILED'), { detail: 'REQUEST_FAILED' });
      downloadBlob(blob, filename);
      toast('엑셀 파일을 내려받았습니다.', 'success');
    } catch (e) {
      toast(errorText(e), 'danger');
    } finally { setBusy(false); }
  }
  return <Button variant={variant} disabled={busy || disabled} onClick={run}>{busy ? '파일 만드는 중' : children}</Button>;
}

export function Toasts({ items }) {
  return (
    <div className="dk-toasts" aria-live="polite">
      {items.map((t) => <div key={t.id} className={`dk-toast dk-notice-${t.tone}`} role={t.tone === 'danger' ? 'alert' : undefined}>{t.text}</div>)}
    </div>
  );
}

// 찾기 + 선택 (datalist 대신 select, 옵션 많지 않음)
export function Select({ value, onChange, options, placeholder, ...p }) {
  return (
    <select className="dk-input" value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} {...p}>
      {placeholder != null && <option value="">{placeholder}</option>}
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
}

export function Input(p) { return <input className="dk-input" {...p} />; }
