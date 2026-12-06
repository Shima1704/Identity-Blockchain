# VNChain — Thiết kế cơ sở dữ liệu và hợp đồng thông minh

## Nguyên tắc chia dữ liệu

| Nơi lưu | Lưu gì | Không lưu gì |
|---|---|---|
| **PostgreSQL** (off-chain) | Tài khoản, hồ sơ định danh (8 trường CCCD **mã hoá AES‑256**), lịch sử phiên bản, phiên đăng nhập, nhật ký quản trị | Mật khẩu dạng rõ (chỉ bcrypt), token dạng rõ (chỉ SHA‑256) |
| **Ethereum** (on-chain) | DID, **mã băm HMAC‑SHA256** của hồ sơ và của số CCCD, trạng thái KYC, điểm neo nhật ký | Bất kỳ dữ liệu cá nhân nào |
| **Ổ đĩa / volume** | Ảnh CCCD (để đối chiếu), ảnh chân dung và ảnh thẻ (**mã hoá**) | Ảnh selfie gốc lúc quét khuôn mặt (chỉ nằm trong RAM) |

Khoá HMAC (`ANCHOR_HASH_KEY`) nằm ở backend, nên người đọc Blockchain không dò ngược được số CCCD (chỉ có ~10¹⁰ giá trị)
từ mã băm. Đổi bất kỳ trường nào trong database mà không qua ứng dụng sẽ làm mã băm không còn khớp với chuỗi.

## Các bảng (PostgreSQL)

Schema đầy đủ: [../migrations/0000_full_schema.sql](../migrations/0000_full_schema.sql). Entity TypeORM:
`backend/src/database/entities/`.

| Bảng | Vai trò | Cột chính |
|---|---|---|
| `users` | Tài khoản công dân | `email`, `phone` (duy nhất), `password_hash` (bcrypt), khoá đăng nhập (`login_attempts`, `locked_until`), token đặt lại mật khẩu (chỉ lưu SHA‑256) |
| `identities` | Hồ sơ định danh của một người dùng, kiêm phiên KYC đang làm dở | `did`, 8 trường CCCD `*_enc` (AES), `data_hash` + `hash_version` (mã băm v3), `cccd_hash`, `kyc_step`, `kyc_status`, `kyc_score`, `tx_hash`, `block_number`, ảnh (`cccd_front_filename`, `face_photo_filename`, `card_photo_*`), duyệt thủ công (`review_*`), tỉnh (`province_code`), toàn vẹn (`integrity_status`, `integrity_detail`) |
| `identity_versions` | Mọi trạng thái hợp lệ của hồ sơ (mã hoá) — nguồn để **khôi phục** khi database bị sửa | `identity_id`, `version`, `data_enc`, `data_hash`, `reason`, `tx_hash` |
| `staff_accounts` | Tài khoản quản lý tỉnh (quản trị viên gốc cấu hình bằng biến môi trường) | `username`, `password_hash`, `province_codes`, `must_change_password`, `password_changed_at`, xoá mềm (`deleted_*`) |
| `staff_notifications` | Thông báo ở biểu tượng chuông (cảnh báo toàn vẹn, đổi thông tin liên hệ, tin nhắn admin) | `staff_id`, `kind`, `title`, `message`, `read_at` |
| `audit_logs` | Nhật ký hoạt động quản trị, dạng **chuỗi mã băm** | `seq`, `prev_hash`, `hash` (HMAC), `actor_*`, `action`, `target_*`, `details`, `ip` |
| `audit_anchors` | Các điểm của chuỗi nhật ký đã neo lên Blockchain | `seq`, `hash`, `tx_hash`, `block_number` |
| `refresh_tokens` | Phiên đăng nhập (refresh token dùng một lần, theo "họ" token) | `subject_type`, `subject_id`, `family_id`, `token_hash`, `used_at`, `revoked_at`, `expires_at`, `family_expires_at` |
| `contact_changes` | Yêu cầu đổi email/SĐT chờ xác nhận qua email | `user_id`, `new_email`, `new_phone`, `token_hash`, `sent_to`, `expires_at`, `confirmed_at`, `cancelled_at` |
| `blocked_identities` | Tài khoản đã xoá không được đăng ký lại (chỉ mã băm) | `email_hash`, `phone_hash`, `cccd_hash`, `label` (đã che), `reason`, `lifted_at` |

Ràng buộc đáng chú ý:
- Mỗi số CCCD chỉ có **một** hồ sơ hoàn tất: chỉ mục duy nhất `uq_identities_cccd_hash_completed` trên `cccd_hash` khi `kyc_step = 'completed'`.
- `identities.user_id` → `users.id`; `contact_changes.user_id` → `users.id` (xoá dây chuyền).

## Hợp đồng thông minh (Solidity 0.8.24, UUPS)

| Hợp đồng | Vai trò |
|---|---|
| `IdentityRegistry` | DID ↔ `{dataHash, cccdHash, kycStatus, kycScore, didStatus}`; chặn một CCCD đăng ký hai DID; lịch sử mã băm nằm trong sự kiện `DataHashUpdated`; thu hồi DID (giải phóng CCCD); neo nhật ký (`anchorAuditLog`) |

Hệ thống chỉ dùng một hợp đồng là `IdentityRegistry`. Hai hợp đồng `CredentialRegistry` (chứng chỉ xác minh được, VC) và
`DataAccessControl` (chia sẻ từng trường cho bên xác minh) từng có trong repo và đã được triển khai lên Sepolia
(`0x85726BAf36B6C5b3fe79A21c1D3dC9D695A544a2`, `0x2272Bc5CDbA429Be0e48551133ED5252BE9eE597`), nhưng backend không gọi đến,
không có màn hình nào dùng, và SRS/HLD không có chức năng cấp VC hay chia sẻ dữ liệu cho bên thứ ba. Mã của hai hợp đồng đã
được gỡ khỏi repo; hai proxy cũ vẫn nằm trên Sepolia (không xoá được khỏi chuỗi) nhưng không còn được dùng.

Phân quyền: ví **admin** (`DEFAULT_ADMIN_ROLE`) nâng cấp, tạm dừng, thu hồi; ví **backend** (`OPERATOR_ROLE`) đăng ký,
cập nhật mã băm, thu hồi DID của tài khoản bị xoá (từ v1.3.0), neo nhật ký.

## Luồng dữ liệu chính

1. **Hoàn tất eKYC**: mã hoá 8 trường → tính `data_hash` (v3) và `cccd_hash` → `registerDID` trên chuỗi → lưu `tx_hash` → ghi phiên bản 1 vào `identity_versions`.
2. **Sửa nơi thường trú**: mã hoá lại → `data_hash` mới → `updateDataHash` trên chuỗi → phiên bản mới.
3. **Kiểm tra toàn vẹn** (định kỳ): tính lại mã băm từ dữ liệu giải mã, so với `data_hash` trong DB và với chuỗi → lệch thì báo động; **khôi phục** bằng phiên bản trong `identity_versions` có mã băm trùng với chuỗi.
4. **Xoá tài khoản**: thu hồi DID trên chuỗi → xoá hồ sơ, lịch sử, ảnh, phiên → (tuỳ chọn) ghi mã băm email/SĐT/CCCD vào `blocked_identities`.
