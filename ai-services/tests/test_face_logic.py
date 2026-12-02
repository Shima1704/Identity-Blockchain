import cv2
import numpy as np

import face_recognition as fr
from face_recognition import DetectedFace
from liveness_detection.checker import _action_visible, face_geometry


def make_face(nose_x=50.0, mouth_half=20.0) -> DetectedFace:
    # Raw camera image: the subject's right eye appears on the image's left.
    return DetectedFace(
        box=(0, 0, 100, 100), score=0.99,
        right_eye=(25.0, 40.0), left_eye=(75.0, 40.0), nose=(nose_x, 60.0),
        mouth_right=(50.0 - mouth_half, 80.0), mouth_left=(50.0 + mouth_half, 80.0),
    )


def test_geometry_neutral():
    geo = face_geometry(make_face())
    assert abs(geo["yaw"]) < 1e-6
    assert abs(geo["mouth"] - 0.8) < 1e-6


def test_turn_left_moves_nose_to_image_right():
    neutral = face_geometry(make_face())
    assert _action_visible("turn_left", face_geometry(make_face(nose_x=62)), neutral)
    assert not _action_visible("turn_right", face_geometry(make_face(nose_x=62)), neutral)


def test_turn_right_moves_nose_to_image_left():
    neutral = face_geometry(make_face())
    assert _action_visible("turn_right", face_geometry(make_face(nose_x=38)), neutral)
    assert not _action_visible("turn_left", face_geometry(make_face(nose_x=38)), neutral)


def test_small_head_motion_is_not_a_turn():
    neutral = face_geometry(make_face())
    assert not _action_visible("turn_left", face_geometry(make_face(nose_x=53)), neutral)


def test_smile_widens_mouth():
    neutral = face_geometry(make_face())
    assert _action_visible("smile", face_geometry(make_face(mouth_half=23)), neutral)
    assert not _action_visible("smile", face_geometry(make_face(mouth_half=20.2)), neutral)


def test_align_maps_landmarks_onto_insightface_template():
    from face_recognition.engine import ARCFACE_TEMPLATE, align_face

    # Landmarks at 3x the template, shifted: alignment must bring each one back onto its template point.
    pts = ARCFACE_TEMPLATE * 3 + np.array([40.0, 25.0], dtype=np.float32)
    img = np.zeros((420, 420, 3), np.uint8)
    for i, (x, y) in enumerate(pts):
        cv2.circle(img, (int(round(x)), int(round(y))), 4, (0, 0, 40 * (i + 2)), -1)
    face = DetectedFace(
        box=(0, 0, 420, 420), score=1.0,
        right_eye=tuple(pts[0]), left_eye=tuple(pts[1]), nose=tuple(pts[2]),
        mouth_right=tuple(pts[3]), mouth_left=tuple(pts[4]),
    )
    crop = align_face(img, face)
    assert crop.shape == (112, 112, 3)
    for i, (x, y) in enumerate(ARCFACE_TEMPLATE):
        assert crop[int(round(y)), int(round(x)), 2] == 40 * (i + 2)


def test_compare_decisions():
    a = np.array([1.0, 0.0], dtype=np.float32)

    def at(sim):
        return np.array([sim, np.sqrt(1 - sim ** 2)], dtype=np.float32)

    assert fr.compare(a, at(fr.THETA_HIGH + 0.01)).decision == "MATCH"
    assert fr.compare(a, at((fr.THETA_HIGH + fr.THETA_LOW) / 2)).decision == "REVIEW"
    assert fr.compare(a, at(fr.THETA_LOW - 0.01)).decision == "REJECT"
    assert fr.compare(a, at(fr.THETA_LOW + 0.001)).is_match
    assert not fr.compare(a, at(0.1)).is_match


