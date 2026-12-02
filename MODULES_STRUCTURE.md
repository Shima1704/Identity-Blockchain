# 📐 Cấu Trúc Module Hệ Thống VNChain Identity

## 🏗️ Tổng Quan Kiến Trúc

```
VNChain Identity System
│
├── Frontend (Next.js - Port 5173)
│   ├── Pages (Giao diện)
│   ├── Components (UI Components)
│   └── Services (API Calls)
│
├── Backend (NestJS - Port 3000)
│   ├── Auth Module (Xác thực)
│   ├── KYC Module (Quy trình KYC)
│   ├── Blockchain Module (Tương tác Blockchain)
│   └── Admin Module (Quản trị)
│
├── AI Services (FastAPI - Port 8000)
│   ├── OCR Module (Nhận dạng chữ)
│   ├── Face Recognition (Nhận diện khuôn mặt)
│   └── Anti-Spoof (Chống giả mạo)
│
├── Smart Contracts (Solidity)
│   └── IdentityContract
│
└── Database (PostgreSQL + MinIO)
    ├── Users & Profiles
    ├── KYC Requests
    ├── Images (MinIO)
    └── Blockchain Records
```

---

## 🔐 Module 1: Authentication (Xác Thực & Quản Lý Tài Khoản)

### Vị Trí: `/backend/src/modules/auth`

### Chức Năng
- **FR-01**: Đăng ký tài khoản (email + password)
- **FR-02**: Đăng nhập, refresh token, đăng xuất
- **FR-03**: Nhập & cập nhật thông tin cá nhân
- **BR-01**: Giới hạn đăng nhập sai (5 lần → khoá 15 phút)
- **BR-02**: Token quản lý (Access: 15m, Refresh: 7d)

### Key Files
```
auth/
├── auth.controller.ts       # API endpoints
├── auth.service.ts          # Business logic
├── auth.module.ts           # Module definition
├── strategies/
│   ├── jwt.strategy.ts      # JWT strategy
│   └── local.strategy.ts    # Local strategy
├── guards/
│   └── jwt.guard.ts         # JWT guard
└── dto/
    ├── login.dto.ts
    ├── register.dto.ts
    └── profile.dto.ts
```

### API Endpoints
```
POST   /api/auth/register          # Đăng ký
POST   /api/auth/login             # Đăng nhập
POST   /api/auth/refresh           # Refresh token
POST   /api/auth/logout            # Đăng xuất
GET    /api/auth/me                # Thông tin hiện tại
PUT    /api/me/profile             # Cập nhật profile
GET    /api/consents/current       # Xem đồng ý
POST   /api/consents               # Tạo đồng ý
POST   /api/consents/{purpose}/withdraw  # Rút đồng ý
```

### Database Tables
- `users` - Tài khoản người dùng
- `profiles` - Thông tin cá nhân (mã hoá)
- `consents` - Đồng ý xử lý dữ liệu
- `refresh_tokens` - Refresh tokens
- `access_logs` - Log truy cập

---

## 📸 Module 2: Face Recognition (Quét Khuôn Mặt & Liveness)

### Vị Trí: `/ai-services/` (Python) + `/backend/src/modules/face`

### Chức Năng
- **FR-06**: Cấp nonce & hai hành động ngẫu nhiên
- **FR-07 & FR-08**: MediaPipe phát hiện & kiểm tra liveness (browser)
- **FR-09**: Kiểm tra liveness & chống giả mạo (server)
- **BR-05**: Nonce hiệu lực 60 giây, dùng 1 lần
- **BR-06**: Chuỗi 60 khung hình (2 hành động)

### Key Files - AI Services
```
ai-services/
├── main.py                     # FastAPI app
├── face_recognition/           # Face recognition module
│   ├── face_detector.py
│   ├── liveness_check.py
│   └── anti_spoof.py
└── utils/
    └── image_processor.py
```

