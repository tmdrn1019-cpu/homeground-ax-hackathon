// 4절: 직원 예약 화면용 경제적 차량 추천 카드
// 직원이 입력한 예상 왕복거리 또는 동일 구간 과거 왕복거리 중앙값을 사용하며, 가용 차량만 비교한다(확정된 타인 예약 유지).
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  Field,
  Icon,
  Input,
  Modal,
  Notice,
  Panel,
  useAsync,
  useDesktop,
} from '../../ui.jsx';
import { km, num, won } from '../../lib/format.mjs';
import {
  DEFAULT_FUEL_PRICES,
  FUEL_TYPES,
  STORAGE_KEYS,
  readStoredJson,
  recommendVehicleForReservation,
} from '../ops/operatingCost.mjs';

export default function EcoRecommendCard({
  startIso,
  stopIso,
  destination,
  selectedVehicleId,
  corporateList,
  reservations,
  onSelectVehicle,
}) {
  const { api, toast } = useDesktop();
  const [inputDistanceKm, setInputDistanceKm] = useState('');
  const [otherModalOpen, setOtherModalOpen] = useState(false);

  // 과거 동일 구간 왕복거리 중앙값 산출용 완료 운행 + 오피넷 실시간 유가 조회 (실패 시 안전 폴백)
  const tripsState = useAsync(
    () => api.get('/trips').catch(() => []),
    [api],
  );
  const fuelRegion = useMemo(() => readStoredJson(STORAGE_KEYS.fuelRegion, '00'), []);
  const liveFuelState = useAsync(
    () => api.get(`/fuel-prices?sido=${encodeURIComponent(fuelRegion)}`).catch(() => null),
    [api, fuelRegion],
  );

  const fuelPriceMode = useMemo(() => readStoredJson(STORAGE_KEYS.fuelPriceMode, 'opinet'), []);
  const storedFuelPrices = useMemo(() => readStoredJson(STORAGE_KEYS.fuelPrices, null), []);

  const fuelPrices = useMemo(() => {
    if (fuelPriceMode === 'custom' && storedFuelPrices) {
      return { ...DEFAULT_FUEL_PRICES, ...storedFuelPrices };
    }
    if (liveFuelState.data?.prices) {
      return { ...DEFAULT_FUEL_PRICES, ...liveFuelState.data.prices };
    }
    if (storedFuelPrices) {
      return { ...DEFAULT_FUEL_PRICES, ...storedFuelPrices };
    }
    return { ...DEFAULT_FUEL_PRICES };
  }, [fuelPriceMode, storedFuelPrices, liveFuelState.data]);

  const fuelBadgeText = fuelPriceMode === 'custom'
    ? `관리자 단가 · 휘발유 ${won(fuelPrices.gasoline)}`
    : liveFuelState.data?.live
      ? `오피넷 실시간 (${liveFuelState.data.tradeDate}) · 휘발유 ${won(fuelPrices.gasoline)}`
      : `오피넷 참고가 · 휘발유 ${won(fuelPrices.gasoline)} · 경유 ${won(fuelPrices.diesel)}`;
  const vehicleSpecOverrides = useMemo(
    () => readStoredJson(STORAGE_KEYS.vehicleSpecs, {}),
    [],
  );

  const rec = useMemo(
    () =>
      recommendVehicleForReservation({
        startIso,
        stopIso,
        destination,
        inputDistanceKm,
        selectedVehicleId,
        vehicles: corporateList,
        reservations,
        trips: tripsState.data || [],
        vehicleSpecOverrides,
        fuelPrices,
      }),
    [
      startIso,
      stopIso,
      destination,
      inputDistanceKm,
      selectedVehicleId,
      corporateList,
      reservations,
      tripsState.data,
      vehicleSpecOverrides,
      fuelPrices,
    ],
  );

  if (!corporateList.length) return null;

  const isRecommendedSelected =
    rec.recommended && Number(selectedVehicleId) === Number(rec.recommended.vehicle.id);

  function handleSelect(vehicle) {
    onSelectVehicle(vehicle.id);
    toast(`추천 차량(${vehicle.model} · ${vehicle.plate})을 선택했습니다.`, 'success');
  }

  const otherCols = [
    {
      key: 'vehicle',
      label: '가용 차량',
      align: 'left',
      width: 170,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 700, color: 'var(--title)' }}>
            {r.vehicle.model}
            {rec.recommended?.vehicle.id === r.vehicle.id && (
              <span style={{ marginLeft: 6 }}><Badge tone="success">최저 예상 유류비</Badge></span>
            )}
          </span>
          <span className="dk-muted" style={{ fontSize: 12 }}>{r.vehicle.plate} · {r.spec.seats}인승</span>
        </div>
      ),
    },
    {
      key: 'spec',
      label: '유종 · 기준연비',
      width: 150,
      render: (r) => `${FUEL_TYPES[r.spec.fuelType]?.label || r.spec.fuelType} · ${r.spec.efficiency} km/L`,
    },
    {
      key: 'cost',
      label: rec.distanceKm ? `예상 유류비 (${km(rec.distanceKm)})` : '예상 유류비',
      align: 'right',
      width: 150,
      render: (r) => (
        <span style={{ fontWeight: 700, color: 'var(--title)' }}>
          {r.estimatedCostWon != null ? won(r.estimatedCostWon) : '거리 입력 필요'}
        </span>
      ),
    },
    {
      key: 'diff',
      label: '추천 대비 차액',
      align: 'right',
      width: 120,
      render: (r) => {
        if (r.estimatedCostRaw == null || rec.recommended?.estimatedCostRaw == null) return '-';
        const diff = Math.round(r.estimatedCostRaw - rec.recommended.estimatedCostRaw);
        return diff <= 0
          ? <Badge tone="success">기준 최저</Badge>
          : <Badge tone="warning">+{won(diff)}</Badge>;
      },
    },
    {
      key: 'action',
      label: '선택',
      width: 100,
      render: (r) => (
        <Button
          variant={Number(selectedVehicleId) === Number(r.vehicle.id) ? 'secondary' : 'primary'}
          className="dk-btn-sm"
          onClick={() => {
            handleSelect(r.vehicle);
            setOtherModalOpen(false);
          }}
        >
          {Number(selectedVehicleId) === Number(r.vehicle.id) ? '선택됨' : '선택'}
        </Button>
      ),
    },
  ];

  return (
    <>
    <Panel
      title="경제적 차량 추천"
      icon="fuel"
      actions={(
        <div className="dk-badges">
          <Badge tone={liveFuelState.data?.live && fuelPriceMode !== 'custom' ? 'success' : 'info'}>
            {fuelBadgeText}
          </Badge>
          {rec.distanceSource && <Badge tone="neutral">{rec.distanceSource}</Badge>}
        </div>
      )}
    >
      <div className="dk-grid dk-grid-2" style={{ alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rec.recommended ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary)' }}>
                  추천 차량 · {rec.recommended.vehicle.model}
                </span>
                <span className="dk-muted">
                  ({rec.recommended.vehicle.plate} · {rec.recommended.spec.efficiency} km/L)
                </span>
                {isRecommendedSelected && <Badge tone="success">현재 선택됨</Badge>}
              </div>

              {rec.distanceKm != null && rec.recommended.estimatedCostWon != null ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--title)', fontVariantNumeric: 'tabular-nums' }}>
                    왕복 {num(rec.distanceKm)}km 기준 예상 유류비 {won(rec.recommended.estimatedCostWon)}
                  </div>
                  {rec.comparedTo && rec.savingsWon > 0 ? (
                    <div style={{ fontSize: 15, color: 'var(--ok)', fontWeight: 650 }}>
                      같은 시간대에 이용 가능한 {rec.comparedTo.vehicle.model}보다 약 {won(rec.savingsWon)} 저렴합니다.
                    </div>
                  ) : (
                    <div className="dk-muted">
                      같은 시간대에 이용 가능한 법인차 중 연비 효율이 가장 높습니다.
                    </div>
                  )}
                </div>
              ) : (
                <div className="dk-muted">
                  예상 왕복거리를 입력하거나 과거 운행 기록이 있는 목적지를 입력하면 예상 유류비와 절감액을 계산해 드립니다.
                </div>
              )}

              <div className="dk-actions" style={{ marginTop: 4 }}>
                <Button
                  variant={isRecommendedSelected ? 'secondary' : 'primary'}
                  className="dk-btn-sm"
                  onClick={() => handleSelect(rec.recommended.vehicle)}
                >
                  {isRecommendedSelected ? '추천 차량 선택됨' : '추천 차량 예약'}
                </Button>
                <Button
                  variant="secondary"
                  className="dk-btn-sm"
                  onClick={() => setOtherModalOpen(true)}
                >
                  다른 차량 보기 ({num(rec.options.length)}대)
                </Button>
              </div>
            </>
          ) : (
            <Notice tone="warning">
              선택한 시간대에 이용 가능한 법인차량이 없습니다. 시간대를 조정해 주세요. (확정된 타인 예약은 유지됩니다.)
            </Notice>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Field label="예상 왕복거리 (km · 선택 입력)" icon="gauge">
            <Input
              type="number"
              min="1"
              step="1"
              value={inputDistanceKm}
              onChange={(e) => setInputDistanceKm(e.target.value)}
              placeholder={
                rec.distanceKm && !inputDistanceKm
                  ? `자동 추정 ${rec.distanceKm} km (직접 입력 시 우선 적용)`
                  : '예: 200 (비워두면 동일 목적지 과거 중앙값 사용)'
              }
            />
          </Field>
          <div className="dk-actions">
            <span className="dk-muted" style={{ fontSize: 13 }}>빠른 거리 입력:</span>
            {[20, 80, 200].map((presetKm) => (
              <button
                key={presetKm}
                type="button"
                className={`dk-pick ${String(inputDistanceKm) === String(presetKm) ? 'is-on' : ''}`}
                style={{ height: 32, padding: '0 10px', fontSize: 13 }}
                onClick={() => setInputDistanceKm(String(presetKm))}
              >
                왕복 {presetKm}km
              </button>
            ))}
            {inputDistanceKm !== '' && (
              <button
                type="button"
                className="dk-pick"
                style={{ height: 32, padding: '0 10px', fontSize: 13 }}
                onClick={() => setInputDistanceKm('')}
              >
                자동 추정
              </button>
            )}
          </div>
          <span className="dk-muted" style={{ fontSize: 13 }}>
            단일 예약은 가용 차량끼리만 비교하며 확정된 타인의 예약은 변경하지 않습니다.
          </span>
        </div>
      </div>
    </Panel>

      {otherModalOpen && (
        <Modal
          title="같은 시간대 이용 가능 차량 유류비 비교"
          wide
          onClose={() => setOtherModalOpen(false)}
          footer={<Button variant="primary" onClick={() => setOtherModalOpen(false)}>닫기</Button>}
        >
          <Notice tone="info">
            확정된 타인의 예약은 유지하며, 요청 시간대에 즉시 배차 가능한 법인차량만 비교합니다.
            {rec.distanceSource ? ` 거리 출처: ${rec.distanceSource} (${km(rec.distanceKm)})` : ''}
          </Notice>
          <DataTable
            columns={otherCols}
            rows={rec.options}
            rowKey={(r) => r.vehicle.id}
            selectedKey={selectedVehicleId ? Number(selectedVehicleId) : null}
            emptyText="선택한 시간대에 이용 가능한 법인차량이 없습니다."
          />
        </Modal>
      )}
    </>
  );
}
