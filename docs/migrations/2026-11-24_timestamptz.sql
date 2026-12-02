-- created_at / updated_at were "timestamp without time zone" filled with the database's UTC clock,
-- but read back by Node as local time (UTC+7): every date was shown 7 hours early, and the
-- "Ngày cấp" on the digital ID card could be one day off. Converts them to timestamptz, keeping
-- the values (interpreted as UTC). Run once, BEFORE starting a backend whose entities use timestamptz.
BEGIN;
ALTER TABLE users          ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
ALTER TABLE identities     ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
ALTER TABLE staff_accounts ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
COMMIT;
