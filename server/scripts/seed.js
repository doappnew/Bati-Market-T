// Données de démarrage. Le catalogue, les zones et les entrepôts sont des EXEMPLES à ajuster dans l'admin.
//  - ADMIN_EMAIL / ADMIN_PASSWORD : crée le compte administrateur (obligatoire en production).
//  - SEED_DEMO=true : ajoute catalogue de démonstration + comptes de test (jamais en production réelle).
const bcrypt = require('bcryptjs');
const { pool, tx } = require('../src/db');
const { migrate } = require('../src/migrate');
const { slugify } = require('../src/lib');

const CATS = {
  'Gros œuvre': ['Ciment', 'Fer à béton', 'Agglos et briques', 'Sable et gravier'],
  Plomberie: ['Tuyaux et raccords', 'Robinetterie', 'Sanitaires', 'Pompes'],
  Électricité: ['Câbles', 'Prises et interrupteurs', 'Disjoncteurs', 'Luminaires'],
  Couverture: ['Tôles', 'Charpente', 'Pointes et fixations'],
  Menuiserie: ['Portes', 'Fenêtres', 'Serrures'],
  Finitions: ['Carrelage', 'Peinture', 'Enduits', 'Plafonds'],
  Outillage: ['Électroportatif', 'Outils à main'],
  'Équipements de chantier': ['Brouettes et transport', 'Échelles et échafaudages', 'Protection (EPI)'],
  'Quincaillerie générale': ['Vis et boulons', 'Clous', 'Cadenas et charnières'],
  'Machines et équipements': ['Groupes électrogènes', 'Équipements techniques'],
};
const BRANDS = ['Dangote', 'CIMBENIN', 'NOVACIM', 'Bosch', 'Makita', 'Legrand', 'Grohe', 'Sika', 'Dulux', 'Stanley', 'Total', 'Tigre'];
// [sous-catégorie, nom, marque, SKU, prix, unité, qté min, stock, specs, poids kg, prix pro, prix gros, seuil gros, ancien prix, vedette]
const PRODUCTS = [
  ['Ciment', 'Ciment CPJ 35 - sac 50 kg', 'Dangote', 'CIM-CPJ35-50', 5800, 'sac', 1, 900, { Classe: 'CPJ 35', Poids: '50 kg', Usage: 'Maçonnerie, béton courant' }, 50, 5600, 5450, 100, 6200, true],
  ['Ciment', 'Ciment CPA 42,5 - sac 50 kg', 'CIMBENIN', 'CIM-CPA425-50', 6900, 'sac', 1, 500, { Classe: 'CPA 42,5', Poids: '50 kg', Usage: 'Béton armé, dalles' }, 50, 6700, 6500, 100, null, true],
  ['Ciment', 'Ciment colle carrelage - sac 25 kg', 'Sika', 'CIM-COLLE-25', 7500, 'sac', 1, 220, { Poids: '25 kg', Usage: 'Pose de carrelage intérieur/extérieur' }, 25, 7200, 7000, 50, null, false],
  ['Fer à béton', 'Fer à béton HA 8 mm - barre 12 m', 'Total', 'FER-HA8-12', 3100, 'piece', 1, 1500, { Diamètre: '8 mm', Longueur: '12 m', Nuance: 'HA 500' }, 4.7, 3000, 2900, 100, null, false],
  ['Fer à béton', 'Fer à béton HA 10 mm - barre 12 m', 'Total', 'FER-HA10-12', 4800, 'piece', 1, 1200, { Diamètre: '10 mm', Longueur: '12 m', Nuance: 'HA 500' }, 7.4, 4600, 4450, 100, 5100, true],
  ['Fer à béton', 'Fer à béton HA 12 mm - barre 12 m', 'Total', 'FER-HA12-12', 6900, 'piece', 1, 800, { Diamètre: '12 mm', Longueur: '12 m', Nuance: 'HA 500' }, 10.6, 6600, 6400, 100, null, false],
  ['Agglos et briques', 'Agglo creux 15 cm', 'CIMBENIN', 'AGG-15', 380, 'piece', 50, 12000, { Épaisseur: '15 cm', Dimensions: '40 × 20 × 15 cm', Résistance: '4 MPa' }, 14, 360, 340, 1000, null, true],
  ['Agglos et briques', 'Agglo plein 20 cm', 'CIMBENIN', 'AGG-P20', 480, 'piece', 50, 6000, { Épaisseur: '20 cm', Dimensions: '40 × 20 × 20 cm' }, 20, 460, 440, 1000, null, false],
  ['Agglos et briques', 'Brique rouge cuite', 'NOVACIM', 'BRQ-ROUGE', 250, 'piece', 100, 8000, { Dimensions: '22 × 10,5 × 6 cm' }, 2.2, 240, 225, 1000, null, false],
  ['Sable et gravier', 'Gravier 15/25 - camion benne 10 m³', 'NOVACIM', 'GRA-1525-10', 165000, 'lot', 1, 40, { Granulométrie: '15/25 mm', Volume: '10 m³' }, 15000, 160000, 155000, 3, null, false],
  ['Sable et gravier', 'Sable de rivière - camion benne 10 m³', 'NOVACIM', 'SAB-RIV-10', 130000, 'lot', 1, 40, { Type: 'Sable de rivière lavé', Volume: '10 m³' }, 15000, 125000, 120000, 3, null, false],
  ['Tuyaux et raccords', 'Tuyau PVC pression Ø 50 mm - 6 m', 'Tigre', 'PVC-P50-6', 6500, 'piece', 1, 300, { Diamètre: '50 mm', Longueur: '6 m', Usage: 'Eau potable sous pression' }, 3.6, 6300, 6100, 50, null, false],
  ['Tuyaux et raccords', 'Tuyau PVC évacuation Ø 100 mm - 4 m', 'Tigre', 'PVC-E100-4', 9800, 'piece', 1, 200, { Diamètre: '100 mm', Longueur: '4 m', Usage: 'Évacuation' }, 4.2, 9500, 9200, 50, null, false],
  ['Tuyaux et raccords', 'Coude PVC Ø 100 mm 87°30', 'Tigre', 'PVC-C100', 1200, 'piece', 1, 400, { Diamètre: '100 mm' }, 0.3, 1100, 1000, 50, null, false],
  ['Robinetterie', 'Mitigeur lavabo chromé', 'Grohe', 'ROB-MIT-LAV', 38500, 'piece', 1, 45, { Finition: 'Chrome', Cartouche: 'Céramique 35 mm' }, 1.4, 36500, null, null, 42000, true],
  ['Robinetterie', 'Robinet de puisage laiton 1/2"', 'Grohe', 'ROB-PUI-12', 3500, 'piece', 1, 150, { Matière: 'Laiton', Raccord: '1/2"' }, 0.4, 3300, 3100, 24, null, false],
  ['Sanitaires', 'WC à poser complet avec réservoir', 'Grohe', 'SAN-WC-POSE', 78000, 'piece', 1, 25, { Matière: 'Céramique', Évacuation: 'Sortie horizontale' }, 28, 74000, null, null, null, true],
  ['Sanitaires', 'Lavabo sur colonne', 'Grohe', 'SAN-LAV-COL', 42000, 'piece', 1, 18, { Matière: 'Céramique', Largeur: '55 cm' }, 14, 40000, null, null, null, false],
  ['Pompes', 'Pompe de surface 1 CV', 'Bosch', 'POM-SURF-1CV', 89000, 'piece', 1, 12, { Puissance: '1 CV (0,75 kW)', 'Débit max': '3,6 m³/h', Alimentation: '220 V' }, 11, 85000, null, null, 98000, true],
  ['Câbles', 'Câble électrique 2,5 mm² - rouleau 100 m', 'Legrand', 'CAB-25-100', 42000, 'rouleau', 1, 80, { Section: '2,5 mm²', Longueur: '100 m', Type: 'H07V-U' }, 8, 40000, 38500, 10, null, true],
  ['Câbles', 'Câble électrique 1,5 mm² - rouleau 100 m', 'Legrand', 'CAB-15-100', 27500, 'rouleau', 1, 95, { Section: '1,5 mm²', Longueur: '100 m', Type: 'H07V-U' }, 5.5, 26500, 25500, 10, null, false],
  ['Câbles', 'Câble 6 mm² - mètre', 'Legrand', 'CAB-6-M', 950, 'metre', 10, 1500, { Section: '6 mm²' }, 0.08, 900, 850, 100, null, false],
  ['Prises et interrupteurs', 'Prise 2P+T 16 A encastrable', 'Legrand', 'PRI-2PT', 2200, 'piece', 1, 400, { Courant: '16 A', Type: 'Encastrée' }, 0.1, 2000, 1800, 50, null, false],
  ['Prises et interrupteurs', 'Interrupteur simple allumage', 'Legrand', 'INT-SIMPLE', 1500, 'piece', 1, 450, { Courant: '10 A' }, 0.08, 1400, 1250, 50, null, false],
  ['Disjoncteurs', 'Disjoncteur différentiel 30 mA 40 A', 'Legrand', 'DIS-DIFF-40', 28500, 'piece', 1, 35, { Calibre: '40 A', Sensibilité: '30 mA' }, 0.4, 27000, null, null, null, false],
  ['Luminaires', 'Ampoule LED E27 12 W', 'Legrand', 'LUM-LED-12', 1200, 'piece', 1, 600, { Puissance: '12 W', Culot: 'E27', Température: '4000 K' }, 0.05, 1100, 950, 100, 1500, true],
  ['Luminaires', 'Projecteur LED extérieur 50 W', 'Legrand', 'LUM-PROJ-50', 16500, 'piece', 1, 70, { Puissance: '50 W', Protection: 'IP65' }, 0.9, 15500, null, null, null, false],
  ['Tôles', 'Tôle ondulée bac alu-zinc 0,35 mm - 3 m', 'Total', 'TOL-BAC-35-3', 8200, 'piece', 1, 700, { Épaisseur: '0,35 mm', Longueur: '3 m', Revêtement: 'Alu-zinc' }, 8.5, 7900, 7600, 100, null, true],
  ['Tôles', 'Tôle ondulée bac alu-zinc 0,40 mm - 4 m', 'Total', 'TOL-BAC-40-4', 12500, 'piece', 1, 500, { Épaisseur: '0,40 mm', Longueur: '4 m', Revêtement: 'Alu-zinc' }, 13, 12000, 11500, 100, null, false],
  ['Charpente', 'Chevron bois rouge 6 × 8 cm - 4 m', 'NOVACIM', 'CHV-68-4', 7800, 'piece', 1, 260, { Section: '6 × 8 cm', Longueur: '4 m', Essence: 'Bois rouge' }, 9, 7500, 7200, 50, null, false],
  ['Pointes et fixations', 'Pointes de charpente 100 mm - paquet 5 kg', 'Stanley', 'POI-100-5', 4800, 'paquet', 1, 200, { Longueur: '100 mm', Poids: '5 kg' }, 5, 4600, 4400, 20, null, false],
  ['Portes', 'Porte intérieure isoplane 83 cm', 'NOVACIM', 'POR-ISO-83', 38000, 'piece', 1, 60, { Largeur: '83 cm', Hauteur: '204 cm', Type: 'Isoplane' }, 14, 36000, null, null, null, false],
  ['Portes', 'Porte métallique extérieure 90 cm', 'NOVACIM', 'POR-MET-90', 98000, 'piece', 1, 20, { Largeur: '90 cm', Hauteur: '210 cm', Matière: 'Acier' }, 32, 94000, null, null, 110000, true],
  ['Fenêtres', 'Fenêtre aluminium coulissante 120 × 120', 'NOVACIM', 'FEN-ALU-120', 72000, 'piece', 1, 30, { Dimensions: '120 × 120 cm', Vitrage: 'Simple 5 mm' }, 18, 69000, null, null, null, false],
  ['Serrures', 'Serrure à cylindre 3 clés', 'Stanley', 'SER-CYL-3', 9500, 'piece', 1, 120, { Clés: '3', Entraxe: '70 mm' }, 0.7, 9000, 8500, 12, null, false],
  ['Carrelage', 'Carrelage sol 60 × 60 cm gris - m²', 'NOVACIM', 'CAR-60-GRIS', 9500, 'm2', 5, 900, { Format: '60 × 60 cm', Finition: 'Mat', Classe: 'PEI 4' }, 19, 9100, 8700, 100, 10800, true],
  ['Carrelage', 'Faïence murale 30 × 60 cm blanc - m²', 'NOVACIM', 'CAR-FAI-3060', 7200, 'm2', 5, 600, { Format: '30 × 60 cm', Finition: 'Brillant' }, 15, 6900, 6600, 100, null, false],
  ['Peinture', 'Peinture acrylique intérieure blanc mat - 20 L', 'Dulux', 'PEI-INT-20', 58000, 'piece', 1, 70, { Contenance: '20 L', Rendement: '10 m²/L', Finition: 'Mat' }, 28, 55000, 53000, 10, 64000, true],
  ['Peinture', 'Peinture façade extérieure - 20 L', 'Dulux', 'PEI-EXT-20', 72000, 'piece', 1, 40, { Contenance: '20 L', Finition: 'Satin', Usage: 'Façades' }, 28, 69000, 66000, 10, null, false],
  ['Enduits', 'Enduit de lissage - sac 25 kg', 'Sika', 'END-LIS-25', 9800, 'sac', 1, 150, { Poids: '25 kg', Usage: 'Préparation murs intérieurs' }, 25, 9400, 9000, 40, null, false],
  ['Plafonds', 'Plaque de plâtre BA13 - 2,5 × 1,2 m', 'Sika', 'PLA-BA13', 6800, 'piece', 1, 320, { Épaisseur: '12,5 mm', Dimensions: '2,5 × 1,2 m' }, 22, 6500, 6200, 50, null, false],
  ['Électroportatif', 'Perceuse-visseuse sans fil 18 V', 'Bosch', 'OUT-PERC-18', 79000, 'piece', 1, 30, { Tension: '18 V', Batteries: '2 × 2,0 Ah', Mandrin: '13 mm' }, 1.8, 76000, null, null, 89000, true],
  ['Électroportatif', 'Meuleuse d\'angle 125 mm 900 W', 'Makita', 'OUT-MEU-125', 46000, 'piece', 1, 40, { Disque: '125 mm', Puissance: '900 W' }, 2, 44000, null, null, null, false],
  ['Électroportatif', 'Marteau perforateur SDS-plus 800 W', 'Bosch', 'OUT-PERF-800', 98000, 'piece', 1, 15, { Puissance: '800 W', Mandrin: 'SDS-plus' }, 3.1, 94000, null, null, null, false],
  ['Outils à main', 'Marteau de maçon 800 g', 'Stanley', 'OUT-MAR-800', 6500, 'piece', 1, 120, { Poids: '800 g', Manche: 'Fibre de verre' }, 0.9, 6200, 5900, 12, null, false],
  ['Outils à main', 'Scie égoïne 500 mm', 'Stanley', 'OUT-SCI-500', 7200, 'piece', 1, 80, { Lame: '500 mm' }, 0.5, 6900, null, null, null, false],
  ['Brouettes et transport', 'Brouette de chantier 100 L', 'Stanley', 'EQP-BRO-100', 32000, 'piece', 1, 55, { Capacité: '100 L', Roue: 'Pneumatique' }, 14, 30500, 29000, 10, null, true],
  ['Échelles et échafaudages', 'Échelle aluminium 3 plans 3 × 9 échelons', 'Stanley', 'EQP-ECH-3P', 94000, 'piece', 1, 14, { Échelons: '3 × 9', 'Charge max': '150 kg' }, 11, 90000, null, null, null, false],
  ['Protection (EPI)', 'Casque de chantier', 'Stanley', 'EPI-CASQUE', 3500, 'piece', 1, 300, { Norme: 'EN 397' }, 0.35, 3200, 2900, 20, null, false],
  ['Protection (EPI)', 'Chaussures de sécurité - paire', 'Stanley', 'EPI-CHAUSS', 18500, 'piece', 1, 90, { Norme: 'S3', Embout: 'Acier' }, 1.2, 17500, 16500, 12, null, false],
  ['Vis et boulons', 'Vis à bois 5 × 50 - boîte de 200', 'Stanley', 'VIS-B-550', 3800, 'paquet', 1, 250, { Dimensions: '5 × 50 mm', Quantité: '200' }, 0.9, 3600, 3400, 20, null, false],
  ['Clous', 'Clous de menuisier 70 mm - paquet 1 kg', 'Stanley', 'CLO-70-1', 1400, 'paquet', 1, 500, { Longueur: '70 mm', Poids: '1 kg' }, 1, 1300, 1200, 50, null, false],
  ['Cadenas et charnières', 'Cadenas laiton 50 mm', 'Stanley', 'CAD-50', 4500, 'piece', 1, 150, { Largeur: '50 mm', Matière: 'Laiton' }, 0.4, 4200, 3900, 24, null, false],
  ['Groupes électrogènes', 'Groupe électrogène 5 kVA essence', 'Makita', 'GRP-5KVA', 685000, 'piece', 1, 6, { Puissance: '5 kVA', Carburant: 'Essence', Démarrage: 'Électrique + lanceur' }, 78, 660000, null, null, 740000, true],
  ['Équipements techniques', 'Bétonnière électrique 160 L', 'Makita', 'EQT-BET-160', 295000, 'piece', 1, 8, { Capacité: '160 L', Moteur: '650 W' }, 55, 285000, null, null, null, false],
];