### Key Files - Backend
```
backend/src/modules/face/
├── face.controller.ts
├── face.service.ts
├── face.module.ts
└── dto/
    ├── challenge.dto.ts
    └── verify-face.dto.ts
```

### API Endpoints
```
POST   /api/kyc/requests/{id}/challenge    # Lấy nonce & hành động
POST   /api/kyc/requests/{id}/face         # Gửi 60 khung & ảnh chính
GET    /internal/health                     # Check AI services status
POST   /internal/face/analyze               # Phân tích liveness (internal)
POST   /internal/face/compare               # So sánh khuôn mặt (internal)
```

### Thông Số (BR-06)
- Mỗi hành động: 3 giây ở 10 khung/giây = 30 khung
- Hai hành động: 60 khung
- Tối đa gói: 6 MB
- Nonce: 60 giây hiệu lực
- Thử tối đa: 3 lần (nếu 3 lần thất bại → REJECTED)

---

## 🪪 Module 3: OCR & ID Card Recognition (Quét Căn Cước)

### Vị Trí: `/ai-services/` + `/backend/src/modules/ocr`

### Chức Năng
- **FR-10**: Chụp & kiểm tra chất lượng ảnh
- **FR-11**: OCR căn cước (CCCD chip & thẻ 01/07/2024)
- **FR-12**: Xem & sửa tay kết quả OCR
- **BR-17**: Chỉ hỗ trợ CCCD gắn chip & thẻ từ 01/7/2024

### Key Files - AI Services
```
ai-services/
├── cccd_ocr/
│   ├── ocr_engine.py        # PaddleOCR/VietOCR
│   ├── mrz_reader.py        # MRZ (Machine Readable Zone)
│   └── card_detector.py     # Phát hiện thẻ
└── models/
    └── card_models.py       # Mô hình thẻ
```

### Key Files - Backend
```
backend/src/modules/ocr/
├── ocr.controller.ts
├── ocr.service.ts
├── ocr.module.ts
└── dto/
    ├── id-card.dto.ts
    ├── ocr-result.dto.ts
    └── ocr-field.dto.ts
```

### API Endpoints
```
POST   /api/kyc/requests/{id}/id-card       # Upload ảnh thẻ
PATCH  /api/kyc/requests/{id}/ocr-fields    # Sửa kết quả OCR
GET    /internal/ocr/id-card                # OCR (internal)
```

### Database Tables
- `kyc_ocr_fields` - Kết quả OCR từng trường
- `kyc_images` - Lưu khoá ảnh trong MinIO

### Thông Số (BR-14)
- Thời lưu ảnh: 7 ngày sau khi yêu cầu kết thúc
- Độ tin cậy ≥ 0.80 được đánh dấu
- CCCD gắn chip & thẻ 2024 được hỗ trợ
- MRZ được đọc nếu có (kiểm chứng chéo)

---

## ⚖️ Module 4: Face Matching & Verification (So Khớp Khuôn Mặt)

### Vị Trí: `/backend/src/modules/matching` + `/ai-services/`

### Chức Năng
- **FR-13**: So khớp khuôn mặt (ArcFace embedding)
- **FR-14**: Đối chiếu thông tin (OCR vs Khai báo)
- **FR-15**: Kiểm tra số căn cước không trùng
- **BR-11**: θ_high (FAR ≤ 1%), θ_low (FRR chấp nhận)

### Key Files - AI Services
```
ai-services/
└── face_embedding/
    ├── arcface_model.py     # ArcFace ResNet-50
    └── embedding.py         # Trích embedding
```

### Key Files - Backend
```
backend/src/modules/matching/
├── matching.controller.ts
├── matching.service.ts
├── matching.module.ts
└── dto/
    └── match-result.dto.ts
```

### API Endpoints
```
POST   /api/kyc/requests/{id}/match         # Yêu cầu so khớp & đối chiếu
GET    /internal/face/compare               # So sánh cosine (internal)
```

