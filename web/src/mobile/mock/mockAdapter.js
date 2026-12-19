// Independent Mock Adapter matching drive-kit/starter/clients/shared/api.mjs and contracts/openapi.json.
// Swap out by passing a real `api` prop to <MobileApp api={realApi} />.
import {
  buildVehicleAvailabilityList,
  extractExifCapturedTime,
  findSlotConflict,
  nowKstIso,
  suggestAlternativeSlot,
  suggestAlternativeVehicles,
} from '../utils/format.js';

function createInitialState() {
  return {
    nextIds: { vehicle: 5, reservation: 10, trip: 20, photo: 100 },
    users: [
      { id: 1, name: '데모A', dept: '개발팀', role: 'staff' },
      { id: 2, name: '데모B', dept: '설계팀', role: 'staff' },
      { id: 3, name: '데모C', dept: '영업팀', role: 'staff' },
      { id: 4, name: '데모D', dept: '운영팀', role: 'staff' },
      { id: 5, name: '데모A', dept: '기획팀', role: 'staff' },
      { id: 6, name: '관리자', dept: 'P&C팀', role: 'admin' },
    ],
    projects: [
      { id: 1, name: 'AX 설비 점검', code: 'AX-026' },
      { id: 2, name: 'AX 물류 자동화', code: 'AX-031' },
      { id: 3, name: 'AX 검사 시스템', code: 'AX-042' },
      { id: 4, name: '물류 자동화', code: 'LG-012' },
      { id: 5, name: '사옥 설비 유지보수', code: 'FM-104' },
    ],
    vehicles: [
      {
        id: 1,
        plate: '12가 3456',
        model: '기아 카니발',
        shortModel: '카니발',
        owner: null,
        active: 1,
        lastOdo: 25086,
      },
      {
        id: 2,
        plate: '34나 7890',
        model: '현대 그랜저',
        shortModel: '그랜저',
        owner: null,
        active: 1,
        lastOdo: 39820,
      },
      {
        id: 3,
        plate: '56다 1234',
        model: '현대 쏘나타',
        shortModel: '쏘나타',
        owner: null,
        active: 1,
        lastOdo: 18420,
      },
    ],
    reservations: [
      {
        id: 1,
        vehicle: 1,
        driver: 1,
        start: '2026-12-19T09:00:00+09:00',
        stop: '2026-12-19T12:00:00+09:00',
        project: 1,
        destination: '판교',
        cancelled: 0,
      },
      {
        id: 2,
        vehicle: 2,
        driver: 3,
        start: '2026-12-19T10:00:00+09:00',
        stop: '2026-12-19T11:00:00+09:00',
        project: 2,
        destination: '수원',
        cancelled: 0,
      },
      {
        id: 3,
        vehicle: 1,
        driver: 4,
        start: '2026-12-19T12:00:00+09:00',
        stop: '2026-12-19T14:00:00+09:00',
        project: 3,
        destination: '분당',
        cancelled: 0,
      },
    ],
    trips: [
      {
        id: 10,
        driver: 1,
        vehicle: 4,
        personal_owner: 1,
        project: 4,
        reservation: null,
        origin: '본사',
        destination: '판교',
        state: 'done',
        start: '2026-12-10T09:30:00+09:00',
        stop: '2026-12-10T11:40:00+09:00',
        odo1: 14100,
        odo2: 14200,
        km: 100,
        review: 'checked',
        flags: '',
        details: {
          document: 'EN-2026-1210',
          waypoint: '',
          account: '여비교통비',
          purpose: '외근',
          company: '예시 협력사',
          memo: '정기 점검 미팅',
          toll: 0,
          parking: 0,
          daily: 0,
          holiday: 0,
          other: 0,
        },
        version: 1,
      },
    ],
    photos: [],
    rates: {
      '2026-12': 190,
      '2026-11': 190,
    },
    expenses: {
      10: { trip: 10, rate: 190, extras: 0, total: 19000 },
    },
    maintenance: [
      {
        id: 1,
        vehicle: 1,
        item: '엔진오일',
        currentOdo: 25214,
        nextThresholdOdo: 26123,
        remainingKm: 909,
        cycleKm: 10000,
        lastServiceDate: '2026. 11. 02.',
        manager: 'P&C 차량관리',
        status: 'due_soon',
      },
    ],
  };
}

