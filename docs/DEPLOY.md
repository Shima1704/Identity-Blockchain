# Triển khai VNChain

Danh sách việc cần làm khi đưa hệ thống lên môi trường thật (server/testnet), dùng cho máy chủ riêng (VPS).
Hướng dẫn từng bước với Vercel + Railway + Neon + Sepolia (cách đang chạy hiện tại): [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md).

## 1. Smart contract

```bash
cd contracts
cp .env.example .env   # SEPOLIA_RPC_URL, PRIVATE_KEY, ADMIN_ADDRESS, BACKEND_WALLET
npx hardhat test test/IdentityRegistry.test.js test/CredentialRegistry.test.js test/DataAccessControl.test.js   # 25 test phải pass
npx hardhat run scripts/deploy.js --network sepolia
```

- `ADMIN_ADDRESS`: ví có quyền nâng cấp/tạm dừng/thu hồi. Nên dùng ví multisig, **khác** ví backend.
- `BACKEND_WALLET`: ví backend dùng để ký giao dịch; chỉ nhận `OPERATOR_ROLE` / `ISSUER_ROLE`.
  Nạp ETH testnet cho ví này để trả phí gas (mỗi lần định danh ≈ 172.000 gas).
- Script tự kiểm tra quyền sau khi deploy và ghi địa chỉ vào `deployments/addresses.<chainId>.json`.
- Nâng cấp contract sau này (giữ nguyên dữ liệu): `npx hardhat run scripts/upgrade.js --network sepolia`
  bằng ví admin (chỉ IdentityRegistry: `scripts/upgrade-identity.js`). Giữ lại thư mục `contracts/.openzeppelin/`
  (chứa thông tin layout bộ nhớ của proxy). Từ **v1.3.0** ví backend được thu hồi DID khi xoá tài khoản.
- Đo gas: `npx hardhat run scripts/gas-report.js`.

## 2. Backend (`backend/.env`, mẫu ở `.env.example`)

