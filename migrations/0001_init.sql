-- Personas que pueden entrar al panel.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Sesiones del panel. Solo se guarda el hash del token de la cookie.
CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Intentos fallidos de inicio de sesión, para frenar ataques por fuerza bruta.
CREATE TABLE login_failures (
  email      TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX login_failures_email ON login_failures(email, created_at);

-- Contenido. Cada entrada tiene un borrador y, si se publicó, la versión pública.
-- Las colecciones "single" tienen una sola fila con slug = '_'.
CREATE TABLE entries (
  id             TEXT PRIMARY KEY,
  collection     TEXT NOT NULL,
  slug           TEXT NOT NULL,
  position       REAL NOT NULL DEFAULT 0,
  draft          TEXT NOT NULL CHECK (json_valid(draft)),
  published      TEXT CHECK (published IS NULL OR json_valid(published)),
  version        INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  published_at   TEXT,
  -- Primera publicación: desde ahí el slug ya no cambia solo con el título.
  first_published_at TEXT,
  updated_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (collection, slug)
);
CREATE INDEX entries_collection ON entries(collection, position);

-- Historial: cada guardado y cada publicación deja una copia para poder volver atrás.
CREATE TABLE revisions (
  id         TEXT PRIMARY KEY,
  entry_id   TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  action     TEXT NOT NULL CHECK (action IN ('save', 'publish', 'unpublish', 'restore')),
  data       TEXT NOT NULL CHECK (json_valid(data)),
  user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX revisions_entry ON revisions(entry_id, created_at);

-- Archivos subidos (viven en R2).
CREATE TABLE media (
  key         TEXT PRIMARY KEY,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  width       INTEGER,
  height      INTEGER,
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
