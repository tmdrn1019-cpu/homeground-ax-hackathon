// S26 내 개인차량 운행기록: 본인 월별 개인 기록과 청구액.
import { useState } from 'react';
import { useDesktop, useAsync, AsyncView, PageHead, Panel, DataTable, Badge, KV, Button, DownloadButton, Notice } from '../ui.jsx';
import { REVIEW } from '../lib/model.mjs';
import { fmtDate, fmtTime, kstParts, km, won } from '../lib/format.mjs';
import { loadClaims, routeOf } from './expense/claims.mjs';
import MonthPicker, { useMonth } from './expense/MonthPicker.jsx';

export default function EmployeeTrips() {
  const { api, actor, vehicleMap, projectMap, go } = useDesktop();
  const [month, setMonth] = useMonth();
  const [selected, setSelected] = useState(null);
  const state = useAsync(() => loadClaims(api, { month, vehicleMap }), [api, month, vehicleMap]);

  return (
    <>
      <PageHead title="내 개인차량 운행기록" icon="car" />
      <Panel>
        <MonthPicker month={month} onChange={(m) => { setMonth(m); setSelected(null); }} />
        <div className="dk-split">
          <Button onClick={state.reload}>조회</Button>
          <Button onClick={() => go('emp-expense')}>정산서 미리보기</Button>
          <DownloadButton path={`/exports/personal?month=${month}`} filename={`개인경비_${actor.name}_${month}.xlsx`} disabled={!state.data?.rows.some((r) => r.claimed)}>개인경비 엑셀 다운로드</DownloadButton>
        </div>
      </Panel>
      <AsyncView state={state}>
        {({ rows, totals }) => {
          const sel = rows.find((r) => r.id === selected) || rows[rows.length - 1];
          return (
            <>
              <Panel>
                <DataTable
                  rows={[...rows].reverse()}
                  emptyText="이 달의 개인차량 운행이 없습니다"
                  selectedKey={sel?.id}
                  onRowClick={(r) => setSelected(r.id)}
                  columns={[
                    { key: 'date', label: '날짜', render: (r) => fmtDate(r.start) },
                    { key: 'purpose', label: '업무', render: (r) => r.d.purpose?.replace(/\s+/g, '') || '-' },
                    { key: 'project', label: '프로젝트', render: (r) => projectMap.get(r.project)?.name || '-' },
                    { key: 'route', label: '경로', render: routeOf },
                    { key: 'km', label: '거리', render: (r) => km(r.km) },
                    { key: 'total', label: '청구액', render: (r) => (r.claimed ? won(r.claim.total) : '경비 미등록') },
                    { key: 'review', label: '상태', render: (r) => <Badge tone={REVIEW[r.review]?.tone}>{REVIEW[r.review]?.label || r.review}</Badge> },
                  ]}
                />
                {rows.length > 0 && <KV items={[[`월간 합계 · ${km(totals.km)}`, won(totals.total), 'doc', true]]} />}
              </Panel>
              {sel && <TripSide trip={sel} />}
            </>
          );
        }}
      </AsyncView>
    </>
  );
}

function TripSide({ trip }) {
  // 재촬영하면 사진이 여러 장. 서버처럼 가장 최근(id 최대) 사진을 쓴다.
  const start = trip.photos?.filter((p) => p.kind === 'start').at(-1);
  const end = trip.photos?.filter((p) => p.kind === 'end').at(-1);
  // 촬영 시각(EXIF)이 없으면 '미확인'과 업로드 시각을 따로 보여 준다.
  const shot = (label, p) => (!p ? [label, '-', 'doc'] : p.captured ? [label, fmtTime(p.captured), 'doc'] : [`${label} / 업로드`, `미확인 / ${fmtTime(p.uploaded)}`, 'doc']);
  const extraLabel = (Number(trip.d.holiday) || 0) + (Number(trip.d.other) || 0) ? '통행료 · 주차료 · 일비 외' : '통행료 · 주차료 · 일비';
  return (
    <div className="dk-grid dk-grid-2">
      <Panel title={`선택한 운행 · ${fmtDay(trip.start)}`} icon="send">
        <KV items={[
          ['업무 문서번호', trip.d.document || '-', 'doc'],
          shot('출발 촬영', start),
          shot('도착 촬영', end),
        ]} />
      </Panel>
      <Panel title="비용 상세" icon="doc">
        <KV items={[
          ['유류환산', won(trip.claim.fuel), 'doc'],
          [extraLabel, won(trip.claim.extras), 'parking'],
          ['청구액', won(trip.claim.total), 'doc', true],
        ]} />
        {!trip.claimed && <Notice tone="warning">경비가 아직 등록되지 않아 엑셀에서 빠집니다.</Notice>}
      </Panel>
    </div>
  );
}

function fmtDay(iso) {
  const p = kstParts(iso);
  return p ? `${Number(p.m)}월 ${Number(p.d)}일` : '-';
}
