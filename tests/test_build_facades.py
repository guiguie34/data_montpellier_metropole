import pytest

np = pytest.importorskip("numpy")  # groupe « maquette », inutile à l'application
pytest.importorskip("mapbox_earcut")
pytest.importorskip("PIL")
pytest.importorskip("scipy")

from PIL import Image  # noqa: E402

from tools import build_facades as build  # noqa: E402


def test_the_skyline_gives_back_the_camera_heading(monkeypatch):
    rng = np.random.default_rng(3)
    angle = np.radians(np.repeat(np.arange(0, 360, 0.25), 2))
    roofs = np.repeat(np.repeat(rng.uniform(12, 30, 48), 30), 2)
    points = np.column_stack([40 * np.sin(angle), 40 * np.cos(angle), roofs])
    photo = {"id": "a", "x": 0.0, "y": 0.0, "z": 0.0}
    skyline = build.model_skyline(photo, points)
    # Appareil tourné de 73° : le centre de l'image regarde l'azimut 73.
    heights = np.roll(np.repeat(skyline, 2), 720 - 73 * 4)
    image = np.full((720, 1440, 3), 220, np.uint8)
    for column, height in enumerate(heights):
        image[round((90 - height) * 4):, column] = 60
    monkeypatch.setattr(build, "picture", lambda *_: Image.fromarray(image))
    found = build.orient((photo, points))
    assert found["angles"][0] == pytest.approx(73, abs=0.5)
    assert found["angles"][1:] == pytest.approx([0, 0], abs=0.5)
    assert found["gap"] < 0.4


def test_what_hides_a_wall_in_one_photo_is_left_out():
    wall = np.full((90, 90, 3), 180, np.float32)
    hidden = wall.copy()
    hidden[20:60, 30:50] = 20  # un passant, sur la meilleure photo seulement
    everywhere = np.ones((90, 90), bool)
    colors, known, unsure = build.merge([hidden, wall, wall.copy()], [everywhere] * 3)
    assert known.all() and not unsure.any()
    assert colors.min() > 150


def test_sun_and_shade_are_brought_together():
    wall = np.full((200, 200, 3), 90, np.float32)
    wall[:, 100:] = 210
    even = build.relight(wall, np.ones((200, 200), bool))
    assert even[100, 170].mean() / even[100, 30].mean() < 210 / 90 * 0.65


def test_windows_are_found_but_not_shadows():
    wall = np.full((230, 300, 3), 190, np.float32)
    wall[60:120, 40:75] = 50  # fenêtre de 1,2 m sur 2,1 m
    wall[190:, :] = 70  # ombre au pied du mur
    glass, dice = build.windows(wall, np.ones((230, 300), bool))
    assert glass[90, 57] > 0.9
    assert glass[210, 150] < 0.1
    assert 0 <= dice.min() and dice.max() <= 1


def test_walls_are_packed_without_overlap():
    items = [{"colors": np.full((h, w, 3), i + 1, np.uint8), "marks": np.ones((h, w, 3)),
              "place": np.array([[0.0, 0.0], [w, h]])} for i, (h, w) in enumerate([(50, 3000), (80, 2000), (20, 90)])]
    [(colors, _, packed)] = build.pack(items)
    assert len(packed) == 3
    for item in packed:
        (x0, y0), (x1, y1) = np.round(item["place"] * build.ATLAS).astype(int)
        assert (colors[y0:y1, x0:x1] == item["colors"][0, 0, 0]).all()


def test_a_wall_hidden_by_trees_or_a_tram_keeps_its_drawing():
    stone = np.full((80, 80, 3), (200, 188, 167), np.float32)
    everywhere = np.ones((80, 80), bool)
    assert build.odd(stone, everywhere) < build.ODD
    leaves, tram = stone.copy(), stone.copy()
    leaves[40:] = (90, 120, 60)
    tram[60:] = (220, 90, 30)
    assert build.odd(leaves, everywhere) > build.ODD
    assert build.odd(tram, everywhere) > build.ODD
