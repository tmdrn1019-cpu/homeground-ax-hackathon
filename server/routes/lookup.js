import { Router } from 'express';
import { all } from '../db.js';

const router = Router();

// shortcut: 조직도 API 받으면 이 라우트에서 외부 API 조회로 교체
router.get('/users', (_req, res) => {
  const users = all('SELECT id, name, department, role FROM users ORDER BY id ASC');
  res.json(users);
});

// shortcut: 프로젝트 API 받으면 이 라우트에서 외부 API 조회로 교체
router.get('/projects', (_req, res) => {
  const projects = all('SELECT id, code, name FROM projects ORDER BY id ASC');
  res.json(projects);
});

export default router;
