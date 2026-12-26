import json

import pytest

np = pytest.importorskip("numpy")  # groupe « maquette », inutile à l'application
pytest.importorskip("mapbox_earcut")
pytest.importorskip("PIL")
pytest.importorskip("scipy")

from tools import build_model as build  # noqa: E402
from tools import model_light as light  # noqa: E402

SQUARE = "0 0 5 4 0 5 4 4 5 0 4 5 0 0 5"
HOLE = "1 1 5 1 2 5 2 2 5 2 1 5 1 1 5"


def area(points, faces):
    a, b, c = (points[faces[:, i]] for i in range(3))
    return np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2


def test_a_roof_keeps_its_hole_and_faces_the_sky():
    text = (
        '<bldg:RoofSurface gml:id="r"><gml:exterior><gml:posList srsDimension="3">'
        f"{SQUARE}</gml:posList></gml:exterior><gml:interior><gml:posList>{HOLE}</gml:posList></gml:interior>"
    )
    [(kind, rings)] = build.parse_building(text)
    points, faces = build.triangles(rings, build.newell(rings[0]))
    assert (kind, len(rings)) == ("Roof", 2)
    assert area(points, faces) == pytest.approx(15)
    a, b, c = points[faces[0]]
    assert np.cross(b - a, c - a)[2] > 0


@pytest.mark.parametrize("prefix", [b"", b"core:"])
def test_members_are_split_whatever_the_prefix(prefix):
    file = b"".join(b"<%scityObjectMember>%d</%scityObjectMember>" % (prefix, i, prefix) for i in range(2))
    assert len([m for m in file.split(build.END) if m[:1].isdigit()]) == 2


def test_projection_matches_a_known_point():
    # Origine de la projection : méridien 3° Est, latitude 46° 30'.
    assert build.lambert(np.array(3.0), np.array(46.5)) == pytest.approx((700_000, 6_600_000), abs=0.01)


def test_flat_ground_is_simplified_but_its_edges_are_kept():
    nodes, faces = build.simplify(np.zeros((33, 33)))
    edges = {tuple(n) for n in nodes if 0 in n or 32 in n}
    assert len(edges) == 4 * 32
    assert len(nodes) < 33 * 33 / 2
    (ax, ay), (bx, by), (cx, cy) = (nodes[faces[:, i]].T for i in range(3))
    doubled = np.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
    assert doubled.sum() / 2 == pytest.approx(32 * 32)


def rail(bare, surface):
    """Altitude calculée d'une voie rectiligne de 500 m sur un terrain donné par x."""
    lon = 3.0 + (np.array([build.WEST + 100, build.WEST + 600]) - 700_000) / 79_800
    # Inversion numérique de la projection, suffisante pour poser deux points.
    ends = []
    for x, start in zip((100, 600), lon):
        place = np.array([start, 43.61])
        for _ in range(20):
            now = np.array(build.lambert(*place))
            place += (np.array([build.WEST + x, build.SOUTH + 50]) - now) / (80_700, 111_100)
        ends.append(place)
    fields = [np.tile(np.array([f(x) for x in range(3073)], float), (101, 1)) for f in (bare, surface)]
    [(x, _, level)] = build.rail_heights(ends, *fields)
    return x, level


def test_trams_cross_their_bridges_and_pass_under_the_others():
    def river(x):
        return 20 if 300 < x < 340 else 30

    x, level = rail(river, lambda x: 30)
    assert level.min() > 29.5  # sur le tablier, pas dans la rivière

    x, level = rail(lambda x: 30, lambda x: 37 if 300 < x < 320 else 30)
    assert level.max() < 30.5  # sous le pont routier, pas dessus


def test_a_narrow_street_sees_less_sky_than_a_square():
    height = np.zeros((120, 120), np.float32)
    height[:, 30:40] = height[:, 44:54] = 15  # rue de 4 m entre deux immeubles
    sky = light.sky_view(height, np.ones_like(height))
    assert sky[60, 42] < 0.35
    assert sky[60, 110] > 0.95


