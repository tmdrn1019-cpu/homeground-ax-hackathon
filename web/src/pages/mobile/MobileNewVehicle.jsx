import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post } from '../../api.js';

export default function MobileNewVehicle({ user }) {
  const navigate = useNavigate();
  const [plate, setPlate] = useState('');
  const [model, setModel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const cleanedPlate = plate.replace(/\s+/g, '');
  const canSubmit = cleanedPlate.length > 0 && !submitting;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError('');
    try {
      const created = await post('/api/vehicles', {
        plate: cleanedPlate,
        model: model.trim(),
        owner_user_id: user.id,
      });
      navigate('/m/start', {
        replace: true,
        state: { selectedVehicleId: created.id },
      });
    } catch (err) {
      setError(err.message || '개인차량 등록에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="m-stack" onSubmit={handleSubmit}>
      <section className="panel m-stack-md">
        <h2 className="m-section-title">개인차량 정보</h2>

        <div className="m-field">
          <label className="m-label" htmlFor="new-vehicle-plate">차량번호</label>
          <input
            id="new-vehicle-plate"
            type="text"
            className="m-input"
            value={plate}
            onChange={(e) => setPlate(e.target.value)}
            placeholder="예: 12가3456"
            autoFocus
          />
        </div>

        <div className="m-field">
          <label className="m-label" htmlFor="new-vehicle-model">차종</label>
          <input
            id="new-vehicle-model"
            type="text"
            className="m-input"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="예: 아반떼"
          />
        </div>
      </section>

      <div className="m-bottom-actions">
        {error && <div className="m-alert danger">{error}</div>}
        {!cleanedPlate && (
          <div className="m-missing-hint">차량번호를 입력해 주세요.</div>
        )}
        <button
          type="submit"
          className="btn btn-primary btn-full"
          disabled={!canSubmit}
        >
          {submitting ? '등록 중...' : '등록 후 선택'}
        </button>
      </div>
    </form>
  );
}
