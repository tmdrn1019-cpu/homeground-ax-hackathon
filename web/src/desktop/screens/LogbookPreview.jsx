// S35 법인 운행기록부 미리보기 (관리자) — 원본 시안 S35.png 기준 상단 조건·대상 + 하단 12열 표·주유 합계·2버튼 바
import { useEffect, useMemo, useState } from 'react';
import {
  useDesktop, useAsync, PageHead, Panel, Button, Field, Input, Select,
  DataTable, KV, Notice, DownloadButton, AsyncView, Empty,
} from '../ui.jsx';
import { km, monthLabel, num, todayKst, won } from '../lib/format.mjs';
import { buildLogbookRows, logbookExportPath, summarizeLogbook } from './trips/logic.mjs';

function daysInMonth(month) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) return 31;
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export default function LogbookPreview() {
  const { api, go, vehicles, userMap } = useDesktop();
  const corporateVehicles = useMemo(() => vehicles.filter((v) => v.owner == null), [vehicles]);

  const [vehicleId, setVehicleId] = useState(() => (corporateVehicles[0] ? String(corporateVehicles[0].id) : ''));
  const [month, setMonth] = useState(() => todayKst().slice(0, 7));
  const [day, setDay] = useState('');

  useEffect(() => {
    if (!vehicleId && corporateVehicles.length > 0) {
      setVehicleId(String(corporateVehicles[0].id));
    }
  }, [vehicleId, corporateVehicles]);

  const maxDay = useMemo(() => daysInMonth(month), [month]);
  useEffect(() => {
    if (day && Number(day) > maxDay) setDay('');
  }, [day, maxDay]);

  const selectedVehicle = useMemo(
    () => corporateVehicles.find((v) => String(v.id) === String(vehicleId)) || null,
    [corporateVehicles, vehicleId],
  );

  const dataState = useAsync(async () => {
    if (!vehicleId || !month) return { checked: [], all: [] };
    const [checked, all] = await Promise.all([
      api.get(`/trips?vehicle=${vehicleId}&month=${month}&review=checked`),
      api.get(`/trips?vehicle=${vehicleId}&month=${month}`),
    ]);
    return { checked, all };
  }, [api, vehicleId, month]);

  const rows = useMemo(
    () => buildLogbookRows(dataState.data?.checked || [], { day, userMap }),
    [dataState.data, day, userMap],
  );

  const summary = useMemo(
    () => summarizeLogbook(rows, dataState.data?.all || [], day),
    [rows, dataState.data, day],
  );

  const vehicleOptions = useMemo(
    () => corporateVehicles.map((v) => [String(v.id), `${v.model} · ${v.plate}`]),
    [corporateVehicles],
  );

  const dayOptions = useMemo(
    () => Array.from({ length: maxDay }, (_, i) => [String(i + 1), `${i + 1}일`]),
    [maxDay],
  );

  const columns = useMemo(() => [
    { key: 'startDate', label: '출발일', width: 64 },
    { key: 'startTime', label: '시각', width: 58 },
    { key: 'stopDate', label: '도착일', width: 64 },
    { key: 'stopTime', label: '시각', width: 58 },
    { key: 'dept', label: '부서', width: 72 },
    { key: 'driverName', label: '성명', width: 68 },
    { key: 'odo1', label: '주행 전', align: 'right', width: 76, render: (r) => num(r.odo1) },
    { key: 'odo2', label: '주행 후', align: 'right', width: 76, render: (r) => num(r.odo2) },
    { key: 'km', label: '거리', align: 'right', width: 60, render: (r) => num(r.km) },
    { key: 'destination', label: '목적지', width: 76 },
    { key: 'fuelText', label: '주유', width: 108 },
    { key: 'cardText', label: '카드', width: 56 },
  ], []);

  const exportPath = logbookExportPath({ month, vehicle: vehicleId, day });
  const exportFilename = selectedVehicle
    ? `운행기록부_${selectedVehicle.plate}_${month}.xlsx`
    : `운행기록부_${month}.xlsx`;

  const sheetTitle = selectedVehicle
    ? `업무용 차량 운행기록부 (${selectedVehicle.plate} / ${selectedVehicle.model})`
    : '업무용 차량 운행기록부';

  return (
    <>
      <PageHead title="법인 운행기록부 미리보기" icon="send" />

      <Panel>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Field label="차량 (필수)" icon="car">
            <Select
              value={vehicleId}
              onChange={(v) => setVehicleId(v ?? '')}
              options={vehicleOptions}
              placeholder="차량을 선택하세요"
            />
          </Field>

          <div className="dk-grid dk-grid-2" style={{ gap: 12 }}>
            <Field label="출력 기간 (정산 월)" icon="doc">
              <Input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </Field>
            <Field label="일자 (선택)" icon="calendar">
              <Select
                value={day}
                onChange={(v) => setDay(v ?? '')}
                options={dayOptions}
                placeholder="전체 일자"
              />
            </Field>
          </div>

          {vehicleId && dataState.data && (
            <>
              <KV
                items={[
                  ['출력 대상', `확인된 운행 ${summary.count}건 (총 ${km(summary.totalKm)})`, 'doc'],
                  ['확인 안 된 운행', `${summary.unconfirmedCount}건`, 'alert'],
                ]}
              />
              {summary.overLimit && (
                <Notice tone="danger">
                  한 양식에 출력할 수 있는 최대 건수(27건)를 넘었습니다 ({summary.count}건). 일자를 선택해 기간을 나눠 주세요.
                </Notice>
              )}
              {summary.unconfirmedCount > 0 && (
                <Notice tone="info">
                  {monthLabel(month)}{day ? ` ${day}일` : ''}에 확인되지 않은 운행이 {summary.unconfirmedCount}건 있습니다. 확인 완료 처리된 운행만 엑셀에 포함됩니다.
                </Notice>
              )}
            </>
          )}
        </div>
      </Panel>

      {!vehicleId ? (
        <Panel><Empty text="법인차량을 선택하면 운행기록부 미리보기가 표시됩니다" /></Panel>
      ) : (
        <AsyncView state={dataState}>
          {() => (
            <Panel title={sheetTitle} icon="car">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <DataTable
                  columns={columns}
                  rows={rows}
                  emptyText="출력할 확인 완료 운행이 없습니다"
                />

                <KV
                  items={[
                    ['주유 금액', won(summary.fuelAmount), 'fuel'],
                  ]}
                />

                <p className="dk-muted" style={{ margin: 0 }}>
                  출력 파일에서는 날짜와 시간이 구분되며 주유량과 금액이 한 칸에 표시됩니다.
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Button onClick={() => go('adm-trips')}>닫기</Button>
                  <DownloadButton
                    path={exportPath}
                    filename={exportFilename}
                    disabled={!vehicleId || rows.length === 0}
                  >
                    운행기록부 다운로드 (.xlsx)
                  </DownloadButton>
                </div>
              </div>
            </Panel>
          )}
        </AsyncView>
      )}
    </>
  );
}
