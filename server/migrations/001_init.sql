-- BATI MARKET - schéma initial (PostgreSQL 14+, compatible Supabase)
-- Tous les montants sont des entiers en FCFA (XOF, sans décimales) : aucune erreur d'arrondi.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ───────── Utilisateurs & sécurité ─────────
CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer'
                CHECK (role IN ('customer','pro','admin','manager','driver','vendor')),
  company_name  TEXT,
  tax_id        TEXT,
  pro_status    TEXT NOT NULL DEFAULT 'none' CHECK (pro_status IN ('none','pending','approved','rejected')),
  loyalty_points INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE,
  referred_by   BIGINT REFERENCES users(id),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE addresses (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label      TEXT NOT NULL DEFAULT 'Domicile',
  kind       TEXT NOT NULL DEFAULT 'home' CHECK (kind IN ('home','site')),
  recipient  TEXT NOT NULL,
  phone      TEXT NOT NULL,
  city       TEXT NOT NULL,
  zone_id    BIGINT,
  street     TEXT NOT NULL,
  landmark   TEXT,
  lat        DOUBLE PRECISION,
  lng        DOUBLE PRECISION,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  details    JSONB,
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

-- ───────── Marketplace (bases) ─────────
CREATE TABLE vendors (
  id            BIGSERIAL PRIMARY KEY,
  owner_user_id BIGINT REFERENCES users(id),
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  status        TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','suspended')),
  commission_bp INTEGER NOT NULL DEFAULT 0,        -- commission en points de base (100 = 1 %)
  is_platform   BOOLEAN NOT NULL DEFAULT FALSE,    -- vendeur « BATI MARKET » en phase 1
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  contact    TEXT,
  phone      TEXT,
  email      TEXT,
  address    TEXT,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Catalogue ─────────
CREATE TABLE categories (
  id         BIGSERIAL PRIMARY KEY,
  parent_id  BIGINT REFERENCES categories(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  description TEXT,
  image_url  TEXT,
  icon       TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE brands (
  id        BIGSERIAL PRIMARY KEY,
  name      TEXT NOT NULL UNIQUE,
  slug      TEXT NOT NULL UNIQUE,
  logo_url  TEXT
);

CREATE TABLE products (
  id            BIGSERIAL PRIMARY KEY,
  vendor_id     BIGINT NOT NULL REFERENCES vendors(id),
  supplier_id   BIGINT REFERENCES suppliers(id),
  category_id   BIGINT NOT NULL REFERENCES categories(id),
  brand_id      BIGINT REFERENCES brands(id),
  sku           TEXT NOT NULL UNIQUE,
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  price         BIGINT NOT NULL CHECK (price >= 0),          -- prix public
  pro_price     BIGINT CHECK (pro_price >= 0),               -- prix professionnel
  wholesale_price BIGINT CHECK (wholesale_price >= 0),       -- prix de gros
  wholesale_min_qty INTEGER,                                 -- seuil d'application du prix de gros
  unit          TEXT NOT NULL DEFAULT 'piece'
                CHECK (unit IN ('piece','sac','kg','tonne','metre','m2','m3','rouleau','carton','paquet','lot')),
  min_qty       INTEGER NOT NULL DEFAULT 1 CHECK (min_qty >= 1),
  low_stock_threshold INTEGER NOT NULL DEFAULT 10,
  weight_kg     NUMERIC(10,3),
  dimensions    TEXT,
  specs         JSONB NOT NULL DEFAULT '{}'::jsonb,
  warranty      TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  is_featured   BOOLEAN NOT NULL DEFAULT FALSE,
  quote_only    BOOLEAN NOT NULL DEFAULT FALSE,              -- affiche « Demander un devis »
  sold_count    INTEGER NOT NULL DEFAULT 0,
  rating_avg    NUMERIC(3,2) NOT NULL DEFAULT 0,
  rating_count  INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  search_vector TSVECTOR
);
CREATE INDEX products_category_idx ON products (category_id);
CREATE INDEX products_brand_idx ON products (brand_id);
CREATE INDEX products_search_idx ON products USING GIN (search_vector);

CREATE TABLE product_images (
  id         BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  alt        TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE price_tiers (            -- prix dégressifs selon la quantité
  id         BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  min_qty    INTEGER NOT NULL CHECK (min_qty >= 2),
  price      BIGINT NOT NULL CHECK (price >= 0),
  UNIQUE (product_id, min_qty)
);

CREATE TABLE reviews (
  id         BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, user_id)
);

CREATE TABLE favorites (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

-- ───────── Stocks ─────────
CREATE TABLE warehouses (
  id        BIGSERIAL PRIMARY KEY,
  name      TEXT NOT NULL,
  city      TEXT NOT NULL,
  address   TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE stock_levels (
  product_id   BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  quantity     INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reserved     INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  PRIMARY KEY (product_id, warehouse_id),
  CHECK (reserved <= quantity)
);

CREATE TABLE stock_movements (
  id           BIGSERIAL PRIMARY KEY,
  product_id   BIGINT NOT NULL REFERENCES products(id),
  warehouse_id BIGINT NOT NULL REFERENCES warehouses(id),
  kind         TEXT NOT NULL CHECK (kind IN ('in','out','reserve','release','adjust','inventory','return')),
  quantity     INTEGER NOT NULL,            -- signé : variation de quantité physique (0 pour reserve/release)
  reserved_delta INTEGER NOT NULL DEFAULT 0,
  reason       TEXT,
  order_id     BIGINT,
  user_id      BIGINT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx ON stock_movements (product_id, created_at DESC);

-- ───────── Livraison ─────────
CREATE TABLE delivery_zones (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  city          TEXT NOT NULL,
  base_fee      BIGINT NOT NULL CHECK (base_fee >= 0),
  per_kg_fee    BIGINT NOT NULL DEFAULT 0,      -- FCFA par tranche de 100 kg
  per_m3_fee    BIGINT NOT NULL DEFAULT 0,
  free_above    BIGINT,                          -- livraison offerte au-delà de ce montant
  is_active     BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE addresses ADD CONSTRAINT addresses_zone_fk FOREIGN KEY (zone_id) REFERENCES delivery_zones(id);

CREATE TABLE carriers (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT REFERENCES users(id),
  name       TEXT NOT NULL,
  phone      TEXT,
  vehicle    TEXT NOT NULL CHECK (vehicle IN ('moto','tricycle','camionnette','camion')),
  plate      TEXT,
  max_weight_kg INTEGER NOT NULL DEFAULT 100,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE
);

-- ───────── Promotions ─────────
CREATE TABLE promotions (
  id           BIGSERIAL PRIMARY KEY,
  code         TEXT UNIQUE,                       -- NULL = promotion automatique
  label        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  value        BIGINT NOT NULL CHECK (value > 0),
  min_order    BIGINT NOT NULL DEFAULT 0,
  max_uses     INTEGER,
  used_count   INTEGER NOT NULL DEFAULT 0,
  pro_only     BOOLEAN NOT NULL DEFAULT FALSE,
  starts_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at      TIMESTAMPTZ,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE
);

-- ───────── Panier ─────────
CREATE TABLE cart_items (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity   INTEGER NOT NULL CHECK (quantity >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

-- ───────── Devis ─────────
CREATE SEQUENCE quote_number_seq START 1;
CREATE TABLE quotes (
  id            BIGSERIAL PRIMARY KEY,
  number        TEXT NOT NULL UNIQUE,
  user_id       BIGINT NOT NULL REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'requested'
                CHECK (status IN ('requested','in_review','sent','accepted','declined','expired','converted')),
  project_title TEXT NOT NULL,
  project_description TEXT,
  site_address  TEXT,
  subtotal      BIGINT NOT NULL DEFAULT 0,
  discount      BIGINT NOT NULL DEFAULT 0,
  transport_fee BIGINT NOT NULL DEFAULT 0,
  total         BIGINT NOT NULL DEFAULT 0,
  valid_until   TIMESTAMPTZ,
  admin_notes   TEXT,
  order_id      BIGINT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at       TIMESTAMPTZ,
  responded_at  TIMESTAMPTZ
);

CREATE TABLE quote_items (
  id          BIGSERIAL PRIMARY KEY,
  quote_id    BIGINT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  product_id  BIGINT REFERENCES products(id),
  description TEXT NOT NULL,
  unit        TEXT NOT NULL DEFAULT 'piece',
  quantity    INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price  BIGINT NOT NULL DEFAULT 0,
  line_total  BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE quote_attachments (
  id        BIGSERIAL PRIMARY KEY,
  quote_id  BIGINT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  filename  TEXT NOT NULL,
  mime      TEXT NOT NULL,
  data      BYTEA NOT NULL,
  size      INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Commandes ─────────
CREATE SEQUENCE order_number_seq START 1000;
CREATE TABLE orders (
  id            BIGSERIAL PRIMARY KEY,
  number        TEXT NOT NULL UNIQUE,
  user_id       BIGINT NOT NULL REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'pending_payment'
                CHECK (status IN ('pending_payment','payment_in_progress','paid','confirmed','preparing',
                                  'ready_to_ship','out_for_delivery','delivered','cancelled','refunded','disputed')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid','refunded')),
  payment_plan  TEXT NOT NULL DEFAULT 'full' CHECK (payment_plan IN ('full','deposit')),
  deposit_pct   INTEGER,
  subtotal      BIGINT NOT NULL,
  discount      BIGINT NOT NULL DEFAULT 0,
  delivery_fee  BIGINT NOT NULL DEFAULT 0,
  total         BIGINT NOT NULL,
  amount_paid   BIGINT NOT NULL DEFAULT 0,
  amount_refunded BIGINT NOT NULL DEFAULT 0,
  promo_code    TEXT,
  address_id    BIGINT REFERENCES addresses(id),
  ship_snapshot JSONB NOT NULL,              -- copie figée de l'adresse
  zone_id       BIGINT REFERENCES delivery_zones(id),
  scheduled_for DATE,
  quote_id      BIGINT REFERENCES quotes(id),
  notes         TEXT,
  warehouse_id  BIGINT REFERENCES warehouses(id),
  points_earned INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_idx ON orders (user_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status);
ALTER TABLE quotes ADD CONSTRAINT quotes_order_fk FOREIGN KEY (order_id) REFERENCES orders(id);

CREATE TABLE order_items (
  id          BIGSERIAL PRIMARY KEY,
  order_id    BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  BIGINT NOT NULL REFERENCES products(id),
  vendor_id   BIGINT NOT NULL REFERENCES vendors(id),
  name        TEXT NOT NULL,
  sku         TEXT NOT NULL,
  unit        TEXT NOT NULL,
  quantity    INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price  BIGINT NOT NULL,
  price_kind  TEXT NOT NULL DEFAULT 'public',
  line_total  BIGINT NOT NULL,
  commission  BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE order_status_history (
  id         BIGSERIAL PRIMARY KEY,
  order_id   BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  note       TEXT,
  user_id    BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Paiements ─────────
CREATE TABLE payments (
  id            BIGSERIAL PRIMARY KEY,
  order_id      BIGINT NOT NULL REFERENCES orders(id),
  user_id       BIGINT NOT NULL REFERENCES users(id),
  provider      TEXT NOT NULL,                    -- cinetpay | paydunya | manual
  method        TEXT,                             -- mtn_momo | moov_money | celtiis_cash | card | cash | transfer
  kind          TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','refund')),
  purpose       TEXT NOT NULL DEFAULT 'full' CHECK (purpose IN ('full','deposit','balance','refund')),
  amount        BIGINT NOT NULL CHECK (amount > 0),
  currency      TEXT NOT NULL DEFAULT 'XOF',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','cancelled')),
  reference     TEXT NOT NULL UNIQUE,             -- identifiant de transaction BATI MARKET
  provider_ref  TEXT,
  checkout_url  TEXT,
  failure_reason TEXT,
  raw_payload   JSONB,
  receipt_number TEXT UNIQUE,
  confirmed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_idx ON payments (order_id);

CREATE TABLE payment_events (        -- journal brut des webhooks (idempotence + audit)
  id          BIGSERIAL PRIMARY KEY,
  provider    TEXT NOT NULL,
  reference   TEXT,
  signature_ok BOOLEAN NOT NULL,
  payload     JSONB,
  outcome     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (        -- grand livre : toute opération financière est tracée
  id          BIGSERIAL PRIMARY KEY,
  order_id    BIGINT REFERENCES orders(id),
  payment_id  BIGINT REFERENCES payments(id),
  vendor_id   BIGINT REFERENCES vendors(id),
  account     TEXT NOT NULL CHECK (account IN ('revenue','refund','commission','vendor_payable','delivery')),
  amount      BIGINT NOT NULL,                     -- signé
  memo        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Livraisons ─────────
CREATE TABLE deliveries (
  id           BIGSERIAL PRIMARY KEY,
  order_id     BIGINT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  carrier_id   BIGINT REFERENCES carriers(id),
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','assigned','picked_up','in_transit','delivered','failed')),
  scheduled_for DATE,
  tracking_code TEXT NOT NULL UNIQUE,
  confirmation_code TEXT NOT NULL,                 -- code remis au client, saisi à la réception
  delivered_at TIMESTAMPTZ,
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE delivery_events (
  id          BIGSERIAL PRIMARY KEY,
  delivery_id BIGINT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Documents, notifications, réclamations ─────────
CREATE SEQUENCE invoice_number_seq START 1;
CREATE TABLE invoices (
  id         BIGSERIAL PRIMARY KEY,
  number     TEXT NOT NULL UNIQUE,
  order_id   BIGINT NOT NULL UNIQUE REFERENCES orders(id),
  user_id    BIGINT NOT NULL REFERENCES users(id),
  total      BIGINT NOT NULL,
  issued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  channel    TEXT NOT NULL DEFAULT 'in_app',
  sent_at    TIMESTAMPTZ,                         -- NULL tant que l'e-mail/SMS n'est pas parti
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE complaints (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  order_id   BIGINT REFERENCES orders(id),
  subject    TEXT NOT NULL,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  response   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- ───────── Triggers utilitaires ─────────
CREATE OR REPLACE FUNCTION products_search_update() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('simple', coalesce(NEW.name,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.sku,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.description,'')), 'C') ||
    setweight(to_tsvector('simple', coalesce(NEW.specs::text,'')), 'D');
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER products_search_trg BEFORE INSERT OR UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION products_search_update();

-- Les tables sont accessibles uniquement via l'API serveur (clé de service) :
-- on active RLS sans politique pour bloquer l'accès direct par l'API publique Supabase.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;