def test_portrait_crop_levels_eyes_and_frames_face():
    from face_recognition.portrait import OUT_H, OUT_W, FACE_CENTER_Y, crop_portrait

    img = np.zeros((600, 600, 3), np.uint8)
    # Tilted face: the subject's left eye (image right) is 20 px lower.
    face = DetectedFace(box=(250, 250, 100, 120), score=0.9, right_eye=(275, 290), left_eye=(325, 310),
                        nose=(300, 315), mouth_right=(280, 340), mouth_left=(320, 350))
    img[int(face.right_eye[1]) - 2:int(face.right_eye[1]) + 3, 273:278] = 255
    img[int(face.left_eye[1]) - 2:int(face.left_eye[1]) + 3, 323:328] = 255
    out = crop_portrait(img, face)
    assert out.shape == (OUT_H, OUT_W, 3)
    ys, xs = np.nonzero(out[:, :, 0] > 128)
    left, right = ys[xs < OUT_W / 2], ys[xs >= OUT_W / 2]
    assert abs(left.mean() - right.mean()) < 4          # eyes are level after the crop
    assert abs(xs.mean() - OUT_W / 2) < 20              # face (not eyes) is the rotation centre
    assert ys.mean() < OUT_H * FACE_CENTER_Y            # eyes above the face centre


def test_portrait_without_face_is_rejected():
    from face_recognition.portrait import check_portrait

    blank = np.full((400, 300, 3), 200, np.uint8)
    res = check_portrait(blank, blank)
    assert not res.success and "Không tìm thấy khuôn mặt" in res.error


def _selfie_face(x, y, w, h):
    cx = x + w / 2
    return DetectedFace(box=(x, y, w, h), score=0.9, right_eye=(cx - w * 0.2, y + h * 0.4), left_eye=(cx + w * 0.2, y + h * 0.4),
                        nose=(cx, y + h * 0.6), mouth_right=(cx - w * 0.15, y + h * 0.8), mouth_left=(cx + w * 0.15, y + h * 0.8))


def test_portrait_of_close_webcam_selfie_has_no_stretched_edges():
    """Webcam frame 640x480 with a big face low in the frame: the bug stretched the last rows into streaks."""
    from face_recognition.portrait import OUT_H, crop_portrait, crop_window

    rng = np.random.default_rng(1)
    img = rng.integers(0, 255, (480, 640, 3), dtype=np.uint8)
    face = _selfie_face(220, 200, 200, 240)
    wx, wy, cw, ch = crop_window(640, 480, face)
    assert 0 <= wx - cw / 2 and wx + cw / 2 <= 640 and 0 <= wy - ch / 2 and wy + ch / 2 <= 480   # inside the photo
    x, y, w, h = face.box
    assert wx - cw / 2 <= x and x + w <= wx + cw / 2 and wy - ch / 2 <= y and y + h <= wy + ch / 2  # whole face kept

    out = crop_portrait(img, face)
    bottom = out[int(OUT_H * 0.8):].astype(np.int16)
    # Replicated edges make every row identical; real image content does not.
    assert np.abs(np.diff(bottom, axis=0)).mean() > 20


def test_portrait_fills_missing_area_with_background_not_streaks():
    from face_recognition.portrait import crop_portrait

    img = np.full((300, 300, 3), (200, 210, 220), np.uint8)       # plain wall
    img[150:300, 100:200] = (30, 60, 90)                            # dark shirt reaching the bottom edge
    face = _selfie_face(90, 60, 120, 200)                           # face too big for any 3:4 window
    out = crop_portrait(img, face)
    corners = np.concatenate([out[:20, :20].reshape(-1, 3), out[:20, -20:].reshape(-1, 3)])
    assert np.abs(corners.astype(int) - (200, 210, 220)).max() <= 3  # uncovered area = wall colour


def test_tilted_close_selfie_window_stays_inside_after_rotation():
    """The rotated window must not reach past the photo either (it left thin borders)."""
    import math
    from face_recognition.portrait import crop_window, _roll_deg

    face = DetectedFace(box=(230, 190, 190, 250), score=0.9, right_eye=(280, 280), left_eye=(370, 305),
                        nose=(325, 330), mouth_right=(290, 380), mouth_left=(360, 395))
    wx, wy, cw, ch = crop_window(640, 480, face)
    t = math.radians(_roll_deg(face))
    for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
        px = wx + math.cos(t) * sx * cw / 2 - math.sin(t) * sy * ch / 2
        py = wy + math.sin(t) * sx * cw / 2 + math.cos(t) * sy * ch / 2
        assert -0.5 <= px <= 640.5 and -0.5 <= py <= 480.5, (px, py)