### Database Tables
- `kyc_requests` - Trạng thái yêu cầu KYC
- `kyc_attempt_logs` - Log từng lần thử

### Thông Số (BR-11)
- ArcFace: embedding 512 chiều
- Chuẩn hoá độ dài 1
- Cosine similarity: [-1, 1]
- θ_high: điểm từ FAR ≤ 1%
- θ_low: điểm thấp hơn
- Vùng giữa: cho chụp lại 1 lần

---

## ⛓️ Module 5: Blockchain Integration (Ghi Blockchain)

### Vị Trí: `/backend/src/modules/blockchain` + `/contracts`

### Chức Năng
- **FR-16**: Xác nhận & ghi Blockchain
- **FR-17**: Theo dõi & gửi lại giao dịch
- **BR-13**: Đủ 3 xác nhận → VERIFIED

### Smart Contract
```solidity
// contracts/IdentityContract.sol
pragma solidity ^0.8.x;

enum Status { None, Active, Revoked }

struct IdentityRecord {
  bytes32 dataHash;          // Hash dữ liệu xác thực
  uint64 updatedAt;          // Timestamp
  uint32 version;            // Version số
  Status status;             // Trạng thái
}

mapping(bytes32 => IdentityRecord) records;  // Key: userRef (HMAC)

function registerIdentity(bytes32 userRef, bytes32 dataHash)
function replaceIdentity(bytes32 userRef, bytes32 newDataHash)
function revokeIdentity(bytes32 userRef)
function getRecord(bytes32 userRef) returns (IdentityRecord)
```

### Key Files - Backend
```
backend/src/modules/blockchain/
├── blockchain.controller.ts
├── blockchain.service.ts
├── blockchain.module.ts
└── dto/
    ├── register.dto.ts
    └── blockchain-tx.dto.ts
```

### Key Files - Contracts
```
contracts/
├── IdentityContract.sol
├── scripts/
│   ├── deploy.js           # Deploy contract
│   └── verify.js           # Verify trên Etherscan
├── test/
│   └── IdentityContract.test.js
├── hardhat.config.js
└── .env
```

### API Endpoints
```
POST   /api/kyc/requests/{id}/confirm       # Gửi lên blockchain
GET    /api/kyc/requests/{id}/transaction   # Xem trạng thái tx
POST   /api/kyc/requests/{id}/retry-tx      # Gửi lại khi lỗi
POST   /api/me/identity/verify-integrity    # Kiểm chứng dữ liệu
```

### Database Tables
- `blockchain_records` - Log giao dịch
- `profiles` - Lưu salt (HMAC)

### Thông Số (BR-13)
- Đủ 3 xác nhận → VERIFIED
- Tự gửi lại tối đa 3 lần (1, 2, 4 phút)
- Người dùng gửi lại ≤ 2 lần
- Timeout: 30 phút mỗi lần

---

## 🔍 Module 6: KYC Request Management (Quản Lý Yêu Cầu KYC)

### Vị Trí: `/backend/src/modules/kyc`

### Chức Năng
- Quản lý trạng thái yêu cầu (state machine)
- Xử lý timeout & hết hạn
- Quản lý số lần thử

### States (BR-04)
```
CREATED (30m)
    ↓ (FR-06: nonce ok, 2 hành động)
FACE_PASSED (30m)
    ↓ (FR-10: ảnh đủ chất lượng)
ID_CAPTURED (30m)
    ↓ (FR-14: đối chiếu)
    ├→ MATCHED (30m) → SUBMITTED → VERIFIED ✓
    ├→ NEEDS_REVIEW (48m, lệch nhẹ)
    │   ├→ MATCHED → SUBMITTED → VERIFIED ✓
    │   └→ REJECTED ✗
    └→ REJECTED ✗
TX_FAILED (24m)
    ├→ SUBMITTED (tự gửi lại ≤ 3 lần)
    └→ EXPIRED ✗
EXPIRED ✗ (quá deadline)
```

