CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND email <> ''),
  password_hash TEXT NOT NULL,
  cart_revision INTEGER NOT NULL DEFAULT 0 CHECK (cart_revision >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
