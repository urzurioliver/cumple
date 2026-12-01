const express = require('express');
const { Pool } = require('pg');
const app = express();
app.use(express.json());
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const ready = pool.query(`
  CREATE TABLE IF NOT EXISTS rsvp (name_key TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now());
  CREATE TABLE IF NOT EXISTS answers (id SERIAL PRIMARY KEY, name_key TEXT NOT NULL, qid INT NOT NULL, answer_key TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS scores (name_key TEXT PRIMARY KEY, name TEXT NOT NULL, best INT NOT NULL);
`);
const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();
const cleanName = s => String(s || '').trim().slice(0, 30);
const wrap = fn => (req, res) => ready.then(() => fn(req, res)).catch(e => { console.error(e); res.status(500).json({ error: 'error' }); });

app.post('/api/rsvp', wrap(async (req, res) => {
  const name = cleanName(req.body.name), status = req.body.status;
  if (!name || !['yes', 'no'].includes(status)) return res.status(400).json({ error: 'datos inválidos' });
  await pool.query(`INSERT INTO rsvp(name_key,name,status) VALUES($1,$2,$3)
    ON CONFLICT (name_key) DO UPDATE SET status=$3, name=$2, updated_at=now()`, [key(name), name, status]);
  res.json({ ok: true });
}));
//hey 
// Krillion: cuanto menos repetida la respuesta (por otras personas), más puntos
app.post('/api/play', wrap(async (req, res) => {
  const name = cleanName(req.body.name), answers = req.body.answers;
  if (!name || !Array.isArray(answers) || answers.length !== 3) return res.status(400).json({ error: 'datos inválidos' });
  const nk = key(name), points = [];
  for (let q = 0; q < 3; q++) {
    const ak = key(answers[q]).slice(0, 60);
    if (!ak) return res.status(400).json({ error: 'respuesta vacía' });
    const { rows } = await pool.query('SELECT COUNT(DISTINCT name_key)::int c FROM answers WHERE qid=$1 AND answer_key=$2 AND name_key<>$3', [q, ak, nk]);
    points.push(Math.round(100 / (rows[0].c + 1)));
    await pool.query('INSERT INTO answers(name_key,qid,answer_key) VALUES($1,$2,$3)', [nk, q, ak]);
  }
  const total = points.reduce((a, b) => a + b, 0);
  const { rows } = await pool.query(`INSERT INTO scores(name_key,name,best) VALUES($1,$2,$3)
    ON CONFLICT (name_key) DO UPDATE SET best=GREATEST(scores.best,$3), name=$2 RETURNING best`, [nk, name, total]);
  res.json({ points, total, best: rows[0].best });
}));

app.get('/api/ranking', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT name, best FROM scores ORDER BY best DESC, name LIMIT 20');
  res.json(rows);
}));

app.get('/api/admin/rsvps', wrap(async (req, res) => {
  if (!process.env.ADMIN_PASSWORD || req.get('x-admin-password') !== process.env.ADMIN_PASSWORD) return res.status(401).json({ error: 'no autorizada' });
  const { rows } = await pool.query('SELECT name, status FROM rsvp ORDER BY updated_at DESC');
  res.json({ yes: rows.filter(r => r.status === 'yes').map(r => r.name), no: rows.filter(r => r.status === 'no').map(r => r.name) });
}));

module.exports = app;
if (require.main === module) app.use(express.static('public')) && app.listen(3000, () => console.log('http://localhost:3000'));
