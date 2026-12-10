// Calcul des prix : public / professionnel / gros / paliers de quantité.
// Le prix appliqué est toujours le plus bas parmi ceux auxquels le client a droit.
function priceFor(product, qty, user, tiers = []) {
  let best = { price: Number(product.price), kind: 'public' };
  const consider = (price, kind) => {
    if (price != null && Number(price) < best.price) best = { price: Number(price), kind };
  };
  if (user && user.role === 'pro' && user.pro_status === 'approved') consider(product.pro_price, 'pro');
  if (product.wholesale_price != null && product.wholesale_min_qty && qty >= product.wholesale_min_qty) {
    consider(product.wholesale_price, 'wholesale');
  }
  for (const t of tiers) if (qty >= t.min_qty) consider(t.price, 'tier');
  return best;
}

function deliveryFee(zone, subtotalAfterDiscount, totalWeightKg) {
  if (!zone) return 0;
  if (zone.free_above != null && subtotalAfterDiscount >= Number(zone.free_above)) return 0;
  const weightBlocks = Math.ceil(Math.max(totalWeightKg, 0) / 100);
  return Number(zone.base_fee) + weightBlocks * Number(zone.per_kg_fee || 0);
}

async function validatePromo(client, code, subtotal, user) {
  if (!code) return { discount: 0, promo: null };
  const { rows } = await client.query(
    `SELECT * FROM promotions WHERE upper(code)=upper($1) AND is_active
       AND starts_at <= now() AND (ends_at IS NULL OR ends_at >= now())`, [code]);
  const p = rows[0];
  const fail = m => { const e = new Error(m); e.status = 400; e.code = 'promo'; throw e; };
  if (!p) fail('Code promo invalide ou expiré');
  if (p.max_uses != null && p.used_count >= p.max_uses) fail('Ce code promo a atteint sa limite d\'utilisation');
  if (subtotal < Number(p.min_order)) fail(`Commande minimale de ${Number(p.min_order) / 1000} π requise pour ce code`);
  if (p.pro_only && !(user && user.role === 'pro' && user.pro_status === 'approved')) fail('Code réservé aux comptes professionnels');
  let discount = p.kind === 'percent' ? Math.floor(subtotal * Number(p.value) / 100) : Number(p.value);
  discount = Math.min(discount, subtotal);
  return { discount, promo: p };
}

module.exports = { priceFor, deliveryFee, validatePromo };
