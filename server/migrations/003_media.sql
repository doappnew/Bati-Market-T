-- Stockage des images dans PostgreSQL (le disque de Render est éphémère).
CREATE TABLE media (
  id         BIGSERIAL PRIMARY KEY,
  filename   TEXT NOT NULL,
  mime       TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  data       BYTEA NOT NULL,
  size       INTEGER NOT NULL,
  user_id    BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE media ENABLE ROW LEVEL SECURITY;
