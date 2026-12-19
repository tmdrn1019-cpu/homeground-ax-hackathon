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
      // 1. Sync Org Chart -> SQLite users (keep existing demo rows if trips reference them, deactivate synthetic demos when real ERP users load)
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

          for (const v of erpVehicles) {
            const plate = String(v.plate_number || '').trim();
            if (!plate) continue;
            const model = [v.manufacturer, v.model].filter(Boolean).join(' ').trim() || '법인차량';
            const active = v.status && v.status !== '운행 중' && v.status !== '사용 가능' ? 0 : 1;
            upsertVehicle.run(plate, model, active, now, now);
            const row = findVehicle.get(plate);
            if (row) {
              insRule.run(row.id, 'engine_oil', '엔진오일', 10000, 1000, now);
              insRule.run(row.id, 'tire', '타이어', 40000, 2000, now);
            }
          }
        });
        syncState.vehiclesCount = erpVehicles.length;
      }

      // 3. Warm initial project cache with common prefix queries so dropdowns have real ERP projects immediately
      const warmQueries = ['ESP', '25', 'AX'];
      let warmed = 0;
      for (const q of warmQueries) {
        try {
          const items = await erp.searchProjects(q, 10);
          if (items && items.length > 0) {
            upsertProjectsIntoDb(items);
            warmed += items.length;
          }
        } catch {
          // ignore individual warm query failure
        }
      }
      syncState.projectsCount = warmed;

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
        rows = db.prepare('SELECT id, name, code FROM projects WHERE active = 1 ORDER BY id DESC LIMIT 50').all();
      } else {
        rows = db
          .prepare(
            `SELECT id, name, code
             FROM projects
             WHERE active = 1
               AND (lower(name) LIKE ? OR lower(code) LIKE ?)
             ORDER BY id DESC`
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
