// S27 개인경비 정산서 미리보기: 엑셀 18열 중 금액 열을 같은 합계로 보여 준다.
import { useDesktop, useAsync, AsyncView, PageHead, Panel, DataTable, KV, Button, DownloadButton, Notice } from '../ui.jsx';
import { kstParts, km, won, num, monthLabel, fmtFullDate } from '../lib/format.mjs';
import { loadClaims, totalsOf } from './expense/claims.mjs';
import { useMonth } from './expense/MonthPicker.jsx';

const md = (iso) => { const p = kstParts(iso); return p ? `${p.m}.${p.d}` : '-'; };
const n = (v) => num(Number(v) || 0);

export default function ExpensePreview() {
  const { api, actor, vehicleMap, go } = useDesktop();
  const [month] = useMonth();
  const state = useAsync(() => loadClaims(api, { month, vehicleMap }), [api, month, vehicleMap]);

  return (
    <>
      <PageHead title="개인경비 정산서 미리보기" icon="doc" />
      <AsyncView state={state}>
        {({ rows, rate }) => {
          const claimed = rows.filter((r) => r.claimed);
          const t = totalsOf(claimed);
          // 등록된 경비는 등록 당시 단가를 유지한다. 한 달에 둘 이상이면 서버가 정산서를 만들지 않는다(MIXED_RATES).
          const rates = [...new Set(claimed.map((r) => r.claim.rate))];
          return (
            <>
              <div className="dk-grid dk-grid-2">
                <Panel>
                  <KV items={[
                    ['사용부서', actor.dept, 'users'],
                    ['작성자', actor.name, 'user'],
                    ['정산 월', monthLabel(month), 'calendar'],
                    ['작성일', fmtFullDate(new Date().toISOString()).replace(/ \S+$/, ''), 'doc'],
                  ]} />
                </Panel>
                <Panel title="금월 유류비 기준" icon="doc">
                  <KV items={[
                    ['단가', `${rates.length ? rates.join(' · ') : rate}원/km`, 'doc'],
                    ['소요거리', km(t.km), 'gauge'],
                    ['월간 합계', won(t.total), 'doc', true],
                  ]} />
                </Panel>
              </div>
              <Panel title="월간 개인경비 지출 내역서" icon="doc">
                {rates.length > 1 && <Notice tone="danger">이 달에 단가가 다른 경비가 섞여 있어 정산서를 내려받을 수 없습니다. 관리자에게 문의하세요.</Notice>}
                {rows.length > claimed.length && <Notice tone="warning">경비가 등록되지 않은 운행 {rows.length - claimed.length}건은 정산서에서 빠집니다.</Notice>}
                <DataTable
                  rows={[...claimed].reverse()}
                  emptyText="정산서에 들어갈 운행이 없습니다"
                  columns={[
                    { key: 'date', label: '날짜', render: (r) => md(r.start) },
                    { key: 'km', label: '거리', render: (r) => num(r.km) },
                    { key: 'fuel', label: '유류환산', render: (r) => num(r.claim.fuel) },
                    { key: 'toll', label: '통행', render: (r) => n(r.d.toll) },
                    { key: 'parking', label: '주차', render: (r) => n(r.d.parking) },
                    { key: 'daily', label: '일비', render: (r) => n(r.d.daily) },
                    { key: 'holiday', label: '휴일', render: (r) => n(r.d.holiday) },
                    { key: 'other', label: '기타', render: (r) => n(r.d.other) },
                    { key: 'sum', label: '합계', render: (r) => num(r.claim.total) },
                  ]}
                />
                <p className="dk-muted" style={{ margin: 0 }}>엑셀에는 업체명과 경로를 포함한 18개 열이 출력됩니다.</p>
                <div className="dk-split">
                  <Button onClick={() => go('emp-trips')}>목록으로</Button>
                  <DownloadButton path={`/exports/personal?month=${month}`} filename={`개인경비_${actor.name}_${month}.xlsx`} disabled={!claimed.length || rates.length > 1}>정산서 다운로드 (.xlsx)</DownloadButton>
                </div>
              </Panel>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}
