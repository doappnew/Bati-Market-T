-- Pi Network + services de construction avec devis.
-- Convention : tous les montants sont des entiers en milli-Pi (1 π = 1000 mπ).

ALTER TABLE users ADD COLUMN pi_uid TEXT UNIQUE;
ALTER TABLE users ADD COLUMN pi_username TEXT;

CREATE SEQUENCE service_request_seq START 1000;

CREATE TABLE services (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  image_url   TEXT,
  from_price  BIGINT CHECK (from_price IS NULL OR from_price >= 0),   -- « à partir de » indicatif (mπ), optionnel
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE service_requests (
  id            BIGSERIAL PRIMARY KEY,
  number        TEXT NOT NULL UNIQUE,
  user_id       BIGINT NOT NULL REFERENCES users(id),
  service_id    BIGINT NOT NULL REFERENCES services(id),
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  city          TEXT NOT NULL,
  address       TEXT NOT NULL,
  phone         TEXT NOT NULL,
  desired_date  DATE,
  budget        BIGINT,                         -- budget indicatif du client (mπ)
  status        TEXT NOT NULL DEFAULT 'requested'
                CHECK (status IN ('requested','quoted','paid','scheduled','in_progress','completed','cancelled','declined')),
  quote_amount  BIGINT CHECK (quote_amount IS NULL OR quote_amount > 0),
  quote_details TEXT,
  quote_valid_until DATE,
  quoted_at     TIMESTAMPTZ,
  amount_paid   BIGINT NOT NULL DEFAULT 0,
  paid_at       TIMESTAMPTZ,
  scheduled_for TIMESTAMPTZ,
  schedule_note TEXT,
  admin_note    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX service_requests_user_idx ON service_requests (user_id, created_at DESC);
CREATE INDEX service_requests_status_idx ON service_requests (status);

CREATE TABLE service_request_events (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT,
  actor_id    BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un paiement concerne soit une commande, soit une demande de service.
ALTER TABLE payments ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE payments ADD COLUMN service_request_id BIGINT REFERENCES service_requests(id);
ALTER TABLE payments ADD CONSTRAINT payments_target_chk CHECK ((order_id IS NOT NULL) <> (service_request_id IS NOT NULL));
ALTER TABLE payments ALTER COLUMN currency SET DEFAULT 'PI';
CREATE INDEX payments_service_idx ON payments (service_request_id);

ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_request_events ENABLE ROW LEVEL SECURITY;
