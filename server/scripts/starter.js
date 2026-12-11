// Catalogue de départ (premier démarrage) : produits, services et zones de livraison pour la Côte d'Ivoire.
// Prix en milli-Pi (1 π = 1000 mπ) : valeurs PROVISOIRES à ajuster dans l'espace admin. Images : /img/produits/*.jpg.
const { pool, tx } = require('../src/db');
const { slugify } = require('../src/lib');

const CATS = {
  'Gros œuvre': ['Ciment', 'Fer à béton', 'Agglos et briques'],
  Plomberie: ['Robinetterie'],
  Électricité: ['Câbles'],
  Couverture: ['Tôles'],
  Finitions: ['Carrelage', 'Peinture'],
  Outillage: ['Électroportatif'],
  'Équipements de chantier': ['Brouettes et transport', 'Protection (EPI)'],
  'Quincaillerie générale': ['Vis et boulons'],
  'Machines et équipements': ['Groupes électrogènes'],
};
// [sous-catégorie, nom, sku, prix mπ, unité, stock, image, vedette, ancien prix]
const PRODUCTS = [
  ['Ciment', 'Ciment Portland - sac 50 kg', 'CIM-PORT-50', 500, 'sac', 200, 'ciment', true, 600],
  ['Fer à béton', 'Fer à béton HA 10 mm - barre 12 m', 'FER-HA10-12', 300, 'piece', 300, 'fer-a-beton', true, null],
  ['Agglos et briques', 'Agglo creux 15 cm', 'AGG-15', 12, 'piece', 3000, 'briques-parpaings', false, null],
  ['Robinetterie', 'Mitigeur lavabo chromé', 'ROB-MIT-LAV', 600, 'piece', 60, 'plomberie', true, 750],
  ['Câbles', 'Câble électrique 2,5 mm² - rouleau 100 m', 'CAB-25-100', 800, 'rouleau', 80, 'electricite', false, null],
  ['Électroportatif', 'Perceuse sans fil - kit complet', 'OUT-PERC-KIT', 2000, 'piece', 25, 'outillage', true, 2400],
  ['Peinture', 'Peinture murale blanche - seau 4 L', 'PEI-BLANC-4L', 100, 'piece', 120, 'peinture', false, null],
  ['Vis et boulons', 'Assortiment quincaillerie', 'QUI-ASSORT', 150, 'lot', 90, 'quincaillerie', false, null],
  ['Tôles', 'Tôle ondulée alu-zinc - 3 m', 'TOL-BAC-3', 250, 'piece', 400, 'tole-toiture', true, null],
  ['Carrelage', 'Carrelage sol 60 × 60 cm - m²', 'CAR-60-M2', 180, 'm2', 500, 'carrelage', false, null],
  ['Brouettes et transport', 'Brouette de chantier', 'BRO-CHANT', 400, 'piece', 40, 'brouette', false, null],
  ['Groupes électrogènes', 'Groupe électrogène 5 kVA', 'GRP-5KVA', 5000, 'piece', 8, 'groupe-electrogene', true, null],
  ['Protection (EPI)', 'Kit équipements de protection', 'EPI-KIT', 90, 'lot', 100, 'equipements-protection', false, null],
];
const ZONES = [
  ['Abidjan - Plateau / Cocody', 'Abidjan', 30, 5], ['Abidjan - Marcory / Treichville / Koumassi', 'Abidjan', 30, 5],
  ['Abidjan - Yopougon / Abobo / Adjamé', 'Abidjan', 35, 5], ['Abidjan - Port-Bouët', 'Abidjan', 40, 5],
  ['Bingerville / Anyama / Songon', 'Abidjan', 60, 8], ['Grand-Bassam', 'Grand-Bassam', 80, 10], ['Bouaké', 'Bouaké', 300, 25],
  ['Yamoussoukro', 'Yamoussoukro', 280, 25], ['San-Pédro', 'San-Pédro', 400, 30], ['Daloa', 'Daloa', 350, 30], ['Korhogo', 'Korhogo', 500, 40],
];
const SERVICES = [
  ['Peinture', 'Peinture intérieure et extérieure, enduits et finitions.', 'peinture'], ['Construction de bâtiments', 'Villas, immeubles et clôtures, du plan à la remise des clés.', 'briques-parpaings'],
  ['Maçonnerie', 'Murs, dalles, fondations et ouvrages en béton.', 'ciment'], ['Menuiserie', 'Portes, fenêtres, placards et charpente bois.', 'outillage'],
  ['Ferraillage', 'Pose et ligature des armatures (ferrailleur).', 'fer-a-beton'], ['Coffrage', 'Coffrage de poteaux, poutres et dalles.', 'briques-parpaings'],
  ['Plomberie', 'Installation et dépannage : eau, évacuation, sanitaires.', 'plomberie'], ['Électricité', 'Installation, mise aux normes et dépannage électrique.', 'electricite'],
  ['Tôle et couverture', 'Pose et réfection de toitures.', 'tole-toiture'], ['Carrelage', 'Pose de carrelage sol et mur.', 'carrelage'], ['Ferronnerie', 'Portails, grilles, garde-corps et structures métalliques.', 'quincaillerie'],
];

