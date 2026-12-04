-- created_at / updated_at từng là "timestamp without time zone" được điền bằng đồng hồ UTC của database,
-- nhưng Node đọc lại như giờ địa phương (UTC+7): mọi ngày giờ bị hiển thị sớm 7 tiếng, và
-- "Ngày cấp" trên thẻ định danh số có thể lệch một ngày. Chuyển chúng sang timestamptz, giữ nguyên
-- các giá trị (hiểu là UTC). Chạy một lần, TRƯỚC khi khởi động backend có entity dùng timestamptz.
BEGIN;
ALTER TABLE users          ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
ALTER TABLE identities     ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
ALTER TABLE staff_accounts ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
                           ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
COMMIT;
