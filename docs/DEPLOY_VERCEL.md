# Triển khai VNChain lên web (Vercel + Railway + Neon + Sepolia, AI qua Cloudflare Tunnel)

```
Người dùng ──HTTPS──► Vercel: frontend Next.js         https://<tên>.vercel.app
                          │ NEXT_PUBLIC_API_URL
                          ▼
                     Railway: backend NestJS (Docker)  https://<tên>.up.railway.app
                       │ volume /data (ảnh CCCD, ảnh thẻ mã hoá)
                       ├──► Neon: PostgreSQL (DATABASE_URL, TLS)
                       ├──► Máy cá nhân qua Cloudflare Tunnel: AI service (X-Internal-Key)
                       └──► Sepolia (Alchemy RPC): contract IdentityRegistry
```

| Dịch vụ | Dùng cho | Chi phí |
|---|---|---|
| GitHub | Chứa code, các dịch vụ khác tự lấy code từ đây | Miễn phí |
| Vercel (Hobby) | Frontend | Miễn phí |
| Railway (Hobby) | Backend | ≈ 5 USD/tháng |
| Neon | PostgreSQL | Miễn phí |
| Máy cá nhân + Cloudflare Tunnel | AI service | Miễn phí; máy phải bật khi có người quét CCCD/khuôn mặt |
| Alchemy + faucet | Sepolia RPC + ETH thử | Miễn phí |

Làm theo **đúng thứ tự** dưới đây: mỗi bước cần địa chỉ của bước trước.

---

## Bước 0. Chuẩn bị trên máy

```bash
cd backend
npm run secrets                              # in ra 4 khoá ngẫu nhiên — lưu vào trình quản lý mật khẩu
npm run admin:hash -- "<mật khẩu admin mạnh>"   # in ra ADMIN_PASSWORD_HASH
```

Giữ bí mật các giá trị này. **Không bao giờ đổi `AES_SECRET_KEY` và `ANCHOR_HASH_KEY`** sau khi đã có người dùng thật
(dữ liệu cũ sẽ không giải mã/kiểm chứng được).

## Bước 1. Blockchain Sepolia