| Biến | Ghi chú |
|---|---|
| `NODE_ENV=production` | Bật kiểm tra cấu hình: thiếu/để mặc định khóa bí mật thì backend **không khởi động** |
| `JWT_SECRET`, `AES_SECRET_KEY` | ≥ 32 ký tự ngẫu nhiên. **Không đổi `AES_SECRET_KEY`** khi đã có dữ liệu (dữ liệu cũ sẽ không giải mã được) |
| `ANCHOR_HASH_KEY` | ≥ 32 ký tự ngẫu nhiên, khóa HMAC cho mã băm ghi lên Blockchain. **Không đổi** sau khi đã có định danh trên chuỗi |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` | Tạo hash: `npm run admin:hash -- "<mật khẩu mạnh>"`. Để trống hash = tắt đăng nhập admin |
| `DB_PASSWORD`, `DB_SYNCHRONIZE=false` | Production không tự sửa bảng. Tạo bảng lần đầu bằng cách chạy 1 lần với `DB_SYNCHRONIZE=true` ở môi trường staging, hoặc dùng migration |
| `AI_SERVICE_API_KEY` | ≥ 16 ký tự, trùng với `ai-services/.env` |
| `FRONTEND_URL` | Domain thật của frontend (CORS + link trong email) |
| `IDENTITY_CONTRACT_ADDRESS`, `OPERATOR_PRIVATE_KEY`, `BLOCKCHAIN_RPC_URL`, `CHAIN_ID` | Từ bước 1; khóa là của `BACKEND_WALLET` |
| `BREVO_API_KEY`, `MAIL_FROM` | Gửi email (quên mật khẩu, xác nhận đổi email/SĐT, thông báo xoá tài khoản) qua API Brevo. Dùng khi máy chủ chặn SMTP |
| `SMTP_*` | Thay cho Brevo khi máy chủ cho phép SMTP (ví dụ Gmail App Password) |
| `PROXY_SHARED_SECRET` | ≥ 32 ký tự, **giống hệt** trên frontend: để backend biết IP thật của người dùng khi request đi qua proxy của frontend |
| `TRUST_PROXY` | Số lớp reverse proxy đứng trước backend (ví dụ `1` sau Nginx/Railway) |
| `INTEGRITY_SCAN_MINUTES` | Chu kỳ tự đối chiếu mọi hồ sơ và nhật ký với Blockchain (mặc định 60; `0` = tắt) |
| `UNFINISHED_ACCOUNT_HOURS` | Số giờ người dùng được bỏ dở quy trình định danh (chưa hoàn tất bước 4) trước khi tài khoản bị xoá tự động; người dùng nhận email, quản trị viên và người quản lý nhận thông báo (mặc định 2; `0` = tắt) |
| `AUDIT_ANCHOR_MINUTES` | Chu kỳ neo điểm cuối nhật ký hoạt động lên Blockchain (mặc định 60; `0` = tắt). Mỗi lần neo là 1 giao dịch (tốn gas), chỉ gửi khi nhật ký có mục mới |

```bash
npm ci && npm test && npm run build && npm run start:prod
```

- Swagger (`/api/docs`) tắt mặc định ở production (`SWAGGER_ENABLED=true` để bật).
- Ảnh CCCD (`src/uploads/cccd`) và ảnh thẻ mã hóa (`src/uploads/photos`) phải nằm trên ổ đĩa bền vững và được sao lưu.

### Tài khoản quản trị và quản lý

- **Quản trị viên** (1 tài khoản): cấu hình bằng `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH`. Quản trị viên tạo, vô hiệu hoá,
  đặt lại mật khẩu cho **quản lý** ở trang `/admin/staff` và xem nhật ký ở `/admin/audit`.
- **Quản lý**: duyệt hồ sơ, quản lý người dùng. Cả hai đăng nhập ở `/admin/login`; quản lý phải đổi mật khẩu tạm ở lần đầu.

### Nâng cấp cơ sở dữ liệu đã có dữ liệu

Khi `DB_SYNCHRONIZE=false`, chạy các file trong `docs/migrations/` theo thứ tự tên **trước** khi khởi động backend mới:

```bash
psql -U identity_user -d identity_db -f docs/migrations/2026-11-24_timestamptz.sql
psql -U identity_user -d identity_db -f docs/migrations/2026-11-25_integrity.sql
psql -U identity_user -d identity_db -f docs/migrations/2026-12-02_refresh_tokens.sql
psql -U identity_user -d identity_db -f docs/migrations/2026-12-02_contact_changes.sql
psql -U identity_user -d identity_db -f docs/migrations/2026-12-04_blocked_identities.sql
psql -U identity_user -d identity_db -f docs/migrations/2026-12-06_consents_face_attempts.sql
```

Database **mới hoàn toàn** thì chỉ chạy `docs/migrations/0000_full_schema.sql`, không chạy các file có ngày.

`2026-11-25_integrity.sql` cần contract **v1.2.0** (hàm `anchorAuditLog`): chạy `scripts/upgrade.js` trước. Khi khởi động,
backend tự xâu chuỗi các mục nhật ký cũ và nâng mã băm hồ sơ cũ (v1/v2) lên v3 — chỉ với hồ sơ còn khớp chuỗi.

### Kiểm soát dữ liệu bị sửa (trang `/admin/integrity`, chỉ quản trị viên)

- Mỗi hồ sơ được băm toàn bộ 8 trường CCCD (v3, HMAC) và ghi lên chuỗi; trạng thái KYC trong DB cũng được so với chuỗi.
- Backend tự quét định kỳ; hồ sơ lệch được đánh dấu **Bị sửa ngoài hệ thống**, quản trị viên nhận cảnh báo ở chuông.
- **Khôi phục** (nhập lại mật khẩu admin) ghi lại phiên bản lịch sử (mã hoá AES) có mã băm trùng với chuỗi.
- Nhật ký hoạt động là chuỗi mã băm; nút **Kiểm chứng nhật ký** phát hiện mục bị sửa/xoá, điểm neo trên chuỗi phát hiện việc viết lại toàn bộ.
- Hồ sơ chưa có trên chuỗi (mạng lỗi lúc định danh, hoặc mạng thử nghiệm bị reset) được tự ghi lên ở lần quét kế tiếp — chỉ khi dữ liệu còn khớp mã băm; quản trị viên cũng có thể bấm **Ghi lên Blockchain**.

## 3. AI service (`ai-services/.env`)

- `AI_SERVICE_API_KEY` giống backend; chỉ mở cổng 8000 trong mạng nội bộ (backend gọi), không public ra internet.
- Model `w600k_r50.onnx` (InsightFace buffalo_l) chỉ được dùng cho **nghiên cứu, phi thương mại**, xem `docs/MODELS.md`.

## 4. Frontend

```bash
# .env.production
#   NEXT_PUBLIC_API_URL=https://api.<domain>   (địa chỉ backend; file tải lên đi thẳng tới đây)
#   PROXY_SHARED_SECRET=<giống backend>
npm ci && npm run build && npm start
```

Trình duyệt gọi `/api/*` của chính frontend; `src/proxy.ts` chuyển tiếp tới backend, nên cookie phiên đăng nhập là cookie
bên thứ nhất.

## 5. Kiểm tra sau khi triển khai

1. Đăng ký → quét CCCD → quét khuôn mặt → hoàn tất → thêm ảnh thẻ → dashboard.
2. Trang hoàn tất có mã giao dịch; dashboard admin, mục "Bản ghi Blockchain" tăng 1.
3. Đăng nhập trang quản trị `/admin/login` bằng mật khẩu đã tạo hash.
4. Quên mật khẩu và đổi email: email đến trong vòng vài giây (xem cả mục Spam).
5. Trang `/admin/integrity`: hồ sơ vừa tạo ở trạng thái "Khớp Blockchain".
