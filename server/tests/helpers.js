process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/batimarket_test';
process.env.JWT_SECRET = 'test-secret';
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { pool, query } = require('../src/db');
const { migrate } = require('../src/migrate');
const { seedBase } = require('../scripts/seed');
const { createApp } = require('../src/app');
const mock = require('../src/providers/mock');

async function resetDb() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await seedBase();
}

// Mini catalogue de test avec des quantités maîtrisées
async function seedCatalog() {
  const { rows: [v] } = await query('SELECT id FROM vendors WHERE is_platform');
  const { rows: whs } = await query('SELECT id FROM warehouses ORDER BY id');
  const { rows: [cat] } = await query("INSERT INTO categories(name,slug) VALUES ('Gros œuvre','gros-oeuvre') RETURNING id");
  const { rows: [sub] } = await query("INSERT INTO categories(name,slug,parent_id) VALUES ('Ciment','ciment',$1) RETURNING id", [cat.id]);
  const { rows: [b] } = await query("INSERT INTO brands(name,slug) VALUES ('Dangote','dangote') RETURNING id");
  const mk = async (sku, name, price, extra = {}, stock = 100) => {
    const { rows: [p] } = await query(`INSERT INTO products(vendor_id,category_id,brand_id,sku,slug,name,price,pro_price,wholesale_price,wholesale_min_qty,unit,min_qty,weight_kg,quote_only)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sac',$11,$12,$13) RETURNING *`,
    [v.id, sub.id, b.id, sku, sku.toLowerCase(), name, price, extra.pro ?? null, extra.ws ?? null, extra.wsMin ?? null, extra.minQty ?? 1, extra.kg ?? 50, !!extra.quoteOnly]);
    await query('INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,$3)', [p.id, whs[0].id, stock]);
    return p;
  };
  const ciment = await mk('CIM1', 'Ciment CPJ 35', 6000, { pro: 5500, ws: 5000, wsMin: 50 }, 200);
  const rare = await mk('RARE1', 'Pièce rare', 10000, {}, 1);
  const fer = await mk('FER1', 'Fer à béton 10', 4500, {}, 100);
  const devis = await mk('MACH1', 'Machine sur devis', 900000, { quoteOnly: true }, 5);
  const { rows: [zone] } = await query("INSERT INTO delivery_zones(name,city,base_fee,per_kg_fee,free_above) VALUES ('Cotonou','Cotonou',3000,1000,500000) RETURNING *");
  await query("INSERT INTO promotions(code,label,kind,value,min_order) VALUES ('PROMO10','10 %','percent',10,10000)");
  return { ciment, rare, fer, devis, zone, warehouse: whs[0].id };
}

function client() {
  const agent = request.agent(createApp());
  const wrap = m => (url, body) => { const r = agent[m](url).set('X-Requested-With', 'BatiMarket'); return body !== undefined ? r.send(body) : r; };
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete'), raw: agent };
}

async function makeUser(email, role = 'customer', extra = {}) {
  const hash = await bcrypt.hash('Passw0rdTest', 4);
  const { rows: [u] } = await query(`INSERT INTO users(email,password_hash,full_name,role,pro_status,phone,referral_code,company_name) VALUES ($1,$2,$3,$4,$5,'+22997000000',$6,$7) RETURNING *`,
    [email, hash, extra.name || email.split('@')[0], role, extra.pro_status || 'none', 'T' + Math.random().toString(36).slice(2, 8), extra.company || null]);
  return u;
}
async function login(email) {
  const c = client(); const r = await c.post('/api/auth/login', { email, password: 'Passw0rdTest' });
  if (r.status !== 200) throw new Error('login échoué ' + email + ' ' + JSON.stringify(r.body));
  return c;
}
async function makeAddress(c, zoneId) {
  const r = await c.post('/api/auth/addresses', { label: 'Chantier', kind: 'site', recipient: 'Chef de chantier', phone: '+22997111111', city: 'Cotonou', zone_id: zoneId, street: 'Rue 123 Akpakpa' });
  if (r.status !== 201) throw new Error('adresse ' + JSON.stringify(r.body));
  return r.body.address;
}
const stockOf = async (pid) => (await query('SELECT COALESCE(sum(quantity),0)::int AS q, COALESCE(sum(reserved),0)::int AS r FROM stock_levels WHERE product_id=$1', [pid])).rows[0];

module.exports = { resetDb, seedCatalog, client, makeUser, login, makeAddress, stockOf, mock, query, pool };
