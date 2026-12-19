import { AppError } from '../utils/errors.js';

export function createActorMiddleware(db) {
  return function resolveActor(req, _res, next) {
    // Public metadata endpoints that may be called before user selection
    const isPublicUserList =
      req.method === 'GET' && (req.path === '/users' || req.path === '/org-chart' || req.path === '/health');
    const rawHeader = req.get('x-demo-user') || (req.method === 'GET' && req.path.startsWith('/photos/') ? req.query.demoUser : undefined);

    if (rawHeader === undefined || rawHeader === null || String(rawHeader).trim() === '') {
      if (isPublicUserList) {
        req.actor = null;
        return next();
      }
      return next(new AppError(401, 'UNAUTHORIZED', 'X-Demo-User 헤더가 필요합니다.'));
    }

    const userId = Number(rawHeader);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return next(new AppError(400, 'INVALID_USER', '유효하지 않은 사용자 ID입니다.'));
    }

    const user = db.prepare('SELECT id, name, dept, role, employee_code, active FROM users WHERE id = ? AND active = 1').get(userId);
    if (!user) {
      if (isPublicUserList) {
        req.actor = null;
        return next();
      }
      return next(new AppError(404, 'USER_NOT_FOUND', '사용자를 찾을 수 없습니다.'));
    }

    req.actor = {
      id: Number(user.id),
      name: user.name,
      dept: user.dept,
      role: user.role,
      employee_code: user.employee_code,
    };
    return next();
  };
}

export function requireAdmin(actor) {
  if (!actor || actor.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', '관리자 권한이 필요합니다.');
  }
}

export function requireOwnerOrAdmin(actor, ownerId) {
  if (!actor) {
    throw new AppError(401, 'UNAUTHORIZED', '인증이 필요합니다.');
  }
  if (actor.role !== 'admin' && Number(actor.id) !== Number(ownerId)) {
    throw new AppError(403, 'FORBIDDEN', '본인 또는 관리자만 접근할 수 있습니다.');
  }
}
