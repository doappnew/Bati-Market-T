const express = require('express');
const { query } = require('../db');
const L = require('../lib');
const { z } = L;
const sr = require('../services/serviceRequests');

const r = express.Router();
const phone = z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, 'numéro invalide');

r.get('/services', L.wrap(async (_req, res) => {
  const { rows } = await query('SELECT id,slug,name,description,image_url,from_price FROM services WHERE is_active ORDER BY sort_order, name');
  res.json({ services: rows });
}));

r.use('/service-requests', L.requireAuth);
r.post('/service-requests', L.wrap(async (req, res) => {
  const b = L.parse(z.object({
    service_id: z.coerce.number().int().positive(), title: z.string().trim().min(3).max(120), description: z.string().trim().min(10).max(3000),
    city: z.string().trim().min(2).max(80), address: z.string().trim().min(3).max(250), phone,
    desired_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('').transform(() => undefined)),
    budget: z.coerce.number().int().positive().max(1e12).optional(),
  }), req.body);
  res.status(201).json({ request: await sr.create(req.user, b) });
}));
r.get('/service-requests', L.wrap(async (req, res) => res.json({ requests: await sr.listMine(req.user.id) })));
r.get('/service-requests/:id', L.wrap(async (req, res) => res.json({ request: await sr.get(L.parse(z.coerce.number().int().positive(), req.params.id), req.user.id) })));
r.post('/service-requests/:id/cancel', L.wrap(async (req, res) => { await sr.cancel(req.user, L.parse(z.coerce.number().int().positive(), req.params.id)); res.json({ ok: true }); }));
module.exports = r;