function makeError(status, detail, extra = {}) {
  const err = new Error(typeof detail === 'string' ? detail : 'REQUEST_FAILED');
  err.status = status;
  err.detail = detail;
  Object.assign(err, extra);
  return err;
}

async function computeFileFingerprint(file) {
  if (!file) return `demo-${Date.now()}`;
  try {
    if (typeof file.arrayBuffer === 'function') {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let hash = 2166136261;
      for (let i = 0; i < bytes.length; i += 1) {
        hash ^= bytes[i];
        hash = Math.imul(hash, 16777619);
      }
      return `sha-${bytes.length}-${(hash >>> 0).toString(16)}`;
    }
  } catch {
    // fallback below
  }
  return `sha-${file.name || 'file'}-${file.size || 0}`;
}

export function createMockApi(options = {}) {
  const state = createInitialState();
  let currentUserId = Number(options.initialUserId || 1);
  const config = {
    ocrDelayMs: Number(options.ocrDelayMs ?? 280),
    failProjects: Boolean(options.failProjects),
    forceDuplicateTrip: Boolean(options.forceDuplicateTrip),
    forceOcrFail: Boolean(options.forceOcrFail),
    forceReceiptPartial: Boolean(options.forceReceiptPartial),
  };

  function getUser() {
    return state.users.find((u) => u.id === currentUserId) || state.users[0];
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getTripDetail(id) {
    const t = state.trips.find((item) => item.id === Number(id));
    if (!t) throw makeError(404, 'NOT_FOUND');
    const u = getUser();
    if (t.driver !== u.id && u.role !== 'admin') throw makeError(403, 'FORBIDDEN');
    const v = state.vehicles.find((item) => item.id === t.vehicle);
    const photos = state.photos
      .filter((p) => p.trip === t.id)
      .map(({ previewUrl, ...rest }) => ({ ...rest, previewUrl }));
    const exp = state.expenses[t.id] ? [clone(state.expenses[t.id])] : [];
    return {
      ...clone(t),
      personal_owner: v ? v.owner : t.personal_owner ?? null,
      photos,
      edits: [],
      expenses: exp,
    };
  }

  function latestPhoto(tripId, kind) {
    const list = state.photos.filter((p) => p.trip === Number(tripId) && p.kind === kind);
    return list.length ? list[list.length - 1] : null;
  }

  async function call(method, rawPath, payload) {
    const [pathname, queryStr = ''] = rawPath.split('?');
    const query = new URLSearchParams(queryStr);
    const u = getUser();

    // GET /users
    if (method === 'GET' && pathname === '/users') {
      const q = (query.get('q') || '').trim().toLowerCase();
      return clone(
        state.users.filter((usr) => !q || `${usr.name} ${usr.dept}`.toLowerCase().includes(q)),
      );
    }

    // GET /projects
    if (method === 'GET' && pathname === '/projects') {
      if (config.failProjects) {
        throw makeError(503, 'PROJECTS_UNAVAILABLE');
      }
      const q = (query.get('q') || '').trim().toLowerCase();
      return clone(
        state.projects.filter((p) => !q || `${p.name} ${p.code}`.toLowerCase().includes(q)),
      );
    }

    // GET /vehicles
    if (method === 'GET' && pathname === '/vehicles') {
      return clone(
        state.vehicles.filter((v) => v.active && (v.owner === null || v.owner === u.id || u.role === 'admin')),
      );
    }

    // POST /vehicles
    if (method === 'POST' && pathname === '/vehicles') {
      const plate = String(payload?.plate || '').trim();
      const model = String(payload?.model || '').trim();
      const personal = Boolean(payload?.personal);
      if (!plate || !model) throw makeError(422, 'INVALID_INPUT');
      if (!personal && u.role !== 'admin') throw makeError(403, 'FORBIDDEN');
      if (state.vehicles.some((v) => v.plate === plate && v.active)) {
        throw makeError(409, 'DUPLICATE_PLATE');
      }
      const id = state.nextIds.vehicle++;
      const vehicle = {
        id,
        plate,
        model,
        shortModel: model,
        owner: personal ? u.id : null,
        active: 1,
        lastOdo: 14200,
      };
      state.vehicles.push(vehicle);
      return { id, vehicle: clone(vehicle) };
    }

    // GET /reservations/availability?start=&stop=&exclude_id=
    if (method === 'GET' && pathname === '/reservations/availability') {
      const start = query.get('start') || '';
      const stop = query.get('stop') || '';
      const excludeIdRaw = query.get('exclude_id');
      const excludeId = excludeIdRaw ? Number(excludeIdRaw) : null;
      if (!start || !stop || Date.parse(start) >= Date.parse(stop)) {
        throw makeError(422, 'TIME');
      }
      const corp = state.vehicles.filter((v) => v.active && v.owner === null);
      const list = buildVehicleAvailabilityList({
        corporateVehicles: corp,
        reservations: state.reservations,
        users: state.users,
        start,
        stop,
        excludeId,
      });
      return clone(
        list.map((item) => ({
          id: item.id,
          plate: item.plate,
          model: item.model,
          available: item.available,
          conflicts: item.conflicts,
          reason: item.reason,
        })),
      );
    }

    // GET /reservations
    if (method === 'GET' && pathname === '/reservations') {
      return clone(
        state.reservations.map((r) => ({
          id: r.id,
          vehicle: r.vehicle,
          driver: r.driver,
          start: r.start,
          stop: r.stop,
          cancelled: r.cancelled,
          project: r.project,
          destination: r.driver === u.id || u.role === 'admin' ? r.destination : null,
        })),
      );
    }

    // POST /reservations & PUT /reservations/{id}
    if ((method === 'POST' && pathname === '/reservations') || (method === 'PUT' && /^\/reservations\/\d+$/.test(pathname))) {
      const editId = method === 'PUT' ? Number(pathname.split('/')[2]) : null;
      if (editId != null) {
        const existing = state.reservations.find((r) => r.id === editId && !r.cancelled);
        if (!existing) throw makeError(404, 'NOT_FOUND');
        if (existing.driver !== u.id && u.role !== 'admin') throw makeError(403, 'FORBIDDEN');
        if (state.trips.some((t) => t.reservation === editId)) throw makeError(409, 'IN_USE');
      }
      const vehicle = Number(payload?.vehicle);
      const v = state.vehicles.find((car) => car.id === vehicle && car.active && car.owner === null);
      if (!v) throw makeError(404, 'VEHICLE_NOT_FOUND');
      const start = payload?.start;
      const stop = payload?.stop;
      const destination = String(payload?.destination || '').trim();
      const project = Number(payload?.project);
      if (!start || !stop || Date.parse(start) >= Date.parse(stop) || !destination || !project) {
        throw makeError(422, 'INVALID_INPUT');
      }
      const driver = payload?.driver ?? state.reservations.find(r => r.id === editId)?.driver ?? u.id;
      if (findSlotConflict(state.reservations, { driver, start, stop, excludeId: editId })) {
        throw makeError(409, 'DRIVER_BUSY');
      }
      const conflict = findSlotConflict(state.reservations, { vehicle, start, stop, excludeId: editId });
      if (conflict) {
        const conflictUser = state.users.find((usr) => usr.id === conflict.driver);
        const date = start.slice(0, 10);
        const durationHours = Math.max(1, Math.round((Date.parse(stop) - Date.parse(start)) / 3600000));
        const existingRes = editId != null ? state.reservations.find((r) => r.id === editId) : null;
        const preferFromHour = Number(start.slice(11, 13)) || 9;
        const alternativeSlot = suggestAlternativeSlot(state.reservations, {
          vehicle,
          date,
          durationHours,
          excludeId: editId,
          preferFromHour,
          skipStart: existingRes?.start || null,
        });
        const alternativeVehicles = suggestAlternativeVehicles(state.vehicles, state.reservations, {
          start,
          stop,
          excludeVehicleId: vehicle,
        });
        throw makeError(409, 'SLOT_TAKEN', {
          conflict: {
            ...clone(conflict),
            driverName: conflictUser?.name || `직원 #${conflict.driver}`,
          },
          alternativeSlot,
          alternativeVehicles: clone(alternativeVehicles),
        });
      }
      if (editId == null) {
        const id = state.nextIds.reservation++;
        state.reservations.push({
          id,
          vehicle,
          driver: payload?.driver ?? u.id,
          start,
          stop,
          project,
          destination,
          cancelled: 0,
        });
        return { id };
      }
      const target = state.reservations.find((r) => r.id === editId);
      target.vehicle = vehicle;
      target.start = start;
      target.stop = stop;
      target.project = project;
      target.destination = destination;
      return { id: editId };
    }

    // DELETE /reservations/{id}
    if (method === 'DELETE' && /^\/reservations\/\d+$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const existing = state.reservations.find((r) => r.id === id && !r.cancelled);
      if (!existing) throw makeError(404, 'NOT_FOUND');
      if (existing.driver !== u.id && u.role !== 'admin') throw makeError(403, 'FORBIDDEN');
      if (state.trips.some((t) => t.reservation === id)) throw makeError(409, 'IN_USE');
      existing.cancelled = 1;
      return { id, cancelled: true };
    }

    // GET /trips
    if (method === 'GET' && pathname === '/trips') {
      const month = query.get('month') || '';
      const vehicleQ = query.get('vehicle');
      const reviewQ = query.get('review') || '';
      const rows = state.trips
        .filter((t) => (u.role === 'admin' ? true : t.driver === u.id))
        .filter((t) => (!vehicleQ ? true : t.vehicle === Number(vehicleQ)))
        .filter((t) => (!month ? true : String(t.start || '').startsWith(month)))
        .filter((t) => (!reviewQ ? true : t.review === reviewQ))
        .sort((a, b) => b.id - a.id)
        .map((t) => {
          const v = state.vehicles.find((car) => car.id === t.vehicle);
          const exp = state.expenses[t.id];
          return {
            ...clone(t),
            personal_owner: v ? v.owner : t.personal_owner ?? null,
            expenseTotal: exp ? exp.total : null,
          };
        });
      return rows;
    }

    // POST /trips
    if (method === 'POST' && pathname === '/trips') {
      const vehicle = Number(payload?.vehicle);
      const project = Number(payload?.project);
      const origin = String(payload?.origin || '').trim();
      const destination = String(payload?.destination || '').trim();
      const reservation = payload?.reservation != null ? Number(payload.reservation) : null;
      const v = state.vehicles.find((car) => car.id === vehicle && car.active);
      if (!v) throw makeError(404, 'NOT_FOUND');
      if (v.owner && v.owner !== u.id) throw makeError(403, 'FORBIDDEN');
      if (!project || !origin || !destination) throw makeError(422, 'INVALID_INPUT');
      if (reservation != null) {
        const res = state.reservations.find(
          (r) => r.id === reservation && r.driver === u.id && r.vehicle === vehicle && !r.cancelled,
        );
        if (!res) throw makeError(404, 'RESERVATION_NOT_FOUND');
        // Reuse existing draft for same reservation if present
        const existingDraft = state.trips.find((t) => t.reservation === reservation && t.state === 'draft');
        if (existingDraft) {
          existingDraft.origin = origin;
          existingDraft.destination = destination;
          existingDraft.project = project;
          return getTripDetail(existingDraft.id);
        }
      }
      const id = state.nextIds.trip++;
      const newTrip = {
        id,
        driver: u.id,
        vehicle,
        personal_owner: v.owner,
        project,
        reservation,
        origin,
        destination,
        state: 'draft',
        start: null,
        stop: null,
        odo1: null,
        odo2: null,
        km: null,
        review: 'pending',
        flags: '',
        details: {},
        version: 1,
      };
      state.trips.push(newTrip);
      return getTripDetail(id);
    }

    // GET /trips/{id}
    if (method === 'GET' && /^\/trips\/\d+$/.test(pathname)) {
      return getTripDetail(Number(pathname.split('/')[2]));
    }

    // PATCH /trips/{id}/details (candidate contract in ARCHITECTURE.md)
    if (method === 'PATCH' && /^\/trips\/\d+\/details$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      if (payload?.destination != null) t.destination = String(payload.destination).trim();
      if (payload?.origin != null) t.origin = String(payload.origin).trim();
      t.version += 1;
      return getTripDetail(id);
    }

    // POST /trips/{id}/photos?kind=start|end|receipt OR evidence-replacement
    if (
      method === 'POST' &&
      (/^\/trips\/\d+\/photos$/.test(pathname) || /^\/trips\/\d+\/evidence-replacement$/.test(pathname))
    ) {
      const id = Number(pathname.split('/')[2]);
      const isReplacement = pathname.endsWith('/evidence-replacement');
      const kind = isReplacement ? 'end' : query.get('kind') || 'start';
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      if (!isReplacement) {
        if (kind === 'start' && t.state !== 'draft') throw makeError(409, 'STATE');
        if (kind !== 'start' && t.state !== 'running') throw makeError(409, 'STATE');
      }

      const file = payload instanceof FormData ? payload.get('file') : payload?.file || payload;
      if (file && file.size > 8388608) throw makeError(413, 'TOO_LARGE');

      if (config.ocrDelayMs > 0) {
        await new Promise((r) => setTimeout(r, config.ocrDelayMs));
      }

      const fileName = file?.name || (kind === 'receipt' ? '주유영수증.jpg' : kind === 'start' ? '출발 사진.jpg' : '도착 사진.jpg');
      const lowerName = fileName.toLowerCase();
      const sha = await computeFileFingerprint(file);
      const v = state.vehicles.find((car) => car.id === t.vehicle);
      const isPersonal = Boolean(v?.owner);

      let captured = null;
      if (isPersonal) {
        if (file && typeof file.arrayBuffer === 'function') {
          try {
            captured = extractExifCapturedTime(await file.arrayBuffer());
          } catch {
            captured = null;
          }
        }
        // Deterministic demo EXIF: start photo has capture time unless filename asks for noexif; end photo defaults to missing EXIF unless filename contains exif
        if (!captured && kind === 'start' && !lowerName.includes('noexif')) {
          captured = '2026-12-19T09:00:00+09:00';
        } else if (!captured && isReplacement && !lowerName.includes('noexif')) {
          captured = '2026-12-19T11:30:00+09:00';
        }
      }

      let previewUrl = null;
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob) {
        previewUrl = URL.createObjectURL(file);
      }

      const uploaded = nowKstIso();
      let firstOdo = null;
      let reason = 'OK';
      let receiptParsed = null;

      if (kind === 'receipt') {
        if (config.forceReceiptPartial || lowerName.includes('partial') || lowerName.includes('fail')) {
          reason = '주유량을 읽지 못했습니다. 금액은 유지됩니다.';
          receiptParsed = { liters: null, amount: 32000, card: 'corporate', partial: true };
        } else {
          reason = 'ATTACHED';
          receiptParsed = { liters: 20.0, amount: 32000, card: 'corporate', partial: false };
        }
      } else if (config.forceOcrFail || lowerName.includes('fail') || lowerName.includes('blur') || lowerName.includes('glare')) {
        firstOdo = null;
        reason = '반사 때문에 마지막 숫자를 읽지 못했습니다.';
      } else if (kind === 'start') {
        const numMatch = lowerName.match(/odo[_-]?(\d{3,7})/);
        firstOdo = numMatch ? Number(numMatch[1]) : (v?.lastOdo ?? 25086);
        reason = 'OK';
      } else if (kind === 'end') {
        const numMatch = lowerName.match(/odo[_-]?(\d{3,7})/);
        if (numMatch) {
          firstOdo = Number(numMatch[1]);
        } else if (lowerName.includes('misread')) {
          firstOdo = (t.odo1 ?? 25086) + 188; // 25274 (+60 over 25214)
        } else if (lowerName.includes('same') || lowerName.includes('zero')) {
          firstOdo = t.odo1 ?? 25086;
        } else {
          firstOdo = (t.odo1 ?? 25086) + 128; // 25214
        }
        reason = 'OK';
      }

      const pid = state.nextIds.photo++;
      const photoRow = {
        id: pid,
        trip: id,
        kind,
        fileName,
        sha,
        uploaded,
        captured,
        first_odo: firstOdo,
        reason,
        previewUrl,
        receipt: receiptParsed,
      };
      state.photos.push(photoRow);
      return clone(photoRow);
    }

    // POST /trips/{id}/start
    if (method === 'POST' && /^\/trips\/\d+\/start$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      if (t.state !== 'draft') throw makeError(409, 'STATE');
      const odo = Number(payload?.odo);
      const at = payload?.at;
      if (!at || !Number.isSafeInteger(odo) || odo < 0) throw makeError(422, 'INVALID_INPUT');
      t.start = at;
      t.odo1 = odo;
      t.state = 'running';
      t.version += 1;
      return getTripDetail(id);
    }

    // PUT /trips/{id}/fuel
    if (method === 'PUT' && /^\/trips\/\d+\/fuel$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      const v = state.vehicles.find((car) => car.id === t.vehicle);
      if (t.state !== 'running' || v?.owner != null) throw makeError(409, 'STATE');
      const liters = Number(payload?.liters);
      const amount = Number(payload?.amount);
      const card = payload?.card;
      if (!Number.isFinite(liters) || liters <= 0 || !Number.isSafeInteger(amount) || amount < 0 || !['corporate', 'personal'].includes(card)) {
        throw makeError(422, 'INVALID_INPUT');
      }
      t.details = { ...t.details, liters, amount, card };
      t.version += 1;
      return getTripDetail(id);
    }

    // POST /trips/{id}/finish
    if (method === 'POST' && /^\/trips\/\d+\/finish$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      if (t.state === 'done') {
        // Idempotent guard: prevent creating duplicate completed trip
        return getTripDetail(id);
      }
      if (t.state !== 'running') throw makeError(409, 'STATE');
      const odo2 = Number(payload?.odo);
      const stop = payload?.at;
      const acknowledge = Boolean(payload?.acknowledge);
      if (!stop || !Number.isSafeInteger(odo2) || odo2 < 0) throw makeError(422, 'INVALID_INPUT');
      if (Date.parse(stop) < Date.parse(t.start) || odo2 < t.odo1) {
        throw makeError(422, 'REVERSED');
      }

      const duplicate =
        config.forceDuplicateTrip
          ? {
              id: 99,
              vehicle: t.vehicle,
              driver: t.driver,
              start: t.start,
              stop,
              km: odo2 - t.odo1,
              origin: t.origin,
              destination: t.destination,
            }
          : state.trips.find(
              (other) =>
                other.id !== t.id &&
                other.state === 'done' &&
                (other.vehicle === t.vehicle || other.driver === t.driver) &&
                Date.parse(other.start) < Date.parse(stop) &&
                Date.parse(other.stop) > Date.parse(t.start),
            );
      if (duplicate) {
        throw makeError(409, 'DUPLICATE_TRIP', { conflictTrip: clone(duplicate) });
      }

      const pStart = latestPhoto(id, 'start');
      const pEnd = latestPhoto(id, 'end');
      const flags = [];
      if (t.odo1 === odo2) flags.push('ZERO');
      if (pStart && pEnd && pStart.sha === pEnd.sha) flags.push('SAME_PHOTO');
      if (!pStart || !pEnd || pStart.first_odo == null || pEnd.first_odo == null) flags.push('MANUAL');
      if ((pStart && pStart.first_odo != null && pStart.first_odo !== t.odo1) || (pEnd && pEnd.first_odo != null && pEnd.first_odo !== odo2)) {
        flags.push('EDITED');
      }
      if (!acknowledge && (flags.includes('ZERO') || flags.includes('SAME_PHOTO'))) {
        throw makeError(422, 'ACK_REQUIRED', { flags });
      }

      t.stop = stop;
      t.odo2 = odo2;
      t.km = odo2 - t.odo1;
      t.flags = flags.join(',');
      t.state = 'done';
      t.version += 1;
      const v = state.vehicles.find((car) => car.id === t.vehicle);
      if (v) v.lastOdo = odo2;
      return getTripDetail(id);
    }

    // GET /rates/{month}
    if (method === 'GET' && /^\/rates\/\d{4}-\d{2}$/.test(pathname)) {
      const month = pathname.split('/')[2];
      return { rate: state.rates[month] ?? 190 };
    }

    // POST /trips/{id}/expenses
    if (method === 'POST' && /^\/trips\/\d+\/expenses$/.test(pathname)) {
      const id = Number(pathname.split('/')[2]);
      const t = state.trips.find((item) => item.id === id);
      if (!t) throw makeError(404, 'NOT_FOUND');
      const v = state.vehicles.find((car) => car.id === t.vehicle);
      if (t.state !== 'done' || v?.owner == null) throw makeError(409, 'STATE');
      if (state.expenses[id]) {
        // Prevent duplicate expense creation (409 or idempotent update guard)
        throw makeError(409, 'EXPENSE_ALREADY_SUBMITTED');
      }
      const reqFields = ['document', 'account', 'purpose', 'company', 'memo'];
      for (const f of reqFields) {
        if (!String(payload?.[f] || '').trim()) throw makeError(422, `MISSING_${f.toUpperCase()}`);
      }
      const month = (t.start || '2026-12').slice(0, 7);
      const rate = state.rates[month] ?? 190;
      const toll = Math.max(0, Math.trunc(Number(payload?.toll) || 0));
      const parking = Math.max(0, Math.trunc(Number(payload?.parking) || 0));
      const daily = Math.max(0, Math.trunc(Number(payload?.daily) || 0));
      const holiday = Math.max(0, Math.trunc(Number(payload?.holiday) || 0));
      const other = Math.max(0, Math.trunc(Number(payload?.other) || 0));
      const extras = toll + parking + daily + holiday + other;
      const total = rate * (t.km || 0) + extras;
      state.expenses[id] = { trip: id, rate, extras, total };
      t.details = {
        document: String(payload.document).trim(),
        waypoint: payload.waypoint ? String(payload.waypoint).trim() : null,
        account: String(payload.account).trim(),
        purpose: String(payload.purpose).trim(),
        company: String(payload.company).trim(),
        memo: String(payload.memo).trim(),
        toll,
        parking,
        daily,
        holiday,
        other,
      };
      t.review = 'pending';
      t.version += 1;
      return { rate, total };
    }

    // GET /maintenance (candidate O-02 endpoint)
    if (method === 'GET' && pathname === '/maintenance') {
      return clone(state.maintenance);
    }

    throw makeError(404, `UNKNOWN_ENDPOINT:${method} ${pathname}`);
  }

  return {
    isMock: true,
    setUser(id) {
      currentUserId = Number(id);
    },
    setConfig(patch) {
      Object.assign(config, patch);
    },
    getState() {
      return clone(state);
    },
    call,
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    put: (path, body) => call('PUT', path, body),
    patch: (path, body) => call('PATCH', path, body),
    remove: (path) => call('DELETE', path),
    upload: (id, kind, file, extraFields) => {
      const data = new FormData();
      if (file) data.append('file', file);
      if (extraFields && typeof extraFields === 'object') {
        for (const [key, value] of Object.entries(extraFields)) {
          if (value !== undefined && value !== null) {
            data.append(key, value);
          }
        }
      }
      return call('POST', `/trips/${id}/photos?kind=${kind}`, data);
    },
  };
}
