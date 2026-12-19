// S41 개인차량 정산 관리: 월별 단가 변경, 직원별 증빙과 정산서.
import { useEffect, useState } from 'react';
import { useDesktop, useAsync, AsyncView, PageHead, Panel, DataTable, KV, Button, DownloadButton, Field, Input, Select, Notice, Loading } from '../ui.jsx';
import { errorText } from '../lib/model.mjs';
import { kstParts, km, won, monthLabel } from '../lib/format.mjs';
import { loadClaims } from './expense/claims.mjs';
import MonthPicker, { useMonth } from './expense/MonthPicker.jsx';

const md = (iso) => { const p = kstParts(iso); return p ? `${p.m}.${p.d}` : '-'; };

export default function Settlement() {
  const { api, users, vehicles, vehicleMap, projectMap, userMap, toast, go } = useDesktop();
  const owners = [...new Set(vehicles.filter((v) => v.owner != null).map((v) => v.owner))];
  const people = users.filter((u) => owners.includes(u.id));
  const [month, setMonth] = useMonth();
  const [picked, setDriver] = useState(null);
  // 목록이 늦게 오거나 바뀌어도 선택이 비지 않게, 없는 직원이면 첫 직원으로
  const driver = people.some((u) => u.id === picked) ? picked : people[0]?.id ?? null;
  const [selected, setSelected] = useState(null);

  const rate = useAsync(() => api.get(`/rates/${month}`), [api, month]);
  const claims = useAsync(() => (driver == null ? null : loadClaims(api, { month, driver, vehicleMap })), [api, month, driver, vehicleMap]);
  const person = userMap.get(driver);
  const rows = claims.data ? [...claims.data.rows].reverse() : [];
  const sel = rows.find((r) => r.id === selected) || rows[0];

  return (
    <>
      <PageHead title="개인차량 정산 관리" icon="car" />
      <div className="dk-grid dk-grid-2">
        <RatePanel month={month} setMonth={(m) => { setMonth(m); setSelected(null); }} state={rate} api={api}
          people={people} driver={driver} setDriver={(d) => { setDriver(d); setSelected(null); }}
          onSaved={() => { rate.reload(); claims.reload(); toast(`${monthLabel(month)} 단가를 저장했습니다.`, 'success'); }} />
        <Panel title="월간 합계" icon="doc">
          {driver == null ? <Notice tone="info">개인차량을 등록한 직원이 없습니다.</Notice>
            : !claims.data ? (claims.error ? null : <Loading />)
              : <KV items={[
                ['운행거리', km(claims.data.totals.km), 'gauge'],
                ['유류환산', won(claims.data.totals.fuel), 'doc'],
                ['기타 경비 합산', won(claims.data.totals.extras), 'wallet'],
                ['청구액', won(claims.data.totals.total), 'doc', true],
              ]} />}
        </Panel>
      </div>
      {driver != null && (
        <Panel title="증빙 내역" icon="doc">
          <AsyncView state={claims}>
            {(data) => (
              <>
                {data.rows.some((r) => !r.claimed) && <Notice tone="warning">경비가 등록되지 않은 운행은 정산서에서 빠집니다.</Notice>}
                <DataTable
                  rows={rows}
                  emptyText={`${person?.name ?? ''} 님의 이 달 개인차량 운행이 없습니다`}
                  selectedKey={sel?.id}
                  onRowClick={(r) => setSelected(r.id)}
                  columns={[
                    { key: 'date', label: '운행일', render: (r) => md(r.start) },
                    { key: 'doc', label: '업무 문서번호', render: (r) => r.d.document || '-' },
                    { key: 'project', label: '프로젝트', render: (r) => projectMap.get(r.project)?.name || '-' },
                    { key: 'km', label: '거리', render: (r) => km(r.km) },
                    { key: 'total', label: '총액', render: (r) => (r.claimed ? won(r.claim.total) : '경비 미등록') },
                  ]}
                />
              </>
            )}
          </AsyncView>
          <div className="dk-split">
            <Button disabled={!sel} onClick={() => go('adm-trip', { id: sel.id })}>증빙 상세</Button>
            <DownloadButton path={`/exports/personal?month=${month}&driver=${driver}`} filename={`개인경비_${person?.name}_${month}.xlsx`} disabled={!claims.data?.rows.some((r) => r.claimed)}>개인 정산서 다운로드 (.xlsx)</DownloadButton>
          </div>
        </Panel>
      )}
    </>
  );
}

function RatePanel({ month, setMonth, state, onSaved, api, people, driver, setDriver }) {
  const current = state.data?.rate;
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setValue(current != null ? String(current) : ''); setError(null); }, [current, month]);
  const n = Number(value);
  const invalid = value === '' || !Number.isInteger(n) || n <= 0 || n > 10000;
  const loading = state.loading || current == null;

  async function save() {
    setBusy(true); setError(null);
    try { await api.put(`/rates/${month}`, { rate: n }); onSaved(); } catch (e) { setError(e); } finally { setBusy(false); }
  }
  return (
    <Panel>
      <MonthPicker month={month} onChange={setMonth} label="정산 월" />
      <Field label="직원 검색" icon="users">
        <Select value={driver ?? ''} onChange={(v) => setDriver(v == null ? null : Number(v))} options={people.map((u) => [u.id, `${u.name} · ${u.dept}`])} placeholder={people.length ? undefined : '개인차량 등록 직원 없음'} />
      </Field>
      <Field label="적용 단가 (원/km)" icon="doc" error={value !== '' && invalid ? '1~10,000 사이 정수로 입력하세요' : null}>
        <Input inputMode="numeric" value={value} placeholder={current == null ? '불러오는 중' : undefined} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ''))} />
      </Field>
      {state.error && <Notice tone="danger">{errorText(state.error)}</Notice>}
      {error && <Notice tone="danger">{errorText(error)}</Notice>}
      <Button variant="primary" disabled={busy || loading || invalid || n === current} onClick={save}>{busy ? '저장 중' : '이번 달 단가 저장'}</Button>
      <p className="dk-muted" style={{ margin: 0 }}>바꾼 단가는 이후 등록되는 경비부터 적용되고, 이미 등록된 경비는 등록 당시 단가를 유지합니다.</p>
    </Panel>
  );
}
