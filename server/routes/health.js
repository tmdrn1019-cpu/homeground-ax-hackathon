import { Router } from 'express';
import { get } from '../db.js';

const router = Router();

router.get('/', (_req, res) => {
  get('SELECT 1 AS ok');
  res.json({ ok: true });
});

export default router;
