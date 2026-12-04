# VNChain – Định danh điện tử eKYC trên Blockchain

Hệ thống định danh điện tử (eKYC) cho công dân Việt Nam: người dùng quét **CCCD gắn chip**, xác thực
**khuôn mặt người thật**, và nhận một **định danh số (DID)** được neo trên Blockchain Ethereum. Trên chuỗi chỉ lưu
**mã băm**; dữ liệu cá nhân được mã hoá AES‑256 trong cơ sở dữ liệu. Mọi chỉnh sửa trái phép vào hồ sơ hay nhật ký
quản trị đều bị phát hiện bằng cách đối chiếu với Blockchain.

> Đồ án tốt nghiệp. Dữ liệu thử nghiệm dùng **thẻ mẫu tổng hợp** (số bắt đầu bằng `999`, có dải chữ "MẪU THỬ NGHIỆM"),
> không phải CCCD thật.

## Chức năng

**Người dùng**
- Đăng ký bằng email hoặc số điện thoại; quên mật khẩu qua email.
- **Quét CCCD**: OCR đọc 8 trường in trên thẻ (họ tên, ngày sinh, giới tính, quốc tịch, quê quán, nơi thường trú,
  số CCCD, ngày hết hạn), tự khôi phục dấu tiếng Việt trong họ tên. Các trường cố định trên thẻ bị khoá, không sửa tay được.
- **Xác thực khuôn mặt**: giữ yên nhìn thẳng (khung hình nét nhất làm ảnh thẻ tạm), rồi làm 2 động tác ngẫu nhiên
  (cười, quay trái, quay phải) để chứng minh là người thật; chống giả mạo bằng ảnh/màn hình (MiniFASNet) và so khớp
  khuôn mặt với ảnh trên CCCD (ArcFace).
- **Thẻ định danh số VNChain** hiển thị trên trang tài khoản, tải về dạng PNG; ảnh thẻ đổi được mỗi năm một lần và phải khớp với
  CCCD và khuôn mặt đã xác thực.
- Đổi email / số điện thoại phải **xác nhận qua link gửi email**; quản trị viên được thông báo khi có thay đổi.

**Quản trị** (trang `/admin`, tách riêng khỏi trang người dùng)
- Hai vai trò: **quản trị viên** (toàn hệ thống) và **quản lý tỉnh** (chỉ thấy người dùng thuộc 63 tỉnh/thành được phân công).
- Duyệt hồ sơ cần xem lại (khuôn mặt khớp ở mức trung gian, hoặc người dùng sửa kết quả OCR).
- Vô hiệu hoá / mở khoá / **xoá tài khoản** (thu hồi DID trên chuỗi, gửi email lý do cho người dùng, tuỳ chọn chặn đăng ký lại).
- **Toàn vẹn dữ liệu**: quét định kỳ, phát hiện hồ sơ bị sửa ngoài hệ thống và khôi phục phiên bản khớp với Blockchain.
- **Nhật ký hoạt động** dạng chuỗi mã băm, neo định kỳ lên Blockchain: sửa hay xoá một mục đều bị phát hiện.

## Kiến trúc

```
                 Trình duyệt
                     │  HTTPS
            ┌────────▼────────┐
            │  Frontend        │  Next.js 16 (Vercel)
            │  /api/* → proxy  │  cookie phiên là cookie bên thứ nhất
            └────────┬────────┘
                     │
            ┌────────▼────────┐        ┌──────────────────────┐
            │  Backend         │──────► │ AI service (FastAPI)  │  OCR CCCD, khuôn mặt,
            │  NestJS 10       │  khoá  │ chạy trên máy riêng   │  người thật, ảnh thẻ
            │  (Railway)       │  API   │ qua Cloudflare Tunnel │
            └──┬─────┬─────┬───┘        └──────────────────────┘
               │     │     │
   PostgreSQL ◄┘     │     └► Email (Brevo API / SMTP)
   (Neon)            │
                     ▼
        Ethereum Sepolia (Alchemy RPC)
        IdentityRegistry · CredentialRegistry · DataAccessControl  (UUPS, Solidity 0.8.24)
```