### Key Files
```
backend/src/modules/kyc/
├── kyc.controller.ts
├── kyc.service.ts
├── kyc.module.ts
├── states/
│   └── kyc-state.machine.ts
└── dto/
    ├── kyc-request.dto.ts
    └── kyc-response.dto.ts
```

### API Endpoints
```
POST   /api/kyc/requests                    # Tạo yêu cầu
GET    /api/kyc/requests/{id}               # Xem trạng thái
POST   /api/kyc/requests/{id}/match         # Đối chiếu
POST   /api/kyc/requests/{id}/confirm       # Xác nhận
```

### Database Tables
- `kyc_requests` - Yêu cầu chính
- `kyc_challenges` - Nonce & hành động
- `kyc_attempt_logs` - Log thử

---

## 👨‍💼 Module 7: Admin Management (Quản Trị)

### Vị Trí: `/backend/src/modules/admin`

### Chức Năng
- **FR-25**: Xem người dùng & yêu cầu KYC
- **FR-26**: Xử lý hàng đợi "cần xem lại"
- **FR-27**: Khoá/mở khoá tài khoản
- **FR-28**: Ghi nhật ký

### Key Files
```
backend/src/modules/admin/
├── admin.controller.ts
├── admin.service.ts
├── admin.module.ts
└── dto/
    ├── user-filter.dto.ts
    └── kyc-review.dto.ts
```

### API Endpoints
```
GET    /api/admin/users                     # Danh sách người dùng
GET    /api/admin/kyc-requests              # Danh sách yêu cầu
GET    /api/admin/kyc-requests/{id}/logs    # Log chi tiết
GET    /api/admin/review-queue              # Hàng đợi cần xem lại
GET    /api/admin/kyc-requests/{id}/images/{type}  # Xem ảnh
POST   /api/admin/kyc-requests/{id}/review  # Duyệt/từ chối
POST   /api/admin/users/{id}/lock           # Khoá tài khoản
POST   /api/admin/users/{id}/revoke-identity  # Thu hồi trên blockchain
```

### Database Tables
- `access_logs` - Truy cập dữ liệu nhạy cảm
- `kyc_attempt_logs` - Log thử

---

## 🗑️ Module 8: Data Deletion (Xoá Dữ Liệu)

### Vị Trí: `/backend/src/modules/deletion`

### Chức Năng
- **FR-23**: Yêu cầu xoá dữ liệu
- **FR-24**: Xoá tự động ảnh hết hạn
- **BR-14**: Lưu giữ theo quy định
- **BR-15**: Xử lý trong 24 giờ

### Process
1. Gọi revokeIdentity trên Blockchain
2. Xoá ảnh từ MinIO
3. Xoá hồ sơ (salt, HMAC, profile)
4. Ẩn danh tài khoản
5. Giữ logs để kiểm toán

### Key Files
```
backend/src/modules/deletion/
├── deletion.controller.ts
├── deletion.service.ts
└── deletion.module.ts
```

### API Endpoints
```
POST   /api/me/deletion-requests             # Yêu cầu xoá
GET    /api/me/deletion-requests/{id}        # Xem trạng thái
```

### Database Tables
- `deletion_requests` - Yêu cầu xoá
- `access_logs` - Giữ để kiểm toán

---

## 📊 Database Schema Overview

### Core Tables

#### `users`
```
id (UUID PK)
email (VARCHAR UNIQUE)
password_hash (VARCHAR)
role (ENUM: user, admin)
status (ENUM: active, locked, pending_deletion, deleted)
kyc_locked_until (TIMESTAMP NULL)
failed_login_count (SMALLINT)
created_at (TIMESTAMP)
```

