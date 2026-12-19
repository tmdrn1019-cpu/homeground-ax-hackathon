// 프로젝트 검색 선택기 (GET /projects?q=).
import { useCallback, useEffect, useState } from 'react';
import { Button, Field, Input, Notice, Badge, useDesktop } from '../../ui.jsx';
import { errorText } from '../../lib/model.mjs';

export default function ProjectPicker({ value, onChange, error }) {
  const { api, projects, projectMap } = useDesktop();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(projects || []);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  const [open, setOpen] = useState(false);

  const selected = value ? projectMap.get(Number(value)) || results.find((p) => p.id === Number(value)) : null;

  const search = useCallback(async (q) => {
    setLoading(true);
    setFetchError(null);
    try {
      const list = await api.get(`/projects?q=${encodeURIComponent(q.trim())}`);
      setResults(list);
    } catch (e) {
      setFetchError(e);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!open && !query.trim()) {
      setResults(projects || []);
      return undefined;
    }
    const timer = setTimeout(() => { search(query); }, 150);
    return () => clearTimeout(timer);
  }, [query, open, projects, search]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Field label="프로젝트 찾기" icon="folder" error={error}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Input
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            placeholder={selected ? `${selected.name} (${selected.code})` : '프로젝트명 또는 코드 검색'}
            aria-label="프로젝트 검색"
          />
          {query && (
            <Button variant="ghost" onClick={() => { setQuery(''); setOpen(true); }}>지우기</Button>
          )}
        </div>
      </Field>

      {selected && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 10, background: 'rgba(225,234,251,0.55)' }}>
          <span style={{ fontSize: 14, color: 'var(--title)', fontWeight: 600 }}>
            선택됨: {selected.name} <span className="dk-muted">({selected.code})</span>
          </span>
          <Badge tone="info">적용</Badge>
        </div>
      )}

      {fetchError && (
        <Notice tone="danger">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span>프로젝트 목록을 불러오지 못했습니다. ({errorText(fetchError)})</span>
            <Button variant="secondary" onClick={() => search(query)}>다시 조회</Button>
          </div>
        </Notice>
      )}

      {open && !fetchError && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 12, border: '1px solid var(--blue2)', background: 'rgba(245,248,254,0.85)', maxHeight: 168, overflowY: 'auto' }}>
          {loading ? (
            <span className="dk-muted" style={{ padding: '4px 6px' }}>검색 중...</span>
          ) : results.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '4px 6px' }}>
              <span className="dk-muted">일치하는 프로젝트가 없습니다.</span>
              <Button variant="ghost" onClick={() => setQuery('')}>검색어 지우기</Button>
            </div>
          ) : (
            results.map((p) => {
              const isPicked = Number(value) === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { onChange(p.id); setQuery(''); setOpen(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                    padding: '8px 10px', borderRadius: 9, border: '1px solid transparent',
                    background: isPicked ? 'var(--primary)' : 'rgba(255,255,255,0.75)',
                    color: isPicked ? '#fff' : 'var(--title)',
                    cursor: 'pointer', fontSize: 14, fontWeight: isPicked ? 650 : 500, textAlign: 'left',
                  }}
                >
                  <span>{p.name}</span>
                  <span style={{ fontSize: 13, opacity: isPicked ? 0.9 : 0.7 }}>{p.code}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
