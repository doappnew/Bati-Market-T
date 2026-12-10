const { conflict } = require('../lib');

// Choisit un entrepôt capable de servir toutes les lignes (disponible = quantity - reserved).
async function pickWarehouse(client, lines) {
  const { rows: whs } = await client.query('SELECT id,name FROM warehouses WHERE is_active ORDER BY id');
  for (const w of whs) {
    let ok = true;
    for (const l of lines) {
      const { rows } = await client.query(
        'SELECT quantity-reserved AS avail FROM stock_levels WHERE product_id=$1 AND warehouse_id=$2', [l.product_id, w.id]);
      if (!rows[0] || rows[0].avail < l.quantity) { ok = false; break; }
    }
    if (ok) return w.id;
  }
  return null;
}

async function move(client, { productId, warehouseId, kind, quantity = 0, reservedDelta = 0, reason, orderId, userId }) {
  await client.query(
    `INSERT INTO stock_movements(product_id,warehouse_id,kind,quantity,reserved_delta,reason,order_id,user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [productId, warehouseId, kind, quantity, reservedDelta, reason || null, orderId || null, userId || null]);
}

// Réservation atomique : la contrainte CHECK + le WHERE empêchent toute vente au-delà du stock.
async function reserve(client, orderId, warehouseId, lines, userId) {
  for (const l of lines) {
    const r = await client.query(
      `UPDATE stock_levels SET reserved = reserved + $1
        WHERE product_id=$2 AND warehouse_id=$3 AND quantity - reserved >= $1`,
      [l.quantity, l.product_id, warehouseId]);
    if (!r.rowCount) throw conflict(`Stock insuffisant pour « ${l.name || l.product_id} »`);
    await move(client, { productId: l.product_id, warehouseId, kind: 'reserve', reservedDelta: l.quantity, reason: 'Commande', orderId, userId });
  }
}

async function release(client, orderId, warehouseId, lines, reason, userId) {
  for (const l of lines) {
    await client.query(
      'UPDATE stock_levels SET reserved = GREATEST(reserved - $1, 0) WHERE product_id=$2 AND warehouse_id=$3',
      [l.quantity, l.product_id, warehouseId]);
    await move(client, { productId: l.product_id, warehouseId, kind: 'release', reservedDelta: -l.quantity, reason, orderId, userId });
  }
}

// Sortie physique à l'expédition : quantité et réservation diminuent ensemble.
async function commitOut(client, orderId, warehouseId, lines, userId) {
  for (const l of lines) {
    const r = await client.query(
      `UPDATE stock_levels SET quantity = quantity - $1, reserved = reserved - $1
        WHERE product_id=$2 AND warehouse_id=$3 AND reserved >= $1 AND quantity >= $1`,
      [l.quantity, l.product_id, warehouseId]);
    if (!r.rowCount) throw conflict('Incohérence de stock lors de la sortie');
    await move(client, { productId: l.product_id, warehouseId, kind: 'out', quantity: -l.quantity, reservedDelta: -l.quantity, reason: 'Expédition', orderId, userId });
    await client.query('UPDATE products SET sold_count = sold_count + $1 WHERE id=$2', [l.quantity, l.product_id]);
  }
}

async function returnToStock(client, orderId, warehouseId, lines, userId) {
  for (const l of lines) {
    await client.query(
      `INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,$3)
       ON CONFLICT (product_id,warehouse_id) DO UPDATE SET quantity = stock_levels.quantity + $3`,
      [l.product_id, warehouseId, l.quantity]);
    await move(client, { productId: l.product_id, warehouseId, kind: 'return', quantity: l.quantity, reason: 'Retour / remboursement', orderId, userId });
    await client.query('UPDATE products SET sold_count = GREATEST(sold_count - $1,0) WHERE id=$2', [l.quantity, l.product_id]);
  }
}

module.exports = { pickWarehouse, reserve, release, commitOut, returnToStock, move };
