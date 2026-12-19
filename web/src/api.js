/**
 * Shared REST API client compatible with drive-kit/starter/clients/shared/api.mjs
 * Supports both same-origin `/api` and separated deployment via VITE_API_BASE_URL.
 */

const DEFAULT_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL) || '/api';

export function createDrive(initialUserId = 1, base = DEFAULT_BASE) {
  let currentUserId = initialUserId;

  function setUserId(nextId) {
    currentUserId = nextId;
  }

  function getUserId() {
    return currentUserId;
  }

  function getBaseUrl() {
    return base;
  }

  async function call(method, path, payload) {
    const isForm = typeof FormData !== 'undefined' && payload instanceof FormData;
    const headers = {};
    if (currentUserId !== null && currentUserId !== undefined) {
      headers['X-Demo-User'] = String(currentUserId);
    }
    if (!isForm && payload !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: isForm ? payload : payload !== undefined ? JSON.stringify(payload) : undefined,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const detail = body.detail || body.code || 'REQUEST_FAILED';
      const message = body.message || (typeof detail === 'string' ? detail : '요청 처리에 실패했습니다.');
      const err = new Error(typeof detail === 'string' ? detail : 'REQUEST_FAILED');
      err.status = res.status;
      err.code = body.code || detail;
      err.detail = detail;
      err.userMessage = message;
      err.data = body;
      throw err;
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return res.json();
    }
    return res.blob();
  }

  return {
    call,
    setUserId,
    setUser: setUserId,
    getUserId,
    getBaseUrl,
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    put: (path, body) => call('PUT', path, body),
    patch: (path, body) => call('PATCH', path, body),
    remove: (path) => call('DELETE', path),
    upload: (tripId, kind, file) => {
      const data = new FormData();
      data.append('file', file);
      return call('POST', `/trips/${tripId}/photos?kind=${encodeURIComponent(kind)}`, data);
    },
    uploadReplacement: (tripId, kind, file, reason = '') => {
      const data = new FormData();
      data.append('file', file);
      if (reason) data.append('reason', reason);
      return call('POST', `/trips/${tripId}/evidence-replacement?kind=${encodeURIComponent(kind)}`, data);
    },
    analyzeReceipt: (file) => {
      const data = new FormData();
      data.append('file', file);
      return call('POST', '/receipts/analyze', data);
    },
    photoUrl: (photoId) =>
      `${base}/photos/${photoId}?demoUser=${encodeURIComponent(String(currentUserId || ''))}`,
  };
}

export const api = createDrive(1, DEFAULT_BASE);
export default api;
