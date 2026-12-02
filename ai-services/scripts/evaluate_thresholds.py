"""
Choose the face-matching thresholds from measured FAR/FRR instead of defaults found online.

Every score is produced by the production pipeline (YuNet -> 5-point alignment -> InsightFace
w600k_r50, flip-averaged; small reference faces upscaled), and selfie-side images go through the same
quality gate as the live system, so the thresholds apply exactly to what the service runs.

Data
----
--kyc-dataset DIR  Real data, one folder per consenting person: cccd.* (photo of the card front) +
                   selfies. Real CCCD-vs-selfie pairs are the most valuable; collect as many as possible.
--faces-dir DIR    A public face dataset with one sub-folder per person (e.g. LFW). For people with
                   >= 2 photos, one photo is turned into a simulated CCCD portrait (small, printed,
                   security pattern, blur, JPEG) in memory and compared with that person's other photos
                   (genuine) and with everybody else's photos (impostor). No ID document is rendered.

Method
------
* All pairs are scored with a matrix product (no sampling of impostor pairs).
* People are split in two halves: thresholds are CHOSEN on the calibration half and error rates are
  REPORTED on the held-out half, with 95% Wilson confidence intervals.
* Three levels:
    MATCH   score >= θ_high   θ_high: lowest threshold with FAR <= --target-far  (default 0.01%)
    REJECT  score <  θ_low    θ_low : lowest threshold with FAR <= --review-far  (default 1%)
    REVIEW  in between
  Auto-approval is kept strict (fraud risk). Below θ_low a face scores like 99% of strangers, so it is
  rejected; at most --review-far of impostor attempts reach a human reviewer. The FRR this costs at
  θ_low is measured and reported with its confidence interval. (Choosing θ_low from an FRR target
  instead lets the hardest genuine pairs, which overlap completely with strangers, drag θ_low down and
  flood the review queue.)

Usage (from ai-services/):
    venv\\Scripts\\python scripts\\evaluate_thresholds.py --kyc-dataset data\\kyc --faces-dir data\\lfw
"""

import argparse
import json
import random
import sys
import time
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import face_recognition as fr  # noqa: E402
from liveness_detection.checker import MIN_FACE_PX, NEUTRAL_MAX_YAW, face_geometry  # noqa: E402

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def images_in(folder: Path) -> list[Path]:
    return sorted(p for p in folder.iterdir() if p.suffix.lower() in IMAGE_EXT)


# ─── Simulated CCCD portrait ──────────────────────────────────────────────────

def simulate_card_portrait(img: np.ndarray, rng: np.random.Generator) -> np.ndarray | None:
    """Turns a photo into what the camera sees of a printed card portrait."""
    faces = fr.detect_faces(img)
    if not faces:
        return None
    x, y, w, h = faces[0].box
    ch, cw = h * 1.6, h * 1.2
    x0, y0 = int(max(0, x + w / 2 - cw / 2)), int(max(0, y + h / 2 - ch / 2))
    crop = img[y0:int(y0 + ch), x0:int(x0 + cw)]
    if crop.size == 0:
        return None

    # Face about 110-160 px tall, like the portrait on a phone photo of a card.
    scale = rng.uniform(110, 160) / h
    portrait = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA).astype(np.float32)

    # Print: lower contrast, slight desaturation and colour cast.
    gray = portrait.mean(axis=2, keepdims=True)
    portrait = gray + (portrait - gray) * rng.uniform(0.6, 0.9)
    portrait = portrait * rng.uniform(0.75, 0.95) + rng.uniform(15, 40) + rng.uniform(-6, 6, size=3)

    # Faint guilloche-like security pattern printed over the photo.
    yy, xx = np.mgrid[0:portrait.shape[0], 0:portrait.shape[1]]
    pattern = np.sin(xx * rng.uniform(0.25, 0.45) + np.sin(yy * rng.uniform(0.05, 0.12)) * 6)
    portrait += (pattern * rng.uniform(4, 10))[..., None]

    portrait = cv2.GaussianBlur(np.clip(portrait, 0, 255), (0, 0), rng.uniform(0.5, 1.1))
    canvas = np.full((portrait.shape[0] + 120, portrait.shape[1] + 120, 3), 228, np.float32)
    canvas[60:60 + portrait.shape[0], 60:60 + portrait.shape[1]] = portrait
    ok, buf = cv2.imencode(".jpg", canvas.astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(45, 80))])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


