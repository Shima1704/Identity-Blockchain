-- Data-integrity controls (v2.2): profile hash v3, integrity monitoring, hash-chained activity log,
-- encrypted version history. Needed only where DB_SYNCHRONIZE=false (production).
-- Run BEFORE starting the new backend. Existing audit entries are chained and old profile hashes are
-- upgraded to v3 automatically by the backend on start-up.
-- The contract must be upgraded to IdentityRegistry v1.2.0 (anchorAuditLog): npx hardhat run scripts/upgrade.js --network <net>

BEGIN;

-- 1. Integrity status of each profile
ALTER TABLE identities
  ADD COLUMN IF NOT EXISTS integrity_status     varchar(20),
  ADD COLUMN IF NOT EXISTS integrity_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS integrity_detail     jsonb;

-- 2. Encrypted version history (what "restore" puts back)
CREATE TABLE IF NOT EXISTS identity_versions (
  id           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  identity_id  uuid        NOT NULL,
  version      integer     NOT NULL,
  data_enc     text        NOT NULL,
  data_hash    varchar(64) NOT NULL,
  hash_version smallint    NOT NULL,
  reason       varchar(30) NOT NULL,
  created_by   varchar(50) NOT NULL,
  tx_hash      varchar(80),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_identity_versions_identity ON identity_versions (identity_id, version);

-- 3. Activity log hash chain + its anchors on the blockchain
ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS seq       bigint UNIQUE,
  ADD COLUMN IF NOT EXISTS prev_hash varchar(64),
  ADD COLUMN IF NOT EXISTS hash      varchar(64);

CREATE TABLE IF NOT EXISTS audit_anchors (
  id           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  seq          bigint      NOT NULL UNIQUE,
  hash         varchar(64) NOT NULL,
  tx_hash      varchar(80) NOT NULL,
  block_number bigint,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- 4. Notifications for the root administrator (staff_id = 'admin')
ALTER TABLE staff_notifications ALTER COLUMN staff_id TYPE varchar(64) USING staff_id::text;

-- 5. Temporary card photo: portrait from the face verification (encrypted file in uploads/photos)
ALTER TABLE identities ADD COLUMN IF NOT EXISTS face_photo_filename text;

COMMIT;