| Thành phần | Công nghệ | Triển khai |
|---|---|---|
| Frontend | Next.js 16, React 18, Tailwind CSS, Zustand, MediaPipe (phát hiện khuôn mặt trên trình duyệt) | Vercel |
| Backend | NestJS 10, TypeORM, PostgreSQL, ethers 6, JWT + refresh token | Railway (Docker) |
| Cơ sở dữ liệu | PostgreSQL 15 | Neon |
| AI service | FastAPI, EasyOCR, YuNet, InsightFace ArcFace (w600k_r50), MiniFASNet | Máy cá nhân + Cloudflare Tunnel |
| Blockchain | Solidity 0.8.24, Hardhat, OpenZeppelin (UUPS) | Ethereum Sepolia qua Alchemy |
| Email | Brevo HTTP API (hoặc SMTP khi chạy ở máy) | Brevo |

Tài liệu chi tiết:
- Thiết kế cơ sở dữ liệu và hợp đồng thông minh: [docs/architecture/database-design.md](docs/architecture/database-design.md)
- Luồng nhận diện khuôn mặt và OCR CCCD: [docs/FACE_RECOGNITION.md](docs/FACE_RECOGNITION.md)
- Model AI và giấy phép: [docs/MODELS.md](docs/MODELS.md)
- Cách chọn ngưỡng so khớp khuôn mặt (đo FAR/FRR): [docs/evaluation/THRESHOLDS.md](docs/evaluation/THRESHOLDS.md)

## Bảo mật và quyền riêng tư

- **Dữ liệu cá nhân** (8 trường CCCD) mã hoá **AES‑256** trong database; ảnh CCCD và ảnh khuôn mặt không bao giờ được phục vụ công khai.
  Ảnh selfie gốc chỉ nằm trong bộ nhớ, không ghi xuống đĩa.
- **Trên Blockchain chỉ có mã băm HMAC‑SHA256** (có khoá bí mật) của hồ sơ và của số CCCD, nên không ai dò ngược được dữ liệu từ chuỗi.
- **Phiên đăng nhập**: access token sống 15 phút; refresh token nằm trong cookie **HttpOnly, SameSite=Strict**, dùng một lần,
  phát hiện bị đánh cắp khi dùng lại; thu hồi được ngay khi đăng xuất, đổi mật khẩu, khoá hoặc xoá tài khoản.
- **Toàn vẹn**: hồ sơ (phiên bản v3, phủ toàn bộ 8 trường) và nhật ký quản trị đều đối chiếu được với Blockchain; lịch sử
  phiên bản được mã hoá để khôi phục bản đúng.
- Giới hạn tốc độ đăng nhập/đăng ký/xoá theo IP, khoá tài khoản sau nhiều lần nhập sai, IP thật của người dùng được proxy
  chuyển kèm chữ ký bí mật.
- AI service từ chối mọi request không có khoá API của backend.

## Chạy ở máy

**Cần có:** Node.js 20+, Python 3.11+, Docker (để chạy PostgreSQL), Git.

### 1. Lấy mã nguồn và cài đặt

```bash
git clone https://github.com/Shima1704/Identity-Blockchain.git
cd Identity-Blockchain

cd backend   && npm install && cd ..
cd frontend  && npm install && cd ..
cd contracts && npm install && cd ..
cd ai-services && python -m venv venv && venv/Scripts/pip install -r requirements.txt && cd ..   # Windows
# Linux/macOS: venv/bin/pip install -r requirements.txt
```

### 2. Cơ sở dữ liệu

```bash
docker compose up -d     # PostgreSQL 15 tại localhost:5432 (docker-compose.yml)
```

Ở môi trường phát triển, backend tự tạo bảng (`DB_SYNCHRONIZE=true`). Với database mới trên production, chạy
[docs/migrations/0000_full_schema.sql](docs/migrations/0000_full_schema.sql) một lần.

### 3. Cấu hình

