import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Test không được phụ thuộc vào ai-services/.env của lập trình viên (load_dotenv không bao giờ ghi đè biến đã đặt).
os.environ["AI_SERVICE_API_KEY"] = ""
os.environ["REQUIRE_API_KEY"] = "0"