# ─── Embeddings ───────────────────────────────────────────────────────────────

class Embedder:
    """Embeds each selfie-side image once (cached on disk); references are recomputed."""

    def __init__(self, cache: Path):
        self.cache_path = cache
        self.cache: dict[str, np.ndarray | None] = {}
        if cache.exists():
            self.cache = dict(np.load(cache, allow_pickle=True)["cache"].item())
        self.no_face = 0
        self.refused = 0

    def selfie(self, path: Path) -> np.ndarray | None:
        """None if no face, or if the live system would refuse the selfie (too small / not frontal)."""
        key = "selfie:" + str(path.resolve())
        if key not in self.cache:
            img = cv2.imread(str(path))
            faces = fr.detect_faces(img) if img is not None else []
            if not faces:
                self.cache[key] = "noface"
            else:
                face = faces[0]
                if min(face.box[2], face.box[3]) < MIN_FACE_PX or abs(face_geometry(face)["yaw"]) > NEUTRAL_MAX_YAW:
                    self.cache[key] = "refused"
                else:
                    self.cache[key] = fr.embedding_of(img, face)
        value = self.cache[key]
        if isinstance(value, str):
            self.no_face += value == "noface"
            self.refused += value == "refused"
            return None
        return value

    def save(self):
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(self.cache_path, cache=np.array(self.cache, dtype=object))


# ─── Statistics ───────────────────────────────────────────────────────────────

def wilson(errors: int, n: int) -> tuple[float, float, float]:
    """Rate and 95% Wilson interval."""
    if n == 0:
        return float("nan"), float("nan"), float("nan")
    z, p = 1.96, errors / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return p, max(0.0, centre - half), min(1.0, centre + half)


def threshold_at_far(impostor: np.ndarray, far: float) -> float:
    """Lowest threshold (rounded up to 0.001) with at most `far` of impostor scores at or above it."""
    imp = np.sort(impostor.astype(np.float64))[::-1]
    allowed = int(np.floor(far * len(imp)))
    return round(float(np.ceil((imp[allowed] + 1e-6) * 1000) / 1000), 3)


def choose_thresholds(impostor: np.ndarray, target_far: float, review_far: float) -> tuple[float, float]:
    theta_high = threshold_at_far(impostor, target_far)
    return theta_high, min(threshold_at_far(impostor, review_far), theta_high)


def report(genuine: np.ndarray, impostor: np.ndarray, theta_high: float, theta_low: float) -> dict:
    def rate(errors, n):
        p, lo, hi = wilson(int(errors), int(n))
        return {"rate": p, "ci95": [lo, hi], "errors": int(errors), "n": int(n)}

    return {
        "genuine_pairs": int(len(genuine)),
        "impostor_pairs": int(len(impostor)),
        "FAR_at_theta_high (impostor auto-approved)": rate((impostor >= theta_high).sum(), len(impostor)),
        "FAR_at_theta_low (impostor not auto-rejected)": rate((impostor >= theta_low).sum(), len(impostor)),
        "FRR_at_theta_low (genuine rejected)": rate((genuine < theta_low).sum(), len(genuine)),
        "genuine_sent_to_review": rate(((genuine >= theta_low) & (genuine < theta_high)).sum(), len(genuine)),
        "impostor_sent_to_review": rate(((impostor >= theta_low) & (impostor < theta_high)).sum(), len(impostor)),
        "genuine_scores": {"min": float(genuine.min()), "p1": float(np.percentile(genuine, 1)),
                           "median": float(np.median(genuine))} if len(genuine) else None,
        "impostor_scores": {"max": float(impostor.max()), "p99.99": float(np.percentile(impostor, 99.99)),
                            "median": float(np.median(impostor))},
    }