def test_the_shadow_falls_away_from_the_sun():
    height = np.zeros((80, 80), np.float32)
    height[35:45, 35:45] = 10
    shade = light.cast_shadow(height, azimuth=90, elevation=45)  # soleil à l'est
    assert shade[40, 30] and not shade[40, 50]


def test_lifting_a_shadow_brings_back_the_neighbouring_tone():
    image = np.full((100, 100, 3), (160, 150, 140), np.uint8)
    image[:, 40:60] = (40, 45, 60)
    dark = np.zeros((100, 100), np.float32)
    dark[:, 40:60] = 1
    clean = light.lift_shadows(image, dark, [np.ones((100, 100), np.float32)], 1)
    assert np.abs(clean[50, 50].astype(int) - (160, 150, 140)).max() < 15
    assert (clean[50, 10] == image[50, 10]).all()


def test_each_species_gets_its_habit():
    assert "Pinus pinea".startswith(build.SPECIES["pin"])
    assert "Washingtonia filifera".startswith(build.SPECIES["palmier"])
    assert not any("Platanus × hispanica".startswith(names) for names in build.SPECIES.values())


def test_ground_mesh_has_no_cracks():
    y, x = np.mgrid[0:65, 0:65]
    ground = 4 * np.sin(x / 7) + 3 * np.cos(y / 5) + (x > 30) * 2.0
    nodes, faces = build.simplify(ground)
    edges = {}
    for face in faces:
        for i in range(3):
            edge = frozenset((tuple(nodes[face[i]]), tuple(nodes[face[(i + 1) % 3]])))
            edges[edge] = edges.get(edge, 0) + 1
    border = [e for e in edges if any(all(p[k] == v for p in e) for k in (0, 1) for v in (0, 64))]
    assert len(faces) < 2 * 64 * 64
    assert {edges[e] for e in edges if e not in border} == {2}  # chaque arête a ses deux triangles
    assert {edges[e] for e in border} == {1}


def test_buildings_go_to_the_right_district():
    west, south = build.CENTRE
    assert build.block_of(west + 10, south + 10) == (0, 0)
    assert build.block_of(west - 1, south + 2049) == (-1, 1)
    build.select(-1, 2)
    assert (build.WEST, build.SOUTH, build.OUT.name) == (west - 3072, south + 4096, "-1_2")
    build.select(0, 0)


def test_a_monument_replaces_only_its_own_surfaces():
    def surface(east, north):
        return [np.array([[east - 5, north - 5, 0], [east + 5, north + 5, 0]], float)]

    [stadium] = [m for m in build.json.loads(build.MONUMENTS.read_text()) if m["id"] == "stade-mosson"]
    east, north = stadium["place"]
    assert build.replaced(surface(east, north))
    assert not build.replaced(surface(east - 40, north + 118))  # la salle voisine reste


def test_no_wall_survives_its_replaced_roof(monkeypatch):
    outline = [[0, 0], [10, 0], [10, 10], [0, 10]]
    monkeypatch.setattr(build, "monuments", lambda: [{"place": [0, 0], "turn": 0, "outline": outline}])
    square = np.array([[0, 0, 5], [10, 0, 5], [10, 10, 5], [0, 10, 5]], float)
    wall = np.array([[10.1, 0, 0], [10.1, 10, 0], [10.1, 10, 5], [10.1, 0, 5]])
    roof, side, next_door = ("Roof", [square]), ("Wall", [wall]), ("Roof", [square + [20, 0, 0]])
    assert build.left_standing([roof, side]) == []
    # Bâtiments réunis dans les données : le voisin garde ses murs, et le mur mitoyen.
    far_wall = ("Wall", [wall + [20, 0, 0]])
    assert build.left_standing([roof, next_door, side, far_wall]) == [next_door, far_wall]
    joined = ("Roof", [square + [10, 0, 0]])
    assert build.left_standing([roof, joined, side]) == [joined, side]


