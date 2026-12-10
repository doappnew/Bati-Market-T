const express = require('express');
const { query } = require('../db');
const L = require('../lib');
const { z } = L;
const payments = require('../services/payments');
const pi = require('../services/pi');
const piApi = require('../services/piApi');

const r = express.Router();
r.get('/config', (_req, res) => res.json({ enabled: piApi.enabled() }));
r.use(L.requireAuth);
const needPi = user => { if (!user.pi_uid) throw L.forbidden('Connectez votre compte Pi pour payer'); };
const id = z.coerce.number().int().positive();

r.post('/orders/:id/intent', L.wrap(async (req, res) => {
  needPi(req.user);
  const t = await payments.initiate(req.user, L.parse(id, req.params.id), 'pi', 'pi');
  const { rows: [o] } = await query('SELECT number FROM orders WHERE id=$1', [req.params.id]);
  res.status(201).json({ reference: t.reference, amount: t.amount, memo: `Commande ${o.number}` });
}));
r.post('/service-requests/:id/intent', L.wrap(async (req, res) => {
  needPi(req.user);
  res.status(201).json(await payments.initiateService(req.user, L.parse(id, req.params.id)));
}));
r.post('/approve', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ paymentId: z.string().min(8).max(200), reference: z.string().min(6).max(60) }), req.body);
  res.json(await pi.approve(req.user, b));
}));
r.post('/complete', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ paymentId: z.string().min(8).max(200), txid: z.string().min(8).max(200) }), req.body);
  res.json(await pi.complete(req.user, b));
}));
r.post('/incomplete', L.wrap(async (req, res) => res.json(await pi.incomplete(req.user, req.body && req.body.payment))));
r.post('/cancel', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ reference: z.string().min(6).max(60) }), req.body);
  res.json(await pi.cancelByUser(req.user, b.reference));
}));
module.exports = r;
