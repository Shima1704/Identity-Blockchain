# Chọn ngưỡng so khớp khuôn mặt bằng FAR/FRR

Ngưỡng được **đo trên dữ liệu**, không lấy giá trị mặc định trên mạng. Số liệu gốc: [results.json](results.json),
công cụ: `ai-services/scripts/evaluate_thresholds.py`. Model và giấy phép: [../MODELS.md](../MODELS.md).

## Kết quả

| Mức | Điều kiện (cosine) | Người lạ rơi vào mức này | Người thật rơi vào mức này |
|---|---|---|---|
| **MATCH** – khớp, tự động duyệt | ≥ **0.258** (`θ_high`) | **0,0098%** (KTC 95%: 0,0089–0,0109%) | **98,6%** |
| **REVIEW** – cần xem lại, người duyệt | 0.146 – 0.258 | 0,94% | 0,18% |
| **REJECT** – không khớp, tự động từ chối | < **0.146** (`θ_low`) | 99,05% | **1,20%** (KTC 95%: 0,78–1,84%) |

Số liệu trên là của **tập kiểm tra giữ riêng** (3.895.022 cặp người lạ, 1.671 cặp cùng người), tức là những người
không được dùng khi chọn ngưỡng. Kết quả trên tập dùng để chọn ngưỡng gần như trùng khớp (FAR 0,0096%), nghĩa là ngưỡng
không bị "học thuộc" dữ liệu.

![Phân bố độ tương đồng](histogram.png)

![FAR/FRR theo ngưỡng](far_frr.png)

## Cách đo

**Pipeline**: đúng như hệ thống đang chạy — YuNet 2023mar phát hiện mặt và 5 điểm mốc → căn chỉnh 112×112 →
InsightFace buffalo_l / w600k_r50, lấy trung bình với ảnh lật ngang; chân dung nhỏ được phóng to trước. Ảnh phía
selfie phải qua **cùng điều kiện chất lượng** như hệ thống thật (mặt ≥ 80 px, `|yaw|` ≤ 0.2), ảnh không đạt bị loại
(1.418 ảnh), vì hệ thống thật cũng từ chối những ảnh đó trước khi so khớp.

**Dữ liệu**
- LFW (13.233 ảnh, 5.749 người). Với 1.544 người có ≥ 2 ảnh dùng được: một ảnh được biến thành **chân dung CCCD mô
  phỏng** (thu nhỏ còn mặt 110–160 px, giảm tương phản và màu như ảnh in, phủ hoa văn bảo an mờ, làm nhoè, nén JPEG
  45–80), các ảnh còn lại đóng vai selfie. Việc mô phỏng chỉ diễn ra trong bộ nhớ, không tạo ra giấy tờ nào.
- 3.370 ảnh của những người chỉ có 1 ảnh: chỉ làm người lạ.
- 1 CCCD thật (của sinh viên thực hiện): so với toàn bộ ảnh người lạ.
- Mọi cặp được chấm bằng phép nhân ma trận (không lấy mẫu): 7,9 triệu cặp người lạ, 3.462 cặp cùng người.

**Chia dữ liệu**: người được chia ngẫu nhiên làm hai nửa (seed 42). Ngưỡng được chọn trên nửa thứ nhất, tỉ lệ lỗi
báo cáo trên nửa thứ hai, kèm khoảng tin cậy 95% Wilson.

**Chính sách 3 mức**
- `θ_high`: ngưỡng thấp nhất có FAR ≤ 0,01%. Tự động duyệt phải rất chặt vì nhận nhầm là rủi ro gian lận.
- `θ_low`: ngưỡng thấp nhất có FAR ≤ 1%. Dưới mức này khuôn mặt "giống như 99% người lạ bất kỳ" nên bị từ chối, và chỉ
  tối đa 1% lượt giả mạo lọt tới người duyệt.
- Đã thử chọn `θ_low` theo FRR (≤ 1% rồi ≤ 0,5%): khoảng 1% cặp cùng người có điểm gần 0, chồng hẳn lên vùng người lạ,
  kéo `θ_low` xuống 0.046 và đẩy 23% lượt giả mạo sang người duyệt. Vì vậy chọn `θ_low` theo FAR và báo cáo FRR phải
  trả là 1,2%.

## Giới hạn — cần nói rõ trong báo cáo

1. **Chưa có cặp CCCD ↔ selfie thật.** Chân dung CCCD là mô phỏng từ ảnh LFW. FAR đo trên gần 8 triệu cặp nên đáng
   tin; FRR 1,2% là ước lượng thận trọng vì LFW có nhiều cặp rất khó (cách nhau nhiều năm, che mặt) và một ít ảnh gán
   nhãn sai — selfie KYC chụp chính diện, đủ sáng nên thực tế thường tốt hơn.
2. LFW chủ yếu là người nổi tiếng phương Tây; tỉ lệ lỗi với người Việt có thể khác.
3. Cần đo lại khi có ảnh CCCD + selfie của người tham gia có đồng ý: đặt vào `data/kyc/<người>/cccd.jpg` + các selfie
   rồi chạy lại công cụ; nếu `θ` thay đổi, cập nhật `FACE_THETA_HIGH` / `FACE_THETA_LOW`.

## Chạy lại

```bash
cd ai-services
venv\Scripts\python scripts\evaluate_thresholds.py --kyc-dataset data\kyc --faces-dir data\lfw
```
Tham số: `--target-far` (mặc định 0.0001, cho MATCH), `--review-far` (mặc định 0.01, cho REJECT). Embedding được
cache ở `ai-services/.eval_cache/` (dữ liệu sinh trắc học, đã đưa vào `.gitignore`).
