// S33 기록 수정 및 변경 이력 모달 — 원본 시안 S33.png 기준 2단 배치(좌: 수정 폼, 우: 계기판·변경 이력)
import { useEffect, useMemo, useState } from 'react';
import { Button, Field, Icon, Input, KV, Modal, Notice, Empty, Photo } from '../../ui.jsx';
import { errorText } from '../../lib/model.mjs';
import { fmtDateTime, km, toLocalInput } from '../../lib/format.mjs';
import { diffEditRecord, validateEditForm } from './logic.mjs';

export function EditHistoryList({ edits, userMap }) {
  const list = useMemo(() => (edits || []).slice().reverse(), [edits]);
  if (!list.length) return <Empty text="수정 이력이 없습니다" />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {list.map((ed) => {
        const actor = userMap?.get?.(ed.actor);
        const actorLabel = actor ? `${actor.name} · ${actor.dept}` : `사용자 #${ed.actor}`;
        const changes = diffEditRecord(ed);
        return (
          <div
            key={ed.id}
            style={{
              padding: '12px 16px',
              borderRadius: 12,
              border: '1px solid var(--blue2)',
              background: 'rgba(245, 248, 254, 0.75)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 14 }}>
              <strong style={{ color: 'var(--title)' }}>{actorLabel}</strong>
              <span className="dk-muted">{fmtDateTime(ed.ts)}</span>
            </div>
            {changes.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, color: 'var(--text)' }}>
                {changes.map((c) => <li key={c.key}>{c.text}</li>)}
              </ul>
            ) : (
              <div className="dk-muted" style={{ fontSize: 14 }}>값 변경 없음</div>
            )}
            <div style={{ fontSize: 14, color: 'var(--muted)' }}>사유: {ed.reason || '-'}</div>
          </div>
        );
      })}
    </div>
  );
}

export function EditTripModal({ trip, startPhoto, endPhoto, api, onOpenCompare, onSaved, onStale, onClose }) {
  const [form, setForm] = useState(() => ({
    start: toLocalInput(trip.start),
    stop: toLocalInput(trip.stop),
    odo1: trip.odo1 != null ? String(trip.odo1) : '',
    odo2: trip.odo2 != null ? String(trip.odo2) : '',
    reason: '',
  }));
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState(null);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      start: toLocalInput(trip.start),
      stop: toLocalInput(trip.stop),
      odo1: trip.odo1 != null ? String(trip.odo1) : '',
      odo2: trip.odo2 != null ? String(trip.odo2) : '',
    }));
  }, [trip.version, trip.start, trip.stop, trip.odo1, trip.odo2]);

  const check = useMemo(() => validateEditForm(trip, form), [trip, form]);
  const showFieldError = (k) => (submitted || k === 'odo2' || k === 'stop' ? check.errors[k] : undefined);
  const refPhoto = endPhoto || startPhoto;

  async function handleSave() {
    setSubmitted(true);
    setServerError(null);
    if (!check.valid) return;
    setBusy(true);
    try {
      const updated = await api.patch(`/trips/${trip.id}/review`, check.patch);
      onSaved(updated);
    } catch (err) {
      const msg = errorText(err);
      setServerError(msg);
      if (err.status === 409 && err.detail === 'STALE') {
        onStale?.(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="기록 수정 및 변경 이력" wide onClose={() => !busy && onClose()}>
      {serverError && <Notice tone="danger">{serverError}</Notice>}
      {submitted && !check.changed && Object.keys(check.errors).length === 0 && (
        <Notice tone="warning">변경된 항목이 없습니다. 수정할 값을 입력해 주세요.</Notice>
      )}

      <div className="dk-grid dk-grid-2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Field label="출발 일시" icon="calendar" error={showFieldError('start')}>
            <Input
              type="datetime-local"
              value={form.start}
              onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))}
            />
          </Field>
          <Field label="도착 일시" icon="calendar" error={showFieldError('stop')}>
            <Input
              type="datetime-local"
              value={form.stop}
              onChange={(e) => setForm((f) => ({ ...f, stop: e.target.value }))}
            />
          </Field>
          <Field label="출발 누적거리 (km)" icon="gauge" error={showFieldError('odo1')}>
            <Input
              type="number"
              min="0"
              step="1"
              value={form.odo1}
              onChange={(e) => setForm((f) => ({ ...f, odo1: e.target.value }))}
            />
          </Field>
          <Field label="도착 누적거리 (km)" icon="gauge" error={showFieldError('odo2')}>
            <Input
              type="number"
              min="0"
              step="1"
              value={form.odo2}
              onChange={(e) => setForm((f) => ({ ...f, odo2: e.target.value }))}
            />
          </Field>
          <Field label="변경 사유 (필수)" icon="doc" error={submitted ? check.errors.reason : undefined}>
            <Input
              value={form.reason}
              placeholder="예: 사진 원본 대조"
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            />
          </Field>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 className="dk-panel-title" style={{ fontSize: 18, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Icon name="doc" size={20} />변경 이력
          </h3>
          {refPhoto && (
            <div style={{ maxWidth: 360 }}>
              <Photo
                id={refPhoto.id}
                alt={endPhoto ? '도착 계기판 참고 사진' : '출발 계기판 참고 사진'}
                onOpen={onOpenCompare}
              />
            </div>
          )}
          <KV
            items={[
              ['최초 AI 값 (출발 / 도착)', `${startPhoto?.first_odo != null ? km(startPhoto.first_odo) : '수기 입력'} / ${endPhoto?.first_odo != null ? km(endPhoto.first_odo) : '수기 입력'}`, 'doc'],
              ['현재 직원 확인값 (출발 / 도착)', `${km(trip.odo1)} / ${km(trip.odo2)}`, 'users'],
              [
                '변경 후 거리',
                check.nextKm == null
                  ? '-'
                  : check.nextKm < 0
                    ? <span style={{ color: 'var(--bad)' }}>{km(check.nextKm)}</span>
                    : km(check.nextKm),
                'gauge',
                check.nextKm != null && check.nextKm >= 0,
              ],
            ]}
          />
          <p className="dk-muted" style={{ margin: 0 }}>최초 AI 값은 그대로 유지됩니다.</p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 4 }}>
            <Button onClick={onClose} disabled={busy}>취소</Button>
            <Button variant="primary" disabled={busy || Boolean(check.errors.odo2 || check.errors.stop)} onClick={handleSave}>
              {busy ? '저장 중' : '수정 저장'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
