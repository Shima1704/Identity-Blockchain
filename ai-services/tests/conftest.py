import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Tests must not depend on the developer's ai-services/.env (load_dotenv never overrides a set variable).
os.environ["AI_SERVICE_API_KEY"] = ""
os.environ["REQUIRE_API_KEY"] = "0"
