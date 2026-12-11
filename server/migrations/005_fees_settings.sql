-- Frais de demande de devis (payés avant l'envoi de la demande), paramètre modifiable par l'admin.
INSERT INTO settings(key,value) VALUES ('service_request_fee','100'::jsonb) ON CONFLICT (key) DO NOTHING;   -- milli-Pi : 100 = 0,1 π

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_purpose_check;
ALTER TABLE payments ADD CONSTRAINT payments_purpose_check CHECK (purpose IN ('full','deposit','balance','refund','request_fee'));

ALTER TABLE service_requests DROP CONSTRAINT IF EXISTS service_requests_status_check;
ALTER TABLE service_requests ADD CONSTRAINT service_requests_status_check
  CHECK (status IN ('awaiting_fee','requested','quoted','paid','scheduled','in_progress','completed','cancelled','declined'));
ALTER TABLE service_requests ALTER COLUMN status SET DEFAULT 'requested';
ALTER TABLE service_requests ADD COLUMN request_fee BIGINT NOT NULL DEFAULT 0;
ALTER TABLE service_requests ADD COLUMN fee_paid_at TIMESTAMPTZ;
ALTER TABLE service_requests ADD COLUMN declined_at TIMESTAMPTZ;
UPDATE service_requests SET fee_paid_at = created_at WHERE fee_paid_at IS NULL;   -- demandes antérieures : pas de frais
