// S32 운행 검증(법인) · S34 개인차량 증빙 재확인 · S33 기록 수정/이력 통합
// 원본 시안 S32.png(상단 출발/도착 2패널 + 하단 정보·버튼 바) 및 S34.png(상단 경고·요약 + 중단 출발/도착 2패널 + 하단 버튼 바) 반영
import { useMemo, useState } from 'react';
import {
  useDesktop, useAsync, PageHead, Panel, Button, Badge, KV,
  Notice, Photo, PhotoCompare, Modal, Field, Input, AsyncView,
} from '../ui.jsx';
import { FLAG_LABEL, REVIEW, claimOf, errorText, flagsOf, isPersonalTrip, parseDetails } from '../lib/model.mjs';
import { fmtDateTime, fmtTime, km, monthKey, monthsBetween, shiftMonth, todayKst, won } from '../lib/format.mjs';
import {
  buildTripsQuery, continuityComparison, filterAndSortTrips, findNextReviewTripId,
  findPreviousTrip, latestPhoto, loadTripFilter, mergeUniqueTrips, odoDiffMessage, routeText,
} from './trips/logic.mjs';
import { EditHistoryList, EditTripModal } from './trips/EditTripModal.jsx';

export default function TripReview({ params }) {
  const tripId = Number(params?.id);
  const { api, go, toast, userMap, vehicleMap, projectMap } = useDesktop();
  const storage = typeof window !== 'undefined' ? window.sessionStorage : null;

  const [compareOpen, setCompareOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [attentionReason, setAttentionReason] = useState('');
  const [attentionError, setAttentionError] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [bannerError, setBannerError] = useState(null);

  const detailState = useAsync(async () => {
    const t = await api.get(`/trips/${tripId}`);
    const month = monthKey(t.start);
    let prevTrip = null;
    if (month && t.vehicle != null) {
      try {
        const sameMonth = await api.get(`/trips?vehicle=${t.vehicle}&month=${month}`);
        prevTrip = findPreviousTrip(sameMonth, t);
        if (!prevTrip) {
          const prevMonth = await api.get(`/trips?vehicle=${t.vehicle}&month=${shiftMonth(month, -1)}`);
          prevTrip = findPreviousTrip(prevMonth, t);
        }
      } catch {
        prevTrip = null;
      }
    }
    let rate = 190;
    if (isPersonalTrip(t, vehicleMap) && month) {
      try {
        const r = await api.get(`/rates/${month}`);
        if (r?.rate) rate = r.rate;
      } catch {
        rate = 190;
      }
    }
    return { trip: t, prevTrip, rate };
  }, [api, tripId]);

  const trip = detailState.data?.trip || null;
  const prevTrip = detailState.data?.prevTrip || null;
  const rate = detailState.data?.rate ?? 190;

  const isPersonal = useMemo(() => (trip ? isPersonalTrip(trip, vehicleMap) : false), [trip, vehicleMap]);
  const details = useMemo(() => parseDetails(trip), [trip]);
  const flags = useMemo(() => flagsOf(trip), [trip]);
  const startPhoto = useMemo(() => latestPhoto(trip?.photos, 'start'), [trip]);
  const endPhoto = useMemo(() => latestPhoto(trip?.photos, 'end'), [trip]);
  const receiptPhoto = useMemo(() => latestPhoto(trip?.photos, 'receipt'), [trip]);

  const startDiffMsg = useMemo(() => odoDiffMessage('출발', startPhoto?.first_odo, trip?.odo1), [startPhoto, trip]);
  const endDiffMsg = useMemo(() => odoDiffMessage('도착', endPhoto?.first_odo, trip?.odo2), [endPhoto, trip]);
  const continuity = useMemo(() => continuityComparison(prevTrip, trip?.odo1), [prevTrip, trip]);
  const claim = useMemo(() => (trip && isPersonal ? claimOf(trip, rate) : null), [trip, isPersonal, rate]);

  const driver = trip ? userMap.get(trip.driver) : null;
  const vehicle = trip ? vehicleMap.get(trip.vehicle) : null;
  const project = trip ? projectMap.get(trip.project) : null;

  const compareItems = useMemo(() => {
    if (!trip) return [];
    const buildLines = (photo, odo) => {
      const lines = [
        ['AI 최초 인식', photo?.first_odo != null ? km(photo.first_odo) : '수기 입력'],
        ['직원 확인값', km(odo)],
      ];
      if (isPersonal) {
        lines.push(['촬영 시각', photo?.captured ? fmtDateTime(photo.captured) : '미확인']);
        lines.push(['업로드 시각', photo?.uploaded ? fmtDateTime(photo.uploaded) : '-']);
      }
      return lines;
    };
    return [
      { id: startPhoto?.id ?? null, title: `출발 사진 (${fmtDateTime(trip.start)})`, lines: buildLines(startPhoto, trip.odo1) },
      { id: endPhoto?.id ?? null, title: `도착 사진 (${fmtDateTime(trip.stop)})`, lines: buildLines(endPhoto, trip.odo2) },
    ];
  }, [trip, startPhoto, endPhoto, isPersonal]);

  async function goNextUnconfirmed() {
    const filter = loadTripFilter(storage, todayKst());
    const months = filter.from && filter.to && filter.from <= filter.to
      ? monthsBetween(filter.from, filter.to)
      : [monthKey(trip?.start) || todayKst().slice(0, 7)];
    try {
      const lists = await Promise.all(
        months.map((month) => api.get(buildTripsQuery({
          month,
          vehicle: filter.vehicle,
          driver: filter.driver,
          review: filter.review,
        }))),
      );
      const sorted = filterAndSortTrips(mergeUniqueTrips(lists), filter, vehicleMap);
      const nextId = findNextReviewTripId(sorted, tripId);
      if (nextId != null) {
        go('adm-trip', { id: nextId });
        return;
      }
    } catch {
      // 목록 조회 실패 시 목록 화면으로 복귀
    }
    toast('남은 미확인 운행이 없어 목록으로 이동합니다.', 'info');
    go('adm-trips');
  }

  async function handleApproveAndNext() {
    if (!trip || actionBusy) return;
    setActionBusy(true);
    setBannerError(null);
    try {
      await api.patch(`/trips/${trip.id}/review`, {
        version: trip.version,
        review: 'checked',
        reason: '검증 완료',
      });
      toast('검증 완료 처리되었습니다.', 'success');
      await goNextUnconfirmed();
    } catch (err) {
      const msg = errorText(err);
      setBannerError(msg);
      toast(msg, 'danger');
      if (err.status === 409 && err.detail === 'STALE') {
        detailState.reload();
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleAttentionSubmit() {
    if (!trip || actionBusy) return;
    const reason = attentionReason.trim();
    if (!reason) {
      setAttentionError('재확인 요청 사유를 입력해 주세요.');
      return;
    }
    setActionBusy(true);
    setAttentionError(null);
    setBannerError(null);
    try {
      await api.patch(`/trips/${trip.id}/review`, {
        version: trip.version,
        review: 'attention',
        reason,
      });
      setAttentionOpen(false);
      setAttentionReason('');
      toast('직원에게 재확인 요청을 등록했습니다.', 'warning');
      await detailState.reload();
    } catch (err) {
      const msg = errorText(err);
      setAttentionError(msg);
      setBannerError(msg);
      toast(msg, 'danger');
      if (err.status === 409 && err.detail === 'STALE') {
        detailState.reload();
      }
    } finally {
      setActionBusy(false);
    }
  }

  const pageTitle = trip
    ? (isPersonal ? '개인차량 증빙 재확인' : `운행 검증 · ${driver?.name || `#${trip.driver}`}`)
    : '운행 검증';

  const sameOrZeroWarning = flags.includes('SAME_PHOTO') || (isPersonal && flags.includes('ZERO'));
  const zeroOnlyWarning = !sameOrZeroWarning && flags.includes('ZERO');

  const topActions = (
    <>
      <Button variant="ghost" onClick={() => go('adm-trips')}>목록으로</Button>
      {trip && (
        <>
          <Button variant="ghost" onClick={() => setHistoryOpen((v) => !v)}>
            수정 이력 ({trip.edits?.length || 0})
          </Button>
          <Button onClick={() => { setBannerError(null); setEditOpen(true); }}>기록 수정</Button>
          <Button onClick={() => { setAttentionError(null); setAttentionReason(''); setAttentionOpen(true); }}>
            직원에게 재확인 요청
          </Button>
          <Button variant="primary" disabled={actionBusy} onClick={handleApproveAndNext}>
            {actionBusy ? '처리 중' : '검증 완료 후 다음 건'}
          </Button>
        </>
      )}
    </>
  );

  const continuityNode = (
    <span className="dk-badges">
      <span>{continuity.text}</span>
      {continuity.status === 'match' && <Badge tone="success">일치</Badge>}
      {continuity.status === 'mismatch' && <Badge tone="warning">불일치</Badge>}
    </span>
  );

  return (
    <>
      <PageHead title={pageTitle} icon={isPersonal ? 'car' : 'send'} actions={topActions}>
        {trip && (
          <div className="dk-badges" style={{ marginTop: 8 }}>
            <Badge tone={isPersonal ? 'neutral' : 'info'}>{isPersonal ? '개인차량' : '법인차량'}</Badge>
            <Badge tone={REVIEW[trip.review]?.tone || 'neutral'}>{REVIEW[trip.review]?.label || trip.review}</Badge>
            {flags.map((f) => (
              <Badge key={f} tone={f === 'SAME_PHOTO' || f === 'ZERO' || f === 'ISSUE_REPORTED' ? 'danger' : 'warning'}>
                {FLAG_LABEL[f] || f}
              </Badge>
            ))}
          </div>
        )}
      </PageHead>

      {bannerError && <Notice tone="danger">{bannerError}</Notice>}

      <AsyncView state={detailState}>
        {() => (isPersonal ? (
          <>
            {/* S34 개인차량 증빙 재확인 레이아웃: 상단 요약 + 중단 출발/도착 사진 + 하단 버튼 바 */}
            <Panel>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {String(trip.issue_report || '').trim() && (
                  <Notice tone="danger">
                    <strong>반납 시 보고된 차량 문제사항:</strong> {trip.issue_report}
                  </Notice>
                )}
                {sameOrZeroWarning && (
                  <Notice tone="warning">같은 사진이 두 번 등록됐습니다. 0 km가 맞는지 확인하세요.</Notice>
                )}
                {continuity.status === 'mismatch' && (
                  <Notice tone="warning">
                    직전 반납 누적거리({km(continuity.prevOdo)})와 출발 누적거리({km(trip.odo1)})가 {continuity.text.split('· ')[1]}입니다.
                  </Notice>
                )}
                <KV
                  items={[
                    ['최초 인식 · 출발 / 도착', `${startPhoto?.first_odo != null ? km(startPhoto.first_odo) : '수기 입력'} / ${endPhoto?.first_odo != null ? km(endPhoto.first_odo) : '수기 입력'}`, 'doc'],
                    ['최종 입력 · 출발 / 도착', `${km(trip.odo1)} / ${km(trip.odo2)}`, 'doc'],
                    ['운행거리', km(trip.km), 'gauge', true],
                    ['업무 문서번호', details.document || '-', 'doc'],
                    ['운전자', driver ? `${driver.name} · ${driver.dept}` : `#${trip.driver}`, 'user'],
                    ['차량 · 경로', `${vehicle ? `${vehicle.model} · ${vehicle.plate}` : `#${trip.vehicle}`} (${routeText(trip)})`, 'car'],
                    ['프로젝트', project ? `${project.name} (${project.code})` : `#${trip.project}`, 'folder'],
                    ['직전 반납 거리', continuityNode, 'gauge'],
                    claim && ['경비 청구액', `${won(claim.total)} (유류환산 ${won(claim.fuel)} + 기타 ${won(claim.extras)})`, 'wallet', true],
                  ]}
                />
              </div>
            </Panel>

            <div className="dk-grid dk-grid-2">
              <Panel title={`출발 사진 · ${fmtTime(trip.start)}`} icon="camera">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Photo id={startPhoto?.id ?? null} alt="출발 계기판 사진" onOpen={() => setCompareOpen(true)} />
                  <KV
                    items={[
                      ['촬영 시각', startPhoto?.captured ? fmtDateTime(startPhoto.captured) : <Badge tone="warning">미확인</Badge>, 'clock'],
                      ['업로드', startPhoto?.uploaded ? fmtDateTime(startPhoto.uploaded) : '-', 'doc'],
                      ['AI 최초 인식', startPhoto?.first_odo != null ? km(startPhoto.first_odo) : <Badge tone="warning">수기 입력</Badge>, 'doc'],
                      [startDiffMsg ? '직원 수정값' : '직원 확인값', km(trip.odo1), 'users'],
                    ]}
                  />
                  {startDiffMsg && <Notice tone="warning">{startDiffMsg}</Notice>}
                </div>
              </Panel>

              <Panel title={`도착 사진 · ${fmtTime(trip.stop)}`} icon="camera">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Photo id={endPhoto?.id ?? null} alt="도착 계기판 사진" onOpen={() => setCompareOpen(true)} />
                  <KV
                    items={[
                      ['촬영 시각', endPhoto?.captured ? fmtDateTime(endPhoto.captured) : <Badge tone="warning">미확인</Badge>, 'clock'],
                      ['업로드', endPhoto?.uploaded ? fmtDateTime(endPhoto.uploaded) : '-', 'doc'],
                      ['AI 최초 인식', endPhoto?.first_odo != null ? km(endPhoto.first_odo) : <Badge tone="warning">수기 입력</Badge>, 'doc'],
                      [endDiffMsg ? '직원 수정값' : '직원 확인값', km(trip.odo2), 'users'],
                    ]}
                  />
                  {endDiffMsg && <Notice tone="warning">{endDiffMsg}</Notice>}
                </div>
              </Panel>
            </div>

            <Panel>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
                <Button onClick={() => setCompareOpen(true)}>원본 대조</Button>
                <Button onClick={() => { setAttentionError(null); setAttentionReason(''); setAttentionOpen(true); }}>
                  직원에게 재확인 요청
                </Button>
                <Button variant="primary" onClick={() => { setBannerError(null); setEditOpen(true); }}>
                  기록 수정
                </Button>
              </div>
            </Panel>

            {historyOpen && (
              <Panel
                title={`수정 이력 (${trip.edits?.length || 0}건)`}
                actions={<Button variant="ghost" onClick={() => setHistoryOpen(false)}>접기</Button>}
              >
                <EditHistoryList edits={trip.edits} userMap={userMap} />
              </Panel>
            )}
          </>
        ) : (
          <>
            {/* S32 법인차량 운행 검증 레이아웃: 상단 출발/도착 2패널 + 하단 정보·버튼 바 */}
            {String(trip.issue_report || '').trim() && (
              <Notice tone="danger">
                <strong>반납 시 보고된 차량 문제사항:</strong> {trip.issue_report}
              </Notice>
            )}
            {sameOrZeroWarning && (
              <Notice tone="danger">같은 사진이 두 번 등록됐습니다. 0 km가 맞는지 확인하세요.</Notice>
            )}
            {zeroOnlyWarning && (
              <Notice tone="warning">운행거리가 0 km입니다. 출발·도착 계기판을 확인하세요.</Notice>
            )}
            {continuity.status === 'mismatch' && (
              <Notice tone="warning">
                직전 반납 누적거리({km(continuity.prevOdo)})와 출발 누적거리({km(trip.odo1)})가 {continuity.text.split('· ')[1]}입니다.
              </Notice>
            )}

            <div className="dk-grid dk-grid-2">
              <Panel
                title={`출발  ${fmtTime(trip.start)}`}
                icon="doc"
                actions={<Button variant="ghost" onClick={() => setCompareOpen(true)}>확대 비교</Button>}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Photo id={startPhoto?.id ?? null} alt="출발 계기판 사진" onOpen={() => setCompareOpen(true)} />
                  <KV
                    items={[
                      ['AI 최초 인식', startPhoto?.first_odo != null ? km(startPhoto.first_odo) : <Badge tone="warning">수기 입력</Badge>, 'doc'],
                      [startDiffMsg ? '직원 수정값' : '직원 확인값', km(trip.odo1), 'users'],
                    ]}
                  />
                  {startDiffMsg && <Notice tone="warning">{startDiffMsg}</Notice>}
                </div>
              </Panel>

              <Panel
                title={`도착  ${fmtTime(trip.stop)}`}
                icon="doc"
                actions={<Button variant="ghost" onClick={() => setCompareOpen(true)}>확대 비교</Button>}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Photo id={endPhoto?.id ?? null} alt="도착 계기판 사진" onOpen={() => setCompareOpen(true)} />
                  <KV
                    items={[
                      ['AI 최초 인식', endPhoto?.first_odo != null ? km(endPhoto.first_odo) : <Badge tone="warning">수기 입력</Badge>, 'doc'],
                      [endDiffMsg ? '직원 수정값' : '직원 확인값', km(trip.odo2), 'users'],
                    ]}
                  />
                  {endDiffMsg && <Notice tone="warning">{endDiffMsg}</Notice>}
                  <KV items={[['운행거리', km(trip.km), 'gauge', true]]} />
                </div>
              </Panel>
            </div>

            <Panel>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div className={receiptPhoto ? 'dk-grid dk-grid-side' : ''}>
                  <KV
                    items={[
                      [vehicle ? `${vehicle.model} · ${vehicle.plate}` : `차량 #${trip.vehicle}`, routeText(trip), 'doc'],
                      ['운전자 · 일시', `${driver ? `${driver.name} · ${driver.dept}` : `#${trip.driver}`} (${fmtDateTime(trip.start)} – ${fmtTime(trip.stop)})`, 'user'],
                      ['프로젝트', project ? `${project.name} (${project.code})` : `#${trip.project}`, 'folder'],
                      ['직전 반납 거리', continuityNode, 'gauge'],
                      [
                        details.card ? `주유 · ${details.card === 'corporate' ? '법인카드' : '개인카드'}` : '주유 내역',
                        details.liters != null || details.amount != null
                          ? `${details.liters ?? '-'} L / ${won(details.amount)}`
                          : '없음',
                        'fuel',
                      ],
                      String(trip.issue_report || '').trim() && [
                        '반납 시 문제사항',
                        <span style={{ color: '#B42318', fontWeight: 700 }}>{trip.issue_report}</span>,
                        'doc',
                      ],
                    ]}
                  />
                  {receiptPhoto && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <span className="dk-label">주유 영수증</span>
                      <Photo id={receiptPhoto.id} alt="주유 영수증 사진" onOpen={() => setReceiptOpen(true)} />
                    </div>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
                  <Button onClick={() => setHistoryOpen((v) => !v)}>수정 이력 ({trip.edits?.length || 0})</Button>
                  <Button onClick={() => { setBannerError(null); setEditOpen(true); }}>기록 수정</Button>
                  <Button variant="primary" disabled={actionBusy} onClick={handleApproveAndNext}>
                    {actionBusy ? '처리 중' : '검증 완료 후 다음 건'}
                  </Button>
                </div>
              </div>
            </Panel>

            {historyOpen && (
              <Panel
                title={`수정 이력 (${trip.edits?.length || 0}건)`}
                actions={<Button variant="ghost" onClick={() => setHistoryOpen(false)}>접기</Button>}
              >
                <EditHistoryList edits={trip.edits} userMap={userMap} />
              </Panel>
            )}
          </>
        ))}
      </AsyncView>

      {compareOpen && trip && (
        <PhotoCompare items={compareItems} onClose={() => setCompareOpen(false)} />
      )}

      {receiptOpen && receiptPhoto && (
        <PhotoCompare
          items={[{
            id: receiptPhoto.id,
            title: '주유 영수증',
            lines: [
              ['주유량', details.liters != null ? `${details.liters} L` : '-'],
              ['주유 금액', won(details.amount)],
              ['결제 카드', details.card === 'corporate' ? '법인카드' : details.card === 'personal' ? '개인카드' : '-'],
            ],
          }]}
          onClose={() => setReceiptOpen(false)}
        />
      )}

      {editOpen && trip && (
        <EditTripModal
          trip={trip}
          startPhoto={startPhoto}
          endPhoto={endPhoto}
          api={api}
          onOpenCompare={() => setCompareOpen(true)}
          onSaved={() => {
            setEditOpen(false);
            setHistoryOpen(true);
            setBannerError(null);
            toast('운행 기록이 수정되었습니다.', 'success');
            detailState.reload();
          }}
          onStale={(msg) => {
            setBannerError(msg);
            toast(msg, 'danger');
            detailState.reload();
          }}
          onClose={() => setEditOpen(false)}
        />
      )}

      {attentionOpen && trip && (
        <Modal
          title="직원에게 재확인 요청"
          onClose={() => !actionBusy && setAttentionOpen(false)}
          footer={(
            <>
              <Button onClick={() => setAttentionOpen(false)} disabled={actionBusy}>취소</Button>
              <Button variant="primary" disabled={actionBusy} onClick={handleAttentionSubmit}>
                {actionBusy ? '요청 중' : '재확인 요청 보내기'}
              </Button>
            </>
          )}
        >
          {attentionError && <Notice tone="danger">{attentionError}</Notice>}
          <p className="dk-muted" style={{ margin: 0 }}>
            운행 상태를 재확인으로 변경하고 직원에게 보완을 요청합니다.
          </p>
          <Field label="재확인 요청 사유 (필수)">
            <Input
              value={attentionReason}
              placeholder="예: 출발·도착 사진이 동일합니다. 도착 계기판 사진을 다시 등록해 주세요."
              onChange={(e) => setAttentionReason(e.target.value)}
              autoFocus
            />
          </Field>
        </Modal>
      )}
    </>
  );
}