def test_a_download_cut_short_is_tried_again(monkeypatch):
    class Answer:
        def __init__(self, cut):
            self.cut = cut

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def read(self):
            if self.cut:
                raise build.http.client.IncompleteRead(b"", 10)
            return b"complet"

    answers = [Answer(True), Answer(False)]
    monkeypatch.setattr(build.urllib.request, "urlopen", lambda *_, **__: answers.pop(0))
    monkeypatch.setattr(build.time, "sleep", lambda _: None)
    assert build.fetch("https://exemple.test") == b"complet"


def test_every_monument_is_known_to_the_page():
    makers = (build.MONUMENTS.parent / "monuments.js").read_text()
    for monument in build.json.loads(build.MONUMENTS.read_text()):
        key = monument["id"]
        found = build.re.search(rf"^  '?{build.re.escape(key)}'?: \(\) => import\('\./([\w-]+\.js)'\)", makers, build.re.M)
        assert found, key
        assert (build.MONUMENTS.parent / found[1]).exists(), key


def test_a_recent_building_is_a_closed_box_facing_outwards():
    square = [[0, 0, 9], [0, 10, 9], [10, 10, 9], [10, 0, 9], [0, 0, 9]]  # sens horaire, comme l'IGN
    surfaces = build.extrude([square], 5, 20)
    roof = next(rings for kind, rings in surfaces if kind == "Roof")
    assert build.newell(roof[0])[2] > 0 and (roof[0][:, 2] == 20).all()
    walls = [rings[0] for kind, rings in surfaces if kind == "Wall"]
    assert len(walls) == 4
    for wall in walls:
        assert build.newell(wall)[:2] @ (wall.mean(0)[:2] - [5, 5]) > 0


def test_only_buildings_missing_from_the_city_are_added(monkeypatch, tmp_path):
    def feature(x, y, **facts):
        ring = [[x, y], [x + 20, y], [x + 20, y + 20], [x, y + 20], [x, y]]
        facts = {"hauteur": 12, "altitude_minimale_sol": 30, **facts}
        return {"properties": facts, "geometry": {"type": "Polygon", "coordinates": [ring]}}

    west, south = build.WEST, build.SOUTH
    found = [feature(west + 100, south + 100), feature(west + 200, south + 100),
             feature(west + 300, south + 100, hauteur=None), feature(west + 400, south + 100, construction_legere=True)]
    (tmp_path / "batiments-ign.json").write_text(json.dumps(found))
    monkeypatch.setattr(build, "WORK", tmp_path)
    city = [build.extrude(found[0]["geometry"]["coordinates"], 30, 42)]
    added = build.newer(city)
    assert len(added) == 1
    assert added[0][0][1][0][:, 0].min() == west + 200


def test_bustram_lines_get_no_rails(monkeypatch):
    class FakeNetwork:
        def to_json(self):
            return {
                "lines": [
                    {"id": "1", "mode": "tram", "vehicle": "tram", "paths": []},
                    {"id": "A", "mode": "tram", "vehicle": "bustram", "paths": [[[3.89, 43.60], [3.92, 43.63]]]},
                    {"id": "6", "mode": "bus", "vehicle": "bus", "paths": []},
                    {"id": "2", "mode": "tram", "paths": []},  # sans champ vehicle (ancien format)
                ],
            }

    build.tram_paths.cache_clear()
    monkeypatch.setattr(build, "source", lambda *_: b"")
    monkeypatch.setattr(build, "load_network", lambda *_: FakeNetwork())
    try:
        kept = build.tram_paths()
        assert [line["id"] for line in kept] == ["1", "2"]
    finally:
        build.tram_paths.cache_clear()

    # Même si tram_paths renvoyait un bustram, rails() ne lui crée ni profil ni remblai.
    monkeypatch.setattr(build, "tram_paths", lambda: [{"id": "A", "mode": "tram", "vehicle": "bustram", "paths": [[[3.89, 43.60], [3.90, 43.61]]]}])
    bare = np.full((100, 100), 20.0)
    surface = np.full((100, 100), 25.0)
    profiles, raised = build.rails(bare, surface)
    assert profiles == {}
    assert np.array_equal(raised, bare)