async function seedAdmin(email, pass) {
  const { rows } = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
  if (rows.length) return rows[0].id;
  const { rows: [u] } = await pool.query(`INSERT INTO users(email,password_hash,full_name,role,referral_code) VALUES ($1,$2,'Administrateur','admin','BMADMIN') RETURNING id`, [email, await bcrypt.hash(pass, 11)]);
  return u.id;
}

async function seedBase() {
  const { rowCount } = await pool.query('SELECT 1 FROM vendors WHERE is_platform');
  if (!rowCount) await pool.query("INSERT INTO vendors(name,slug,is_platform,status) VALUES ('BATI MARKET','bati-market',true,'approved')");
  const { rowCount: w } = await pool.query('SELECT 1 FROM warehouses');
  if (!w) await pool.query("INSERT INTO warehouses(name,city,address) VALUES ('Entrepôt principal Abidjan','Abidjan','Zone industrielle de Yopougon, Abidjan'),('Dépôt Bouaké','Bouaké','Route de Yamoussoukro, Bouaké')");
}

async function seedDemo() {
  const { rowCount: has } = await pool.query('SELECT 1 FROM products LIMIT 1');
  if (has) return console.log('catalogue déjà présent : démo ignorée');
  await tx(async c => {
    const { rows: [v] } = await c.query('SELECT id FROM vendors WHERE is_platform');
    const cat = {}; let so = 0;
    for (const [root, subs] of Object.entries(CATS)) {
      const slug = slugify(root);
      const { rows: [p] } = await c.query('INSERT INTO categories(name,slug,sort_order,image_url) VALUES ($1,$2,$3,$4) RETURNING id', [root, slug, so++, `/img/${slug}/${slug}.svg?t=${encodeURIComponent(root)}`]);
      cat[root] = { id: p.id, slug };
      for (const s of subs) {
        const { rows: [ch] } = await c.query('INSERT INTO categories(name,slug,parent_id,sort_order) VALUES ($1,$2,$3,$4) RETURNING id', [s, slugify(s), p.id, 0]);
        cat[s] = { id: ch.id, slug: slugify(s), root: slug };
      }
    }
    const brand = {};
    for (const b of BRANDS) { const { rows: [x] } = await c.query('INSERT INTO brands(name,slug) VALUES ($1,$2) RETURNING id', [b, slugify(b)]); brand[b] = x.id; }
    const { rows: [sup] } = await c.query("INSERT INTO suppliers(name,contact,phone,email) VALUES ('Grossiste Matériaux Bénin (exemple)','M. Adjovi','+22900000000','fournisseur@example.com') RETURNING id");
    const { rows: whs } = await c.query('SELECT id FROM warehouses ORDER BY id');
    for (const [sub, name, br, sku, price, unit, minq, stock, specs, kg, pro, ws, wsMin, old, feat] of PRODUCTS) {
      const slug = slugify(name);
      const { rows: [p] } = await c.query(`INSERT INTO products(vendor_id,supplier_id,category_id,brand_id,sku,slug,name,description,price,old_price,pro_price,wholesale_price,wholesale_min_qty,unit,min_qty,weight_kg,specs,is_featured,low_stock_threshold)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [v.id, sup.id, cat[sub].id, brand[br], sku, slug, name, `${name}. Produit de qualité professionnelle, disponible en retrait ou en livraison sur chantier.`, price, old, pro, ws, wsMin, unit, minq, kg, JSON.stringify(specs), !!feat, Math.max(5, Math.round(stock * 0.1))]);
      const root = cat[sub].root;
      await c.query('INSERT INTO product_images(product_id,url,sort_order) VALUES ($1,$2,0),($1,$3,1)', [p.id, `/img/${root}/${slug}.svg?t=${encodeURIComponent(name)}`, `/img/${root}/${slug}-2.svg`]);
      if (wsMin && ws) await c.query('INSERT INTO price_tiers(product_id,min_qty,price) VALUES ($1,$2,$3)', [p.id, Math.max(10, Math.round(wsMin / 4)), Math.round((price + (pro || price)) / 2)]);
      await c.query('INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,$3),($1,$4,$5)', [p.id, whs[0].id, Math.ceil(stock * 0.7), whs[1].id, Math.floor(stock * 0.3)]);
      await c.query(`INSERT INTO stock_movements(product_id,warehouse_id,kind,quantity,reason) VALUES ($1,$2,'in',$3,'Stock initial'),($1,$4,'in',$5,'Stock initial')`, [p.id, whs[0].id, Math.ceil(stock * 0.7), whs[1].id, Math.floor(stock * 0.3)]);
    }
    const zones = [['Cotonou centre', 'Cotonou', 3000, 1500, 250000], ['Cotonou périphérie', 'Cotonou', 5000, 2000, 300000], ['Abomey-Calavi', 'Abomey-Calavi', 6000, 2500, 350000],
      ['Porto-Novo', 'Porto-Novo', 9000, 3000, 400000], ['Ouidah', 'Ouidah', 10000, 3500, null], ['Parakou', 'Parakou', 45000, 9000, null]];
    for (const [n, ci, b, kg, fa] of zones) await c.query('INSERT INTO delivery_zones(name,city,base_fee,per_kg_fee,free_above) VALUES ($1,$2,$3,$4,$5)', [n, ci, b, kg, fa]);
    await c.query(`INSERT INTO promotions(code,label,kind,value,min_order) VALUES ('BIENVENUE','5 % sur votre première commande','percent',5,20000),('CHANTIER10','10 000 FCFA dès 150 000 FCFA d''achats','fixed',10000,150000)`);
    await c.query(`INSERT INTO promotions(code,label,kind,value,min_order,pro_only) VALUES ('PRO7','7 % réservés aux professionnels','percent',7,100000,true)`);
  });
  const hash = await bcrypt.hash('Demo1234', 11);
  const users = [['manager@batimarket.test', 'Gestionnaire Demo', 'manager'], ['livreur@batimarket.test', 'Koffi Livreur', 'driver'], ['client@batimarket.test', 'Awa Client', 'customer'], ['pro@batimarket.test', 'Entreprise Construire SARL', 'pro']];
  for (const [e, n, r] of users) {
    await pool.query(`INSERT INTO users(email,password_hash,full_name,role,pro_status,company_name,referral_code,phone) VALUES ($1,$2,$3,$4,$5,$6,$7,'+22997000000') ON CONFLICT DO NOTHING`,
      [e, hash, n, r, r === 'pro' ? 'approved' : 'none', r === 'pro' ? 'Construire SARL' : null, 'BM' + Math.random().toString(16).slice(2, 8).toUpperCase()]);
  }
  const { rows: [drv] } = await pool.query("SELECT id FROM users WHERE email='livreur@batimarket.test'");
  await pool.query("INSERT INTO carriers(user_id,name,phone,vehicle,plate,max_weight_kg) VALUES ($1,'Koffi Livreur','+22997000001','tricycle','AB-1234-RB',500),(NULL,'Transport Express Camion','+22997000002','camion','CD-5678-RB',10000),(NULL,'Moto Rapide','+22997000003','moto','EF-9012-RB',40)", [drv.id]);
  console.log(`démo : ${PRODUCTS.length} produits, comptes de test (mot de passe Demo1234)`);
}

async function main() {
  await migrate();
  await seedBase();
  const email = process.env.ADMIN_EMAIL, pass = process.env.ADMIN_PASSWORD;
  if (email && pass) { await seedAdmin(email.toLowerCase(), pass); console.log('administrateur prêt :', email); }
  else if (process.env.SEED_DEMO === 'true') { await seedAdmin('admin@batimarket.test', 'Admin1234'); console.log('admin de démo : admin@batimarket.test / Admin1234'); }
  else console.warn('ADMIN_EMAIL / ADMIN_PASSWORD absents : aucun administrateur créé');
  if (process.env.SEED_DEMO === 'true') await seedDemo();
}
module.exports = { seedBase, seedDemo, seedAdmin };
if (require.main === module) main().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