```bash
cp backend/.env.example backend/.env
cp ai-services/.env.example ai-services/.env
cp contracts/.env.example contracts/.env

cd backend
npm run secrets                              # in ra JWT_SECRET, AES_SECRET_KEY, ANCHOR_HASH_KEY, AI_SERVICE_API_KEY…
npm run admin:hash -- "mật-khẩu-admin-mạnh"  # in ra ADMIN_PASSWORD_HASH
```

Dán các giá trị vào `backend/.env`; dán cùng `AI_SERVICE_API_KEY` vào `ai-services/.env`. Không có `ADMIN_PASSWORD_HASH`
thì trang quản trị không đăng nhập được. Không cấu hình email thì nội dung email (link xác nhận, link đặt lại mật khẩu)
được in ra log của backend.

> **Không bao giờ đổi `AES_SECRET_KEY` hoặc `ANCHOR_HASH_KEY`** sau khi đã có dữ liệu: dữ liệu cũ sẽ không giải mã / không đối chiếu được.

### 4. Blockchain cục bộ (tuỳ chọn)

```bash
cd contracts
npx hardhat node                                         # cửa sổ riêng, cổng 8545
npx hardhat run scripts/deploy.js --network localhost    # ghi địa chỉ vào deployments/
```

Điền `BLOCKCHAIN_RPC_URL`, `CHAIN_ID`, `IDENTITY_CONTRACT_ADDRESS`, `OPERATOR_PRIVATE_KEY` trong `backend/.env`.
Không cấu hình Blockchain thì hệ thống vẫn chạy, hồ sơ được ghi lên chuỗi sau khi có kết nối.

### 5. Khởi động

```bash
cd ai-services && venv/Scripts/python main.py    # http://localhost:8000
cd backend     && npm run start:dev              # http://localhost:3000/api  (Swagger: /api/docs)
cd frontend    && npm run dev                    # http://localhost:5173      (quản trị: /admin)
```

Frontend gọi backend qua đường dẫn `/api` của chính nó (proxy của Next.js), nên không cần cấu hình gì thêm khi chạy ở máy.

## Kiểm thử

```bash
cd backend     && npm test                       # Jest
cd ai-services && venv/Scripts/python -m pytest  # pytest
cd contracts   && npx hardhat test test/IdentityRegistry.test.js test/CredentialRegistry.test.js test/DataAccessControl.test.js
```

Tạo thẻ CCCD mẫu để thử luồng quét (chỉ dùng ảnh chân dung của người đã đồng ý):
`ai-services/scripts/generate_test_cards.py`.

## Triển khai

Hướng dẫn từng bước (Vercel + Railway + Neon + Sepolia + AI qua Cloudflare Tunnel + Brevo):
[docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md).

Khi AI service chạy trên máy cá nhân, mỗi lần khởi động máy chạy:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-ai-public.ps1
```

rồi dán địa chỉ `https://….trycloudflare.com` script in ra vào biến `AI_SERVICE_URL` của backend trên Railway.

Khi thêm bảng mới vào production (`DB_SYNCHRONIZE=false`), chạy file migration tương ứng trong
[docs/migrations/](docs/migrations/) **trước** khi deploy backend.

## Cấu trúc thư mục

```
ai-services/   FastAPI: cccd_ocr/, face_recognition/, liveness_detection/, scripts/, tests/
backend/       NestJS: src/modules/{auth,kyc,admin,integrity,users}, src/blockchain/, src/common/, src/database/entities/
frontend/      Next.js: src/app/ (trang), src/components/, src/services/ (gọi API), src/proxy.ts
contracts/     Solidity: src/{identity,credentials,access}/, scripts/ (deploy, upgrade), test/
deployments/   Địa chỉ hợp đồng đã triển khai theo chainId
docs/          Triển khai, migration SQL, model AI, đánh giá ngưỡng khuôn mặt
scripts/       start-ai-public.ps1 (AI service + Cloudflare Tunnel)
```

## Lưu ý về giấy phép model

Mô hình nhận diện khuôn mặt InsightFace (buffalo_l / w600k_r50) **chỉ được dùng cho nghiên cứu phi thương mại**.
Muốn dùng thương mại cần thay model hoặc mua giấy phép. Xem [docs/MODELS.md](docs/MODELS.md).