def plot(out: Path, genuine, impostor, theta_high, theta_low):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(8, 4.2), dpi=150)
    bins = np.linspace(-0.3, 1.0, 131)
    ax.hist(impostor, bins=bins, alpha=0.6, density=True, color="#d9534f", label=f"Khác người ({len(impostor):,} cặp)")
    ax.hist(genuine, bins=bins, alpha=0.6, density=True, color="#2e8a62", label=f"Cùng người ({len(genuine):,} cặp)")
    ax.axvspan(theta_low, theta_high, color="#f0ad4e", alpha=0.18, label="Cần xem lại")
    ax.axvline(theta_low, color="#b36b00", ls="--", lw=1, label=f"θ_low = {theta_low:.3f}")
    ax.axvline(theta_high, color="#1f3864", ls="--", lw=1, label=f"θ_high = {theta_high:.3f}")
    ax.set_xlabel("Độ tương đồng cosine (CCCD ↔ selfie)")
    ax.set_ylabel("Mật độ")
    ax.set_title("Phân bố độ tương đồng trên tập kiểm tra")
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(out / "histogram.png")
    plt.close(fig)

    grid = np.linspace(-0.1, 0.9, 1001)
    imp_sorted, gen_sorted = np.sort(impostor), np.sort(genuine)
    far = 1 - np.searchsorted(imp_sorted, grid, side="left") / len(imp_sorted)
    frr = np.searchsorted(gen_sorted, grid, side="left") / len(gen_sorted)
    fig, ax = plt.subplots(figsize=(8, 4.2), dpi=150)
    ax.semilogy(grid, np.maximum(far, 1e-7) * 100, color="#d9534f", label="FAR – nhận nhầm người lạ")
    ax.semilogy(grid, np.maximum(frr, 1e-7) * 100, color="#2e8a62", label="FRR – từ chối nhầm người thật")
    ax.axvline(theta_low, color="#b36b00", ls="--", lw=1, label=f"θ_low = {theta_low:.3f}")
    ax.axvline(theta_high, color="#1f3864", ls="--", lw=1, label=f"θ_high = {theta_high:.3f}")
    ax.set_ylim(1e-3, 100)
    ax.set_xlabel("Ngưỡng")
    ax.set_ylabel("Tỉ lệ lỗi (%), thang log")
    ax.set_title("FAR / FRR theo ngưỡng trên tập kiểm tra")
    ax.grid(alpha=0.3, which="both")
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(out / "far_frr.png")
    plt.close(fig)


