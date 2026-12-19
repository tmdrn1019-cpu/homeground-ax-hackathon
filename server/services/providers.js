/**
 * Replaceable Org-Chart (Users) and Project Providers.
 * Default implementation reads from SQLite. Swap in external REST providers
 * once official org-chart / project API specs are supplied.
 */

export function createLocalOrgProvider(db) {
  return {
    name: 'local-sqlite',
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
  };
}

export function createLocalProjectProvider(db) {
  return {
    name: 'local-sqlite',
    listProjects(q = '', userId = null) {
      const term = String(q || '').trim().toLowerCase();
      let rows;
      if (!term) {
        rows = db
          .prepare('SELECT id, name, code FROM projects WHERE active = 1 ORDER BY id')
          .all();
      } else {
        rows = db
          .prepare(
            `SELECT id, name, code
             FROM projects
             WHERE active = 1
               AND (lower(name) LIKE ? OR lower(code) LIKE ?)
             ORDER BY id`
          )
          .all(`%${term}%`, `%${term}%`);
      }

      if (userId) {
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
      return rows;
    },
    getProjectById(id) {
      return db.prepare('SELECT id, name, code FROM projects WHERE id = ? AND active = 1').get(id) || null;
    },
  };
}

export function createProviders(db) {
  return {
    org: createLocalOrgProvider(db),
    projects: createLocalProjectProvider(db),
  };
}
