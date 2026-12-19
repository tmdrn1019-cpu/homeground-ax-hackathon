import { withTransaction } from '../db.js';
import { nowKst } from '../utils/time.js';
import { createErpClient, flattenOrgChart } from './erpClient.js';

/**
 * Replaceable Org-Chart (Users), Project, Vehicle, and Expense Category Providers.
 * When ERP_API_BASE_URL + ERP_API_KEY are configured, syncs official ERP data into SQLite
 * (for FK integrity across reservations/trips) and proxies live /projects/search queries.
 * Gracefully falls back to local SQLite data whenever ERP is disabled or unreachable.
 */

export function createProviders(db, options = {}) {
  const erp = options.erpClient || createErpClient(options.erpOptions || {});
  const syncState = {
    enabled: erp.enabled,
    synced: false,
    lastSyncAt: null,
    usersCount: 0,
    vehiclesCount: 0,
    projectsCount: 0,
    categoriesCount: 0,
    lastError: null,
  };

  function upsertProjectsIntoDb(items = []) {
    if (!items.length) return [];
    const results = [];
    withTransaction(db, () => {
      const upsert = db.prepare(
        `INSERT INTO projects(name, code, active)
         VALUES (?, ?, 1)
         ON CONFLICT(code) DO UPDATE SET name = excluded.name, active = 1`
      );
      const selectByCode = db.prepare('SELECT id, name, code FROM projects WHERE code = ?');
      for (const item of items) {
        upsert.run(item.name, item.code);
        const row = selectByCode.get(item.code);
        if (row) results.push(row);
      }
    });
    return results;
  }

  async function syncFromErp({ force = false } = {}) {
    if (!erp.enabled) {
      return { ...syncState };
    }
    const now = nowKst();
    try {
      // 1. Sync Org Chart -> SQLite users; deactivate unreferenced synthetic demo users so real ERP roster is clean
      const orgTree = await erp.getOrgChart({ force });
      if (Array.isArray(orgTree) && orgTree.length > 0) {
        const flatUsers = flattenOrgChart(orgTree);
        if (flatUsers.length > 0) {
          withTransaction(db, () => {
            const upsertUser = db.prepare(
              `INSERT INTO users(name, dept, role, employee_code, active)
               VALUES (?, ?, ?, ?, 1)
               ON CONFLICT(employee_code) DO UPDATE SET
                 name = excluded.name,
                 dept = excluded.dept,
                 role = excluded.role,
                 active = 1`
            );
            for (const u of flatUsers) {
              upsertUser.run(u.name, u.dept, u.role, u.employee_code);
            }
            // Hide synthetic demo users (EMP-001..EMP-005) if they have no trips or reservations
            db.prepare(
              `UPDATE users SET active = 0
               WHERE employee_code LIKE 'EMP-%'
                 AND id NOT IN (SELECT driver FROM trips)
                 AND id NOT IN (SELECT driver FROM reservations)`
            ).run();
          });
          syncState.usersCount = flatUsers.length;
        }
      }

      // 2. Sync Corporate Vehicles -> SQLite vehicles + default maintenance rules
      const erpVehicles = await erp.getVehicles({ force });
      if (Array.isArray(erpVehicles) && erpVehicles.length > 0) {
        withTransaction(db, () => {
          const upsertVehicle = db.prepare(
            `INSERT INTO vehicles(plate, model, owner, active, created_at, updated_at)
             VALUES (?, ?, NULL, ?, ?, ?)
             ON CONFLICT(plate) DO UPDATE SET
               model = excluded.model,
               active = excluded.active,
               updated_at = excluded.updated_at`
          );
          const findVehicle = db.prepare('SELECT id FROM vehicles WHERE plate = ?');
          const insRule = db.prepare(
            'INSERT OR IGNORE INTO maintenance_rules(vehicle_id, item_type, item_label, interval_km, alert_before_km, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
          );

          const erpPlates = [];
          for (const v of erpVehicles) {
            const plate = String(v.plate_number || '').trim();
            if (!plate) continue;
            erpPlates.push(plate);
            const model = [v.manufacturer, v.model].filter(Boolean).join(' ').trim() || '법인차량';
            const active = v.status && v.status !== '운행 중' && v.status !== '사용 가능' ? 0 : 1;
            upsertVehicle.run(plate, model, active, now, now);
            const row = findVehicle.get(plate);
            if (row) {
              insRule.run(row.id, 'engine_oil', '엔진오일', 10000, 1000, now);
              insRule.run(row.id, 'tire', '타이어', 40000, 2000, now);
            }
          }

          // Hide synthetic demo corporate vehicles if unreferenced
          db.prepare(
            `UPDATE vehicles SET active = 0
             WHERE owner IS NULL
               AND plate IN ('12가 3456', '34나 7890', '56다 1234', 'DEMO01')
               AND id NOT IN (SELECT vehicle FROM trips)
               AND id NOT IN (SELECT vehicle FROM reservations)`
          ).run();
        });
        syncState.vehiclesCount = erpVehicles.length;
      }

      // 3. Warm project cache across broad ERP prefixes in parallel batches
      const warmQueries = [
        'ESP26', 'ESP25', 'ESP24', 'ESP23', 'ESP',
        '26', '25', '24', '23', '22',
        'AX', 'AI', 'SK', 'LG', '삼성',
        '현대', '검사', '비전', '자동', '설비',
        '장비', '개발', '표준', '광학', '반도체',
        '배터리', '시스템', '고도화', '국내', '해외',
        '양산', '외관', '성우', '상신', '범천',
      ];
      const uniqueMap = new Map();
      const batchSize = 6;
      for (let i = 0; i < warmQueries.length; i += batchSize) {
        const batch = warmQueries.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map((q) => erp.searchProjects(q, 10).catch(() => []))
        );
        for (const items of batchResults) {
          for (const item of items || []) {
            if (item.code && !uniqueMap.has(item.code)) {
              uniqueMap.set(item.code, item);
            }
          }
        }
      }
      if (uniqueMap.size > 0) {
        upsertProjectsIntoDb([...uniqueMap.values()]);
        withTransaction(db, () => {
          db.prepare(
            `UPDATE projects SET active = 0
             WHERE code IN ('AX-026', 'AX-031', 'AX-042', 'SF-010')
               AND id NOT IN (SELECT project FROM trips)
               AND id NOT IN (SELECT project FROM reservations)`
          ).run();
        });
      }
      syncState.projectsCount = uniqueMap.size;

      // 4. Warm expense categories cache
      const cats = await erp.getExpenseCategories({ force });
      syncState.categoriesCount = Array.isArray(cats) ? cats.length : 0;

      syncState.synced = true;
      syncState.lastSyncAt = now;
      syncState.lastError = null;
    } catch (err) {
      syncState.lastError = err?.message || 'ERP_SYNC_FAILED';
    }
    return { ...syncState };
  }

  const org = {
    name: erp.enabled ? 'erp-org-chart' : 'local-sqlite',
    listUsers(q = '') {
      const term = String(q || '').trim().toLowerCase();
      if (!term) {
        return db
          .prepare('SELECT id, name, dept, role, employee_code FROM users WHERE active = 1 ORDER BY id')
          .all();
      }
      return db
        .prepare(
          `SELECT id, name, dept, role, employee_code
           FROM users
           WHERE active = 1
             AND (lower(name) LIKE ? OR lower(dept) LIKE ? OR lower(coalesce(employee_code, '')) LIKE ?)
           ORDER BY id`
        )
        .all(`%${term}%`, `%${term}%`, `%${term}%`);
    },
    getUserById(id) {
      return (
        db
          .prepare('SELECT id, name, dept, role, employee_code, active FROM users WHERE id = ? AND active = 1')
          .get(id) || null
      );
    },
    async getOrgChart() {
      if (erp.enabled) {
        try {
          const tree = await erp.getOrgChart();
          if (tree) return tree;
        } catch {
          // fallback to grouped SQLite users
        }
      }
      const rows = this.listUsers('');
      const byDept = new Map();
      for (const r of rows) {
        if (!byDept.has(r.dept)) byDept.set(r.dept, []);
        byDept.get(r.dept).push({ EmpName: r.name, id: r.id, role: r.role });
      }
      return [...byDept.entries()].map(([DeptName, employees], idx) => ({
        DeptSeq: idx + 1,
        UppDeptSeq: 0,
        DeptName,
        employees,
        children: [],
      }));
    },
  };

  const projects = {
    name: erp.enabled ? 'erp-projects-search' : 'local-sqlite',
    async listProjects(q = '', userId = null, limit = 10) {
      const term = String(q || '').trim();

      // When ERP is enabled and query is 2..50 chars, fetch live ERP search results & upsert to SQLite for FK IDs
      if (erp.enabled && term.length >= 2 && term.length <= 50) {
        try {
          const erpItems = await erp.searchProjects(term, limit);
          if (Array.isArray(erpItems) && erpItems.length > 0) {
            const synced = upsertProjectsIntoDb(erpItems);
            return attachRecentRank(db, synced, userId);
          }
        } catch {
          // fall through to local SQLite search
        }
      }

      const lower = term.toLowerCase();
      let rows;
      if (!lower) {
        rows = db.prepare('SELECT id, name, code FROM projects WHERE active = 1 ORDER BY code DESC, id DESC LIMIT 200').all();
      } else {
        rows = db
          .prepare(
            `SELECT id, name, code
             FROM projects
             WHERE active = 1
               AND (lower(name) LIKE ? OR lower(code) LIKE ?)
             ORDER BY code DESC, id DESC`
          )
          .all(`%${lower}%`, `%${lower}%`);
      }

      return attachRecentRank(db, rows, userId);
    },
    getProjectById(id) {
      return db.prepare('SELECT id, name, code FROM projects WHERE id = ? AND active = 1').get(id) || null;
    },
  };

  const expenseCategories = {
    name: erp.enabled ? 'erp-expense-categories' : 'local-default',
    async list() {
      return erp.getExpenseCategories();
    },
  };

  return {
    erp,
    org,
    projects,
    expenseCategories,
    syncFromErp,
    getSyncState: () => ({ ...syncState }),
  };
}

function attachRecentRank(db, rows, userId) {
  if (!userId) return rows;
  const recent = db
    .prepare(
      `SELECT project, MAX(id) AS last_trip_id
       FROM trips
       WHERE driver = ?
       GROUP BY project
       ORDER BY last_trip_id DESC`
    )
    .all(userId);
  const recentRank = new Map(recent.map((r, idx) => [Number(r.project), idx]));
  return rows.map((p) => ({
    ...p,
    recent_rank: recentRank.has(Number(p.id)) ? recentRank.get(Number(p.id)) : null,
  }));
}