// Produits ajoutés après le premier lancement : insérés une seule fois, par SKU (aucun doublon, aucun écrasement).
// [catégorie racine, sous-catégorie, nom, sku, prix mπ, unité, stock, image]
const EXTRA = [
  ['Équipements de chantier', 'Échelles et échafaudages', 'Échelle et échafaudage multifonction', 'ECH-MULTI', 900, 'piece', 30, 'echelle'],
  ['Menuiserie', 'Portes', 'Porte-fenêtre aluminium', 'POR-FEN-ALU', 2200, 'piece', 15, 'porte-fenetre'],
  ['Menuiserie', 'Serrures', 'Serrures, cadenas et poignées', 'SER-ASSORT', 120, 'lot', 120, 'serrures'],
  ['Finitions', 'Carrelage', 'Carreaux et faïences décoratifs - m²', 'CAR-FAI-DECO', 200, 'm2', 300, 'faience'],
  ['Gros œuvre', 'Sable et gravier', 'Sable et gravier - m³', 'SAB-GRA-M3', 250, 'm3', 200, 'sable-gravier'],
  ['Plomberie', 'Accessoires de plomberie', 'Accessoires de plomberie : raccords, joints et vannes', 'PLO-ACC', 160, 'lot', 150, 'accessoires-plomberie'],
  ['Électricité', 'Tableaux et disjoncteurs', 'Tableau électrique et disjoncteurs', 'ELE-TAB', 700, 'piece', 40, 'tableau-electrique'],
  ['Outillage', 'Électroportatif', 'Perceuse, meuleuse et scie circulaire', 'OUT-ELEC-3', 3500, 'lot', 12, 'electroportatif'],
  ['Menuiserie', 'Fenêtres', 'Fenêtres en aluminium et bois', 'FEN-ALU-BOIS', 1500, 'piece', 25, 'fenetres-alu'],
  ['Finitions', 'Peinture', 'Rouleaux, pinceaux et matériel de peinture', 'PEI-MATERIEL', 80, 'lot', 120, 'materiel-peinture'],
  ['Couverture', 'Gouttières et accessoires', 'Gouttières et accessoires de toiture', 'COU-GOUT', 220, 'piece', 80, 'gouttieres'],
  ['Outillage', 'Outils à main', 'Marteaux, pinces, tournevis et clés', 'OUT-MAIN-KIT', 300, 'lot', 70, 'outils-main'],
  ['Quincaillerie générale', 'Vis, clous et fixations', 'Vis, clous, charnières et cadenas', 'QUI-VIS-CLOUS', 140, 'lot', 150, 'vis-clous'],
  ['Plomberie', 'Sanitaires', 'Évier de cuisine en inox', 'SAN-EVIER', 650, 'piece', 25, 'evier-inox'],
  ['Plomberie', 'Sanitaires', 'WC en céramique', 'SAN-WC', 900, 'piece', 25, 'wc'],
  ['Électricité', 'Câbles', 'Kit électricité et plomberie (câbles, prises, outils)', 'KIT-ELEC-PLO', 450, 'lot', 40, 'kit-electricite-plomberie'],
];
async function seedExtras() {
  const { rows: [v] } = await pool.query('SELECT id FROM vendors WHERE is_platform');
  const { rows: [wh] } = await pool.query('SELECT id FROM warehouses ORDER BY id LIMIT 1');
  if (!v || !wh) return 0;
  let added = 0;
  for (const [root, sub, name, sku, price, unit, stock, img] of EXTRA) {
    if ((await pool.query('SELECT 1 FROM products WHERE sku=$1', [sku])).rowCount) continue;
    await tx(async c => {
      let { rows: [r] } = await c.query('SELECT id FROM categories WHERE slug=$1', [slugify(root)]);
      if (!r) ({ rows: [r] } = await c.query('INSERT INTO categories(name,slug) VALUES ($1,$2) RETURNING id', [root, slugify(root)]));
      let { rows: [s2] } = await c.query('SELECT id FROM categories WHERE slug=$1', [slugify(sub)]);
      if (!s2) ({ rows: [s2] } = await c.query('INSERT INTO categories(name,slug,parent_id) VALUES ($1,$2,$3) RETURNING id', [sub, slugify(sub), r.id]));
      const { rows: [p] } = await c.query(`INSERT INTO products(vendor_id,category_id,sku,slug,name,description,price,unit,min_qty,weight_kg,low_stock_threshold)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,5,10) ON CONFLICT DO NOTHING RETURNING id`, [v.id, s2.id, sku, slugify(name), name, `${name}. Livraison à Abidjan et dans les grandes villes de Côte d'Ivoire.`, price, unit]);
      if (!p) return;
      await c.query('INSERT INTO product_images(product_id,url,sort_order) VALUES ($1,$2,0)', [p.id, `/img/produits/${img}.jpg`]);
      await c.query('INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,$3)', [p.id, wh.id, stock]);
      await c.query(`INSERT INTO stock_movements(product_id,warehouse_id,kind,quantity,reason) VALUES ($1,$2,'in',$3,'Stock initial')`, [p.id, wh.id, stock]);
      added++;
    });
  }
  if (added) console.log(`catalogue : ${added} produit(s) ajouté(s)`);
  return added;
}

