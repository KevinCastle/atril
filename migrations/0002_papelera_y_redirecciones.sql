-- Papelera: eliminar marca la entrada; se borra de verdad a los 30 días.
ALTER TABLE entries ADD COLUMN deleted_at TEXT;

-- Direcciones antiguas de entradas ya publicadas, para que los enlaces viejos no se rompan.
-- Apuntan a la entrada (no a un slug), así un segundo cambio no arma cadenas.
CREATE TABLE redirects (
  collection TEXT NOT NULL,
  from_slug  TEXT NOT NULL,
  entry_id   TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (collection, from_slug)
);
CREATE INDEX redirects_entry ON redirects(entry_id);