1. Cài MetaMask, tạo **2 tài khoản**: *Admin* (deploy, nâng cấp contract) và *Backend* (backend ký giao dịch).
2. Tạo tài khoản [Alchemy](https://www.alchemy.com) → *Create app* → mạng **Ethereum Sepolia** → copy **HTTPS URL**.
3. Xin ETH Sepolia miễn phí (faucet của Alchemy / Google Cloud Web3) cho **cả 2 ví** (ví Admin trả phí deploy, ví Backend trả phí mỗi lần định danh ≈ 172.000 gas).
4. Deploy contract:
   ```bash
   cd contracts
   cp .env.example .env
   # SEPOLIA_RPC_URL=<HTTPS URL Alchemy>   PRIVATE_KEY=<khoá riêng ví Admin>
   # ADMIN_ADDRESS=<địa chỉ ví Admin>      BACKEND_WALLET=<địa chỉ ví Backend>
   npx hardhat test
   npx hardhat run scripts/deploy.js --network sepolia
   ```
   Ghi lại **địa chỉ proxy IdentityRegistry** in ra (cũng lưu trong `deployments/`). Giữ lại thư mục `contracts/.openzeppelin/` để nâng cấp sau này.

## Bước 2. Đưa code lên GitHub

- Nên chuyển repo sang **Private** (GitHub → Settings → Danger Zone → Change visibility). Vercel và Railway vẫn đọc được repo private.
- `.gitignore` đã loại `.env`, ảnh CCCD/ảnh thẻ, model `.onnx`, file `.csv`. Trước khi push, kiểm tra: `git status` không được có `.env` hay `uploads/`.
- Commit và push nhánh `main`.

## Bước 3. Database Neon

1. [neon.tech](https://neon.tech) → *New project*, region **AWS Asia Pacific (Singapore)**, Postgres 15+.
2. Mở **SQL Editor**, dán toàn bộ `docs/migrations/0000_full_schema.sql` → *Run* (tạo đủ 7 bảng).
   *Không* chạy các file migration có ngày (chúng chỉ dùng để nâng cấp database cũ).
3. *Connection details* → copy chuỗi dạng `postgresql://…@ep-….neon.tech/neondb?sslmode=require` → đây là `DATABASE_URL`.

## Bước 4. AI service: chạy trên máy cá nhân + Cloudflare Tunnel

Hugging Face chỉ cho chạy Space Docker ở gói trả phí, nên AI service chạy ngay trên máy của bạn và được mở ra
internet qua Cloudflare Tunnel (miễn phí, HTTPS, không mở cổng router). Frontend, backend, database và
blockchain vẫn chạy 24/7; chỉ việc **quét CCCD / khuôn mặt / ảnh thẻ** cần máy này đang bật.

1. Tải `cloudflared-windows-amd64.exe` (bản chính thức trên GitHub của Cloudflare), đổi tên thành
   `cloudflared.exe`, đặt ở `C:\Blockchain\tools\`.
2. Trong `ai-services/.env` điền `AI_SERVICE_API_KEY=` đúng giá trị đã đặt trên Railway (Bước 0).
3. Mỗi lần cần dùng (ví dụ trước buổi demo):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start-ai-public.ps1
   ```
   Script bật AI service ở chế độ bắt buộc có khoá, mở tunnel, tự kiểm tra từ phía internet và in ra địa chỉ
   dạng `https://<ngẫu nhiên>.trycloudflare.com` (đã copy sẵn vào clipboard). Giữ cửa sổ mở; `Ctrl+C` để tắt.
4. **Địa chỉ đổi sau mỗi lần chạy**: dán vào Railway → backend → *Variables* → `AI_SERVICE_URL` (Railway tự deploy lại ~1 phút).

> Thay thế chạy 24/7 (cần thẻ thanh toán): Google Cloud Run, Railway, hoặc Hugging Face PRO — đều dùng `ai-services/Dockerfile`.

## Bước 5. Backend trên Railway

1. [railway.app](https://railway.app) → *New Project → Deploy from GitHub repo* → chọn repo.
2. *Settings*: **Root Directory** `/backend` (Railway tự dùng `backend/Dockerfile`); **Healthcheck Path** `/api/health`.
3. *Volumes → New Volume*, mount path **`/data`** (ảnh CCCD và ảnh thẻ mã hoá được lưu ở `/data/uploads`, không mất khi deploy lại).
4. *Variables* — dán các biến sau:

| Biến | Giá trị |
|---|---|
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `DATABASE_URL` | chuỗi Neon (Bước 3) |
| `JWT_SECRET`, `AES_SECRET_KEY`, `ANCHOR_HASH_KEY`, `AI_SERVICE_API_KEY` | từ Bước 0 |
| `ADMIN_USERNAME` | `admin` (hoặc tên khác) |
| `ADMIN_PASSWORD_HASH` | từ Bước 0 |
| `AI_SERVICE_URL` | địa chỉ `https://….trycloudflare.com` do `scripts/start-ai-public.ps1` in ra |
| `BLOCKCHAIN_RPC_URL` | HTTPS URL Alchemy |
| `CHAIN_ID` | `11155111` |
| `IDENTITY_CONTRACT_ADDRESS` | địa chỉ proxy (Bước 1) |
| `OPERATOR_PRIVATE_KEY` | khoá riêng **ví Backend** |
| `FRONTEND_URL` | tạm để `https://example.com`, sửa ở Bước 7 |
| `BREVO_API_KEY`, `MAIL_FROM` | Gửi email (quên mật khẩu, xác nhận đổi email/SĐT) qua API của Brevo. **Railway gói Free/Hobby chặn SMTP**, nên không dùng được Gmail SMTP ở đây. `MAIL_FROM` = `VNChain <địa-chỉ-đã-xác-minh-trên-Brevo>` |
| `PROXY_SHARED_SECRET` | Chuỗi ngẫu nhiên ≥ 32 ký tự, **giống hệt** biến cùng tên trên Vercel: để backend biết IP thật của người dùng khi request đi qua proxy Vercel |

5. *Settings → Networking → Generate Domain* → được `https://<tên>.up.railway.app`. Mở `…/api/health` → `{"status":"ok","database":true,"blockchain":true}`.

Backend tự từ chối khởi động nếu thiếu/để mặc định khoá bí mật (xem *Deploy Logs* để biết thiếu biến nào).

## Bước 6. Frontend trên Vercel

1. [vercel.com](https://vercel.com) → *Add New → Project* → import repo.
2. **Root Directory**: `frontend` (Framework Next.js tự nhận).
3. *Environment Variables*: `NEXT_PUBLIC_API_URL` = `https://<tên>.up.railway.app` (không có `/api` ở cuối).
4. *Deploy* → được `https://<tên>.vercel.app`.

## Bước 7. Nối frontend với backend

Railway → *Variables* → `FRONTEND_URL` = `https://<tên>.vercel.app` → backend tự deploy lại.
(Biến này dùng cho CORS và cho link đặt lại mật khẩu trong email. Có thêm tên miền khác thì thêm `CORS_ORIGINS` = các domain cách nhau dấu phẩy.)

## Bước 8. Kiểm tra

1. Mở trang Vercel trên điện thoại: đăng ký → quét CCCD → quét khuôn mặt (camera phải bật được, nhờ HTTPS) → hoàn tất → thêm ảnh thẻ.
2. Trang hoàn tất có mã giao dịch; tra trên `https://sepolia.etherscan.io/tx/<mã>`.
3. `https://<tên>.vercel.app/admin/login` bằng mật khẩu admin mới; `admin@123` phải bị từ chối.
4. Admin → *Tài khoản quản lý* → tạo quản lý cho 63 tỉnh (tạo hàng loạt) → lưu file mật khẩu ở nơi an toàn.
5. Admin → *Toàn vẹn dữ liệu* → *Kiểm chứng nhật ký* → nguyên vẹn.

## Cập nhật code sau này

`git push` lên `main` → Vercel và Railway tự build lại. AI service: chỉ cần chạy lại script trên máy.
Nếu đổi entity (thêm cột/bảng): chạy file migration mới trong Neon SQL Editor **trước** khi push backend.

## Lưu ý

- Model nhận diện khuôn mặt InsightFace chỉ được dùng **phi thương mại / nghiên cứu** (`docs/MODELS.md`).
- Đây là dữ liệu cá nhân nhạy cảm (Nghị định 13/2023): ghi rõ hệ thống thử nghiệm, có trang `/privacy`, không quảng bá rộng.
  Ảnh CCCD và khuôn mặt được xử lý trên máy của bạn, đi qua Cloudflare dưới dạng HTTPS.
- Trước buổi demo: bật máy, chạy `scripts/start-ai-public.ps1`, cập nhật `AI_SERVICE_URL` trên Railway.