async function seedStarter() {
  const { rowCount } = await pool.query('SELECT 1 FROM products LIMIT 1');
  if (rowCount) return false;
  await tx(async c => {
    const { rows: [v] } = await c.query('SELECT id FROM vendors WHERE is_platform');
    const { rows: [wh] } = await c.query('SELECT id FROM warehouses ORDER BY id LIMIT 1');
    const cat = {}; let so = 0;
    for (const [root, subs] of Object.entries(CATS)) {
      const { rows: [p] } = await c.query('INSERT INTO categories(name,slug,sort_order) VALUES ($1,$2,$3) RETURNING id', [root, slugify(root), so++]);
      for (const s of subs) { const { rows: [ch] } = await c.query('INSERT INTO categories(name,slug,parent_id) VALUES ($1,$2,$3) RETURNING id', [s, slugify(s), p.id]); cat[s] = ch.id; }
    }
    for (const [sub, name, sku, price, unit, stock, img, feat, old] of PRODUCTS) {
      const { rows: [p] } = await c.query(`INSERT INTO products(vendor_id,category_id,sku,slug,name,description,price,old_price,unit,min_qty,weight_kg,is_featured,low_stock_threshold)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,10) RETURNING id`,
      [v.id, cat[sub], sku, slugify(name), name, `${name}. Livraison à Abidjan et dans les grandes villes de Côte d'Ivoire.`, price, old, unit, 10, feat]);
      await c.query('INSERT INTO product_images(product_id,url,sort_order) VALUES ($1,$2,0)', [p.id, `/img/produits/${img}.jpg`]);
      await c.query('INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,$3)', [p.id, wh.id, stock]);
      await c.query(`INSERT INTO stock_movements(product_id,warehouse_id,kind,quantity,reason) VALUES ($1,$2,'in',$3,'Stock initial')`, [p.id, wh.id, stock]);
    }
    for (const [n, city, base, kg] of ZONES) await c.query('INSERT INTO delivery_zones(name,city,base_fee,per_kg_fee,free_above) VALUES ($1,$2,$3,$4,5000) ON CONFLICT DO NOTHING', [n, city, base, kg]);
    let i = 0;
    for (const [n, d, img] of SERVICES) await c.query('INSERT INTO services(slug,name,description,image_url,sort_order) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [slugify(n), n, d, `/img/produits/${img}.jpg`, i++]);
  });
  console.log(`catalogue de départ : ${PRODUCTS.length} produits, ${SERVICES.length} services, ${ZONES.length} zones`);
  return true;
}
module.exports = { seedStarter, seedExtras };
