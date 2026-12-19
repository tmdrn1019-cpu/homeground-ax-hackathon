/**
 * Official Hackathon ERP API client.
 * Reads base URL and API key strictly from server environment variables.
 * Never logs or persists API keys or real employee PII into repository files.
 */

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes (matches ERP server cache)

const DEFAULT_EXPENSE_CATEGORIES = [
  { account: '(제)여비교통비', sub_accounts: ['유류비', '주차비', '국내숙박비', '국내식비', '택시비', '기타'] },
  { account: '(판)여비교통비', sub_accounts: ['유류비', '주차비', '국내숙박비', '국내식비', '택시비', '기타'] },
  { account: '여비교통비', sub_accounts: ['유류비', '통행료', '주차비', '일비', '기타'] },
];

export function isAdminDepartment(deptName) {
  return /P&C|관리본부|인사|총무/i.test(String(deptName || ''));
}

export function flattenOrgChart(nodes = []) {
  const flat = [];
  const seen = new Set();

  function walk(list) {
    if (!Array.isArray(list)) return;
    for (const node of list) {
      const dept = String(node?.DeptName || '').trim() || '소속미정';
      const deptSeq = node?.DeptSeq ?? '';
      const emps = Array.isArray(node?.employees) ? node.employees : [];
      emps.forEach((emp, idx) => {
        const name = typeof emp === 'string' ? emp.trim() : String(emp?.EmpName || emp?.name || '').trim();
        if (!name) return;
        // Stable deterministic key per (DeptSeq, EmpName, occurrence) to support homonyms cleanly
        let occ = 1;
        let empCode = `ERP-${deptSeq}-${name}-${occ}`;
        while (seen.has(empCode)) {
          occ += 1;
          empCode = `ERP-${deptSeq}-${name}-${occ}`;
        }
        seen.add(empCode);
        flat.push({
          name,
          dept,
          role: isAdminDepartment(dept) ? 'admin' : 'staff',
          employee_code: empCode,
          dept_seq: deptSeq,
          order: idx,
        });
      });
      if (Array.isArray(node?.children)) {
        walk(node.children);
      }
    }
  }

  walk(nodes);
  return flat;
}

export function createErpClient(options = {}) {
  const enabled =
    options.enabled ??
    Boolean((options.baseUrl ?? process.env.ERP_API_BASE_URL) && (options.apiKey ?? process.env.ERP_API_KEY));
  const baseUrl = String(options.baseUrl ?? process.env.ERP_API_BASE_URL ?? '').replace(/\/+$/, '');
  const apiKey = options.apiKey ?? process.env.ERP_API_KEY ?? '';
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8000;

  const cache = {
    orgChart: { data: null, expiresAt: 0 },
    vehicles: { data: null, expiresAt: 0 },
    categories: { data: null, expiresAt: 0 },
  };

  async function request(endpoint) {
    if (!enabled || !baseUrl || !apiKey) {
      return null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl}${endpoint}`, {
        method: 'GET',
        headers: {
          'X-API-Key': apiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`ERP_HTTP_${res.status}`);
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getOrgChart({ force = false } = {}) {
    if (!enabled) return null;
    if (!force && cache.orgChart.data && Date.now() < cache.orgChart.expiresAt) {
      return cache.orgChart.data;
    }
    const data = await request('/org-chart');
    if (Array.isArray(data)) {
      cache.orgChart = { data, expiresAt: Date.now() + CACHE_TTL_MS };
      return data;
    }
    return null;
  }

  async function searchProjects(q, limit = 10) {
    if (!enabled) return null;
    const term = String(q || '').trim();
    if (term.length < 2 || term.length > 50) {
      return null;
    }
    const safeLimit = Math.max(1, Math.min(10, Number(limit) || 10));
    const data = await request(`/projects/search?q=${encodeURIComponent(term)}&limit=${safeLimit}`);
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    return items
      .map((item) => ({
        code: String(item.PJTNo || item.code || '').trim(),
        name: String(item.PJTName || item.name || '').trim(),
        reg_date: item.RegDate || null,
        plan_from: item.PlanFrDate || null,
        plan_to: item.PlanToDate || null,
        is_complete: item.ISComplete === '1' || item.ISComplete === true,
      }))
      .filter((p) => p.code && p.name);
  }

  async function getVehicles({ force = false } = {}) {
    if (!enabled) return null;
    if (!force && cache.vehicles.data && Date.now() < cache.vehicles.expiresAt) {
      return cache.vehicles.data;
    }
    const data = await request('/vehicles');
    if (Array.isArray(data)) {
      cache.vehicles = { data, expiresAt: Date.now() + CACHE_TTL_MS };
      return data;
    }
    return null;
  }

  async function getExpenseCategories({ force = false } = {}) {
    if (!enabled) return DEFAULT_EXPENSE_CATEGORIES;
    if (!force && cache.categories.data && Date.now() < cache.categories.expiresAt) {
      return cache.categories.data;
    }
    try {
      const data = await request('/expense-categories');
      if (Array.isArray(data) && data.length > 0) {
        cache.categories = { data, expiresAt: Date.now() + CACHE_TTL_MS };
        return data;
      }
    } catch {
      // fallback to defaults when ERP is unreachable
    }
    return cache.categories.data || DEFAULT_EXPENSE_CATEGORIES;
  }

  return {
    enabled: Boolean(enabled && baseUrl && apiKey),
    getConfig: () => ({
      enabled: Boolean(enabled && baseUrl && apiKey),
      configured: Boolean(baseUrl && apiKey),
    }),
    getOrgChart,
    searchProjects,
    getVehicles,
    getExpenseCategories,
  };
}