# ─── Main ─────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--kyc-dataset", type=Path)
    ap.add_argument("--faces-dir", type=Path)
    ap.add_argument("--max-identities", type=int, default=1000, help="Simulated-CCCD people taken from --faces-dir")
    ap.add_argument("--max-probes-per-person", type=int, default=6)
    ap.add_argument("--extra-impostors", type=int, default=3000, help="Single-photo people from --faces-dir used as impostors")
    ap.add_argument("--target-far", type=float, default=0.0001, help="FAR allowed for automatic MATCH")
    ap.add_argument("--review-far", type=float, default=0.01, help="Share of impostors allowed to reach REVIEW")
    ap.add_argument("--out", type=Path, default=ROOT.parent / "docs" / "evaluation")
    ap.add_argument("--cache", type=Path, default=ROOT / ".eval_cache" / "embeddings.npz",
                    help="Embedding cache (biometric data: keep it out of Git)")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()
    if not args.kyc_dataset and not args.faces_dir:
        ap.error("give --kyc-dataset and/or --faces-dir")

    started = time.time()
    rng, nprng = random.Random(args.seed), np.random.default_rng(args.seed)
    embed = Embedder(args.cache)

    # people: {"ref": embedding of the CCCD (real or simulated), "probes": [selfie embeddings], "real": bool}
    people: list[dict] = []
    probes_only: list[np.ndarray] = []

    if args.kyc_dataset:
        for folder in sorted(p for p in args.kyc_dataset.iterdir() if p.is_dir()):
            imgs = images_in(folder)
            cccd = next((p for p in imgs if p.stem.lower() == "cccd"), None)
            ref = fr.embedding(cv2.imread(str(cccd))) if cccd else None
            if ref is None:
                print(f"! {folder.name}: no usable cccd.* image, skipped")
                continue
            probes = [e for e in (embed.selfie(p) for p in imgs if p != cccd) if e is not None]
            people.append({"id": folder.name, "ref": ref, "probes": probes, "real": True})

    if args.faces_dir:
        folders = sorted(p for p in args.faces_dir.iterdir() if p.is_dir())
        multi = [f for f in folders if len(images_in(f)) >= 2]
        single = [f for f in folders if len(images_in(f)) == 1]
        for i, folder in enumerate(rng.sample(multi, min(args.max_identities, len(multi)))):
            imgs = images_in(folder)
            card = simulate_card_portrait(cv2.imread(str(imgs[0])), nprng)
            ref = fr.embedding(card) if card is not None else None
            if ref is None:
                continue
            probes = [e for e in (embed.selfie(p) for p in imgs[1:1 + args.max_probes_per_person]) if e is not None]
            if probes:
                people.append({"id": folder.name, "ref": ref, "probes": probes, "real": False})
            if (i + 1) % 100 == 0:
                print(f"  {i + 1} identities processed ({time.time() - started:.0f}s)", flush=True)
                embed.save()
        for folder in rng.sample(single, min(args.extra_impostors, len(single))):
            e = embed.selfie(images_in(folder)[0])
            if e is not None:
                probes_only.append(e)
    embed.save()

    # ── Split people: choose thresholds on one half, report on the other ──
    order = list(range(len(people)))
    rng.shuffle(order)
    half = set(order[: len(order) // 2])

    def pairs(idx: set[int]):
        group = [people[i] for i in idx]
        refs = np.stack([p["ref"] for p in group])
        all_probes = [(gi, e) for gi, p in enumerate(group) for e in p["probes"]]
        probe_mat = np.stack([e for _, e in all_probes] + probes_only)
        owner = np.array([gi for gi, _ in all_probes] + [-1] * len(probes_only))
        scores = refs @ probe_mat.T
        same = owner[None, :] == np.arange(len(group))[:, None]
        return scores[same], scores[~same]

    calib_idx, test_idx = half, set(order) - half
    gen_c, imp_c = pairs(calib_idx)
    gen_t, imp_t = pairs(test_idx)
    theta_high, theta_low = choose_thresholds(imp_c, args.target_far, args.review_far)

    real = [p for p in people if p["real"]]
    real_genuine = np.array([float(np.dot(p["ref"], e)) for p in real for e in p["probes"]])

    results = {
        "date": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "pipeline": "YuNet 2023mar -> 5-point alignment 112x112 -> InsightFace buffalo_l w600k_r50 (flip-averaged)",
        "quality_gate": f"selfie face >= {MIN_FACE_PX}px and |yaw| <= {NEUTRAL_MAX_YAW} (same as the live system)",
        "policy": {"match_far": args.target_far, "review_far": args.review_far},
        "theta_high": theta_high,
        "theta_low": theta_low,
        "data": {
            "real_people": len(real),
            "real_genuine_pairs": int(len(real_genuine)),
            "simulated_card_people": len(people) - len(real),
            "extra_impostor_photos": len(probes_only),
            "selfies_without_face": embed.no_face,
            "selfies_refused_by_quality_gate": embed.refused,
        },
        "calibration_set": report(gen_c, imp_c, theta_high, theta_low),
        "held_out_test_set": report(gen_t, imp_t, theta_high, theta_low),
        "real_cccd_genuine_scores": real_genuine.round(4).tolist(),
        "seconds": round(time.time() - started, 1),
    }

    args.out.mkdir(parents=True, exist_ok=True)
    plot(args.out, gen_t, imp_t, theta_high, theta_low)
    (args.out / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(results, indent=2, ensure_ascii=False))
    print(f"\nFACE_THETA_HIGH={theta_high}\nFACE_THETA_LOW={theta_low}")


if __name__ == "__main__":
    main()
