export class AppError extends Error {
  constructor(status, code, message, meta = {}) {
    super(message || code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.detail = code;
    this.meta = meta;
  }
}

export function assertCond(condition, status, code, message, meta) {
  if (!condition) {
    throw new AppError(status, code, message || code, meta);
  }
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      detail: err.code,
      code: err.code,
      message: err.message,
      ...err.meta,
    });
  }

  // Multer file size error
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      detail: 'TOO_LARGE',
      code: 'TOO_LARGE',
      message: '파일 크기가 8MB 제한을 초과했습니다.',
    });
  }

  // JSON syntax error
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      detail: 'INVALID_JSON',
      code: 'INVALID_JSON',
      message: '잘못된 JSON 요청 형식입니다.',
    });
  }

  // SQLite constraint errors
  if (err && typeof err.message === 'string' && err.message.includes('constraint')) {
    const msg = err.message;
    if (msg.includes('busy') || msg.includes('trips.vehicle')) {
      return res.status(409).json({
        detail: 'VEHICLE_BUSY',
        code: 'VEHICLE_BUSY',
        message: '해당 차량은 이미 운행 중입니다.',
      });
    }
    if (msg.includes('driving') || msg.includes('trips.driver')) {
      return res.status(409).json({
        detail: 'DRIVER_BUSY',
        code: 'DRIVER_BUSY',
        message: '이미 진행 중인 운행이 있습니다.',
      });
    }
    if (msg.includes('trips.reservation')) {
      return res.status(409).json({
        detail: 'RESERVATION_IN_USE',
        code: 'RESERVATION_IN_USE',
        message: '이미 운행에 연결된 예약입니다.',
      });
    }
    if (msg.includes('vehicles.plate')) {
      return res.status(409).json({
        detail: 'DUPLICATE_PLATE',
        code: 'DUPLICATE_PLATE',
        message: '이미 등록된 차량번호입니다.',
      });
    }
    return res.status(409).json({
      detail: 'CONFLICT',
      code: 'CONFLICT',
      message: '데이터 충돌이 발생했습니다.',
    });
  }

  console.error('[ServerError]', err);
  return res.status(500).json({
    detail: 'INTERNAL_ERROR',
    code: 'INTERNAL_ERROR',
    message: '서버 내부 오류가 발생했습니다.',
  });
}
