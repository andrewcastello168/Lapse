-- Synthetic pre-migration Lapse schema for disposable local tests.
-- Never apply this fixture to an existing Lapse database.
DO $$
BEGIN
  IF current_database() <> 'lapse_oauth_test' THEN
    RAISE EXCEPTION 'Use the disposable lapse_oauth_test database';
  END IF;
END $$;

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE TABLE master_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, email text NOT NULL, password text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE master_refresh_tokens (
  refresh_token_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES master_users(id), family_id uuid NOT NULL,
  token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE master_categories (
  id serial PRIMARY KEY, name text NOT NULL, image_path text, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE master_items (
  id bigserial PRIMARY KEY, mc_id int NOT NULL REFERENCES master_categories(id), name text NOT NULL,
  image_path text, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE user_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES master_users(id),
  mc_id int NOT NULL REFERENCES master_categories(id), mi_id bigint REFERENCES master_items(id),
  item_name text NOT NULL, expiry_type text NOT NULL, expiry_date date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
WITH category AS (
  INSERT INTO master_categories(name, image_path)
  VALUES ('Synthetic subscriptions', 'fixtures/category.png') RETURNING id
)
INSERT INTO master_items(mc_id, name, image_path)
SELECT id, '0 Synthetic catalog item', 'fixtures/item.png' FROM category;
