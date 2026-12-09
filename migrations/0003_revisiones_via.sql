-- Quién hizo el cambio a través de un asistente (por ejemplo, "Claude"). NULL = desde el panel.
ALTER TABLE revisions ADD COLUMN via TEXT;
