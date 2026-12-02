# 🚀 VNChain Identity - Hướng Dẫn Khởi Chạy Hệ Thống từ A đến Z

## 📋 Mục Lục
1. [Yêu Cầu Hệ Thống](#yêu-cầu-hệ-thống)
2. [Chuẩn Bị Môi Trường](#chuẩn-bị-môi-trường)
3. [Cài Đặt Dependencies](#cài-đặt-dependencies)
4. [Cấu Hình Database](#cấu-hình-database)
5. [Khởi Động Các Services](#khởi-động-các-services)
6. [Kiểm Tra Hệ Thống](#kiểm-tra-hệ-thống)
7. [Troubleshooting](#troubleshooting)

---

## ✅ Yêu Cầu Hệ Thống

### Phần Cứng
- **CPU**: Tối thiểu 4 vCPU (khuyến nghị)
- **RAM**: 8GB (khuyến nghị)
- **Storage**: 80GB SSD
- **GPU**: Không bắt buộc (AI services chạy bằng CPU)

### Phần Mềm
- **Node.js**: >= 18.0 (kiểm tra: `node -v`)
- **Python**: >= 3.9 (kiểm tra: `python --version`)
- **Docker Desktop**: >= 4.0 (kiểm tra: `docker --version`)
- **Git**: >= 2.30 (kiểm tra: `git --version`)

---

## 🔧 Chuẩn Bị Môi Trường

### 1. Clone Repository
```bash
cd c:\Blockchain
git clone <repo-url>
cd blockchain-identity
```

### 2. Kiểm Tra Cấu Trúc Thư Mục
```
blockchain-identity/
├── frontend/          # Next.js application
├── backend/           # NestJS API server
├── contracts/         # Solidity smart contracts
├── ai-services/       # FastAPI Python services
├── docs/              # Documentation
└── docker-compose.yml # Docker compose config
```

### 3. Tạo File Environment
Mỗi thành phần cần file `.env`:

#### Backend (.env)
```bash
cd backend
cp .env.example .env
```
**Nội dung backend/.env:**
```
# Database
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=identity_user
DB_PASSWORD=identity_pass
DB_NAME=identity_db

# JWT
JWT_SECRET=your-super-secret-key-change-this
JWT_EXPIRATION=15m
REFRESH_TOKEN_EXPIRATION=7d

# Blockchain
RPC_URL=http://127.0.0.1:8545
CONTRACT_ADDRESS=<deploy-sau>
WALLET_PRIVATE_KEY=<deploy-sau>

# AI Services
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_INTERNAL_KEY=your-internal-key

# Redis (optional)
REDIS_HOST=localhost
REDIS_PORT=6379
```

#### Frontend (.env.local)
```bash
cd ../frontend
cp .env.local.example .env.local
```
**Nội dung frontend/.env.local:**
```
NEXT_PUBLIC_API_URL=http://localhost:3000/api
NEXT_PUBLIC_BLOCKCHAIN_RPC=http://127.0.0.1:8545
NEXT_PUBLIC_CONTRACT_ADDRESS=<deploy-sau>
```

#### AI Services (.env)
```bash
cd ../ai-services
cp .env.example .env
```
**Nội dung ai-services/.env:**
```
# Server
SERVER_HOST=0.0.0.0
SERVER_PORT=8000

# Internal API Key
X_INTERNAL_KEY=your-internal-key

# Upload
UPLOAD_DIR=/tmp/vnchain_uploads
```

---

## 📦 Cài Đặt Dependencies

### 1. Frontend Dependencies
```bash
cd frontend
npm install
```

### 2. Backend Dependencies
```bash
cd ../backend
npm install
```

### 3. Smart Contracts Dependencies
```bash
cd ../contracts
npm install
```

### 4. AI Services Dependencies
```bash
cd ../ai-services

# Tạo virtual environment
python -m venv venv

# Kích hoạt virtual environment
# Windows:
venv\Scripts\activate
# Linux/Mac:
source venv/bin/activate

# Cài đặt packages
pip install -r requirements.txt
```

---

## 🗄️ Cấu Hình Database

### 1. Khởi Động PostgreSQL
```bash
# Với Docker
docker run -d \
  --name identity_postgres \
  -e POSTGRES_DB=identity_db \
  -e POSTGRES_USER=identity_user \
  -e POSTGRES_PASSWORD=identity_pass \
  -p 5432:5432 \
  postgres:15-alpine

# Chờ 10 giây để DB khởi động
```

### 2. Khởi Động Redis (Optional)
```bash
docker run -d \
  --name identity_redis \
  -p 6379:6379 \
  redis:7-alpine
```

### 3. Chạy Database Migrations
```bash
cd backend

# TypeORM sẽ tự tạo tables khi khởi động
# Nếu cần reset database:
npm run typeorm -- migration:revert
npm run typeorm -- migration:run
```

### 4. Kiểm Tra Kết Nối
```bash
# Kết nối tới PostgreSQL
psql -h localhost -U identity_user -d identity_db

# Trong psql:
\dt                    # Liệt kê các tables
\q                     # Thoát
```

---

## 🚀 Khởi Động Các Services

### Phương Án 1: Khởi Động Từng Services (Recommended cho Development)

**Terminal 1 - Frontend:**
```bash
cd frontend
npm run dev
# Truy cập: http://localhost:5173
```

**Terminal 2 - Backend:**
```bash
cd backend
npm run start:dev
# API: http://localhost:3000/api
# Swagger: http://localhost:3000/api/docs
```

**Terminal 3 - AI Services:**
```bash
cd ai-services
# Kích hoạt venv nếu chưa
# Windows: venv\Scripts\activate
# Linux/Mac: source venv/bin/activate

python main.py
# API: http://localhost:8000
# Docs: http://localhost:8000/docs
```

**Terminal 4 - Blockchain (Hardhat):**
```bash
cd contracts
npx hardhat node
# RPC: http://127.0.0.1:8545
```

### Phương Án 2: Sử Dụng Docker Compose

```bash
# Từ thư mục root
docker-compose up -d

# Kiểm tra status
docker-compose ps

# Xem logs
docker-compose logs -f backend
docker-compose logs -f ai-service
docker-compose logs -f frontend

# Dừng services
docker-compose down
```

---

## ✨ Kiểm Tra Hệ Thống

### 1. Kiểm Tra Health Status

#### Frontend
```bash
curl http://localhost:5173
# Nếu thấy HTML là OK
```

#### Backend
```bash
curl http://localhost:3000/api/auth/me
# Response: 401 (không có token là bình thường)
```

#### AI Services
```bash
curl http://localhost:8000/health
# Response: {"status":"ok","services":{"ocr":"easyocr","face":"deepface"}}
```

#### Blockchain
```bash
curl -X POST http://127.0.0.1:8545 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'
# Response: {"jsonrpc":"2.0","result":"0x0","id":1}
```

### 2. Test Chức Năng Đăng Ký

```bash
# Đăng ký tài khoản
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "TestPassword123"
  }'

# Response:
# {"statusCode":201,"message":"User created","userId":"..."}
```

### 3. Test Đăng Nhập

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "phoneOrEmail": "test@example.com",
    "password": "TestPassword123"
  }'

# Response:
# {"access_token":"eyJhbGc...","refresh_token":"eyJhbGc..."}
```

### 4. Kiểm Tra Database

```bash
psql -h localhost -U identity_user -d identity_db

# Trong psql:
SELECT COUNT(*) FROM users;
SELECT COUNT(*) FROM kyc_requests;
\dt
```

---

## 🐛 Troubleshooting

### Problem 1: Port Đã Bị Chiếm Dụng

```bash
# Tìm process sử dụng port
# Windows (PowerShell):
netstat -ano | findstr :3000
taskkill /PID <PID> /F

# Linux/Mac:
lsof -i :3000
kill -9 <PID>
```

### Problem 2: Database Connection Error

```bash
# Kiểm tra Docker container
docker ps | grep postgres

# Restart PostgreSQL
docker restart identity_postgres

# Kiểm tra logs
docker logs identity_postgres
```

### Problem 3: OpenCV/cv2 Module Not Found

```bash
# AI Services
cd ai-services
source venv/bin/activate  # hoặc venv\Scripts\activate
pip install opencv-python-headless
pip install deepface
```

### Problem 4: Module Compilation Errors

```bash
# Backend
cd backend
npm install --save-dev python-bindings
npm rebuild

# Frontend
cd frontend
npm install
npm run build
```

### Problem 5: CORS Errors

Kiểm tra file `backend/src/main.ts`:
```typescript
// Đảm bảo CORS được enable
app.enableCors({
  origin: ['http://localhost:5173', 'http://localhost:3000'],
  credentials: true,
});
```

### Problem 6: Blockchain Contract Not Found

```bash
# Deploy lại contract
cd contracts
npx hardhat run scripts/deploy.js --network localhost

# Cập nhật CONTRACT_ADDRESS và WALLET_PRIVATE_KEY trong .env
```

---

## 📊 URLs Truy Cập

| Service | URL | Purpose |
|---------|-----|---------|
| Frontend | http://localhost:5173 | Giao diện người dùng |
| Backend API | http://localhost:3000/api | REST API |
| Swagger Docs | http://localhost:3000/api/docs | API Documentation |
| AI Services | http://localhost:8000 | OCR & Face Recognition |
| AI Docs | http://localhost:8000/docs | AI API Documentation |
| Blockchain | http://127.0.0.1:8545 | Hardhat Node |
| Etherscan (Demo) | http://localhost:8000/etherscan | Block Explorer (optional) |

---

## 🔐 Default Credentials

```
Email: admin@example.com
Password: admin@123
```

> ⚠️ **Lưu ý**: Đổi mật khẩu này trước khi triển khai production!

---

## 📝 Environment Checklist

- [ ] Node.js >= 18.0 cài đặt
- [ ] Python >= 3.9 cài đặt
- [ ] Docker Desktop đang chạy
- [ ] PostgreSQL container khởi động
- [ ] Tất cả file `.env` được cấu hình
- [ ] Dependencies cài đặt cho tất cả services
- [ ] Hardhat node khởi động
- [ ] Tất cả 4 terminals/services chạy
- [ ] Có thể truy cập http://localhost:5173

---

## 🆘 Cần Giúp?

1. Kiểm tra logs của từng service
2. Đảm bảo ports không bị chiếm dụng
3. Restart Docker và các services
4. Kiểm tra file `.env` trong từng folder
5. Xem file `troubleshooting.md` chi tiết hơn

---

**Version**: 1.0  
**Last Updated**: 2026-11-13
