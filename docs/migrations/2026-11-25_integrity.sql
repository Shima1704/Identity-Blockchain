-- Các biện pháp kiểm soát toàn vẹn dữ liệu (v2.2): mã băm hồ sơ v3, giám sát toàn vẹn, nhật ký hoạt động dạng chuỗi mã băm,
-- lịch sử phiên bản đã mã hoá. Chỉ cần ở nơi DB_SYNCHRONIZE=false (production).
-- Chạy TRƯỚC khi khởi động backend mới. Các mục nhật ký đã có được nối chuỗi và mã băm hồ sơ cũ được
-- backend tự nâng lên v3 khi khởi động.
-- Hợp đồng phải được nâng cấp lên IdentityRegistry v1.2.0 (anchorAuditLog): npx hardhat run scripts/upgrade.js --network <net>

BEGIN;

-- 1. Trạng thái toàn vẹn của mỗi hồ sơ
ALTER TABLE identities
  ADD COLUMN IF NOT EXISTS integrity_status     varchar(20),
  ADD COLUMN IF NOT EXISTS integrity_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS integrity_detail     jsonb;

-- 2. Lịch sử phiên bản đã mã hoá (thứ mà "khôi phục" đưa lại)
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

-- 3. Chuỗi mã băm nhật ký hoạt động + các điểm neo của nó trên Blockchain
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

-- 4. Thông báo cho quản trị viên gốc (staff_id = 'admin')
ALTER TABLE staff_notifications ALTER COLUMN staff_id TYPE varchar(64) USING staff_id::text;

-- 5. Ảnh thẻ tạm: ảnh chân dung từ lần xác thực khuôn mặt (file mã hoá trong uploads/photos)
ALTER TABLE identities ADD COLUMN IF NOT EXISTS face_photo_filename text;

COMMIT;