#### `profiles`
```
id (UUID PK)
user_id (UUID FK → users)
full_name_enc (BYTEA)
dob_enc (BYTEA)
gender_enc (BYTEA)
id_number_enc (BYTEA)
id_number_hmac (VARCHAR UNIQUE) -- Kiểm tra trùng
address_enc (BYTEA)
salt_enc (BYTEA)  -- Cho hashing
verified (BOOLEAN)
verified_at (TIMESTAMP NULL)
portrait_image_id (UUID FK → kyc_images NULL)
```

#### `kyc_requests`
```
id (UUID PK)
user_id (UUID FK → users)
type (ENUM: INITIAL, RE_VERIFY)
status (ENUM: CREATED, FACE_PASSED, ID_CAPTURED, MATCHED, NEEDS_REVIEW, SUBMITTED, TX_FAILED, VERIFIED, REJECTED, EXPIRED)
reject_code (VARCHAR NULL)
face_attempts (SMALLINT)
ocr_attempts (SMALLINT)
face_model_version (VARCHAR)
anti_spoof_model_version (VARCHAR)
created_at (TIMESTAMP)
expires_at (TIMESTAMP)
```

#### `blockchain_records`
```
id (UUID PK)
user_id (UUID FK → users)
kyc_request_id (UUID FK → kyc_requests UNIQUE)
operation (ENUM: REGISTER, REPLACE, REVOKE)
user_ref (VARCHAR)  -- HMAC
data_hash (VARCHAR)  -- SHA256
tx_hash (VARCHAR NULL)
tx_status (ENUM: PENDING, CONFIRMED, FAILED)
retry_count (SMALLINT)
confirmations (INTEGER)
block_number (BIGINT NULL)
record_version (INTEGER)
created_at (TIMESTAMP)
submitted_at (TIMESTAMP NULL)
confirmed_at (TIMESTAMP NULL)
```

---

## 🔄 Data Flow Diagram

```
User Registration
    ↓
Auth Module (Tạo tài khoản)
    ↓
KYC Module (Tạo yêu cầu KYC)
    ↓
Face Module (Quét khuôn mặt)
    ├→ MediaPipe (Browser) → Server kiểm tra
    ├→ Anti-Spoof
    └→ Liveness Detection
    ↓
OCR Module (Chụp & OCR thẻ)
    ├→ PaddleOCR (Phát hiện vùng chữ)
    └→ VietOCR (Nhận dạng chữ)
    ↓
Matching Module (So khớp & Đối chiếu)
    ├→ ArcFace (Embedding)
    ├→ Face comparison (Cosine)
    └→ Data comparison (OCR vs Khai báo)
    ↓
Decision
    ├→ MATCHED → Blockchain Module
    ├→ NEEDS_REVIEW → Admin xử lý
    └→ REJECTED → Báo lỗi & log
    ↓
Blockchain Module (Ghi lên Sepolia)
    ├→ registerIdentity()
    ├→ Chờ 3 xác nhận
    └→ VERIFIED (Hoàn tất)
    ↓
Personal Profile (Xem hồ sơ)
    └→ Kiểm chứng toàn vẹn
```

---

## 📈 Quy Trình Nâng Cấp Module

### 1. Thêm Chức Năng Mới
```
1. Thêm FR-xx vào SRS
2. Tạo controller endpoint
3. Tạo service logic
4. Thêm DTO & validation
5. Cập nhật database nếu cần
6. Viết unit tests
7. Cập nhật documentation
```

### 2. Sửa Bug trong Module
```
1. Tạo issue & reference FR-xx
2. Fix service logic
3. Thêm test case
4. Verify fix không break chức năng khác
5. Commit & PR
```

### 3. Tối Ưu Hóa Module
```
1. Đo lường hiệu năng hiện tại
2. Xác định bottleneck
3. Tối ưu hóa (cache, query, algorithm)
4. Verify NFR-01 (hiệu năng)
5. Document thay đổi
```

---

**Last Updated**: 2026-11-13  
**Version**: 1.0
