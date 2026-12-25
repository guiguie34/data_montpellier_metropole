"""Lumière précalculée de la maquette : part de ciel visible et photo débarrassée de ses ombres.

Les tableaux ont une valeur par mètre, première ligne au sud, comme dans build_model.
"""

import math

import numpy as np
from scipy import ndimage

DIRECTIONS = 12
DISTANCES = (1, 2, 3, 5, 7, 10, 14, 20, 28, 40, 56)  # m
SHADOW_REACH = 70  # m


def shifted(grid, dx, dy):
    """Valeur du terrain à (dx, dy) mètres de chaque point ; le bord est prolongé."""
    rows, columns = grid.shape
    line = np.clip(np.arange(rows) + round(dy), 0, rows - 1)
    return grid[line][:, np.clip(np.arange(columns) + round(dx), 0, columns - 1)]


def sky_view(height, eye):
    """Part de ciel visible (0 à 1) depuis `eye`, entouré d'obstacles de hauteur `height`."""
    total = np.zeros(height.shape, np.float32)
    reach, (rows, columns) = max(DISTANCES), height.shape
    wide = np.pad(height, reach, "edge").astype(np.float32)  # un décalage devient une simple fenêtre
    for turn in range(DIRECTIONS):
        angle = 2 * math.pi * (turn + 0.5) / DIRECTIONS
        slope = np.zeros(height.shape, np.float32)
        for distance in DISTANCES:
            left = reach + round(distance * math.sin(angle))
            low = reach + round(distance * math.cos(angle))
            seen = wide[low:low + rows, left:left + columns]
            np.maximum(slope, (seen - eye) / distance, out=slope)
        total += 1 / (1 + slope * slope)  # ciel au-dessus de l'horizon, pondéré par le cosinus
    return total / DIRECTIONS


def sky_layers(ground, height, inside):
    """Ciel visible au pied des murs, à 9 m de haut, puis sur les toits."""
    _, nearest = ndimage.distance_transform_edt(inside, return_indices=True)
    layers = [sky_view(height, ground + level)[tuple(nearest)] for level in (1, 9)]
    top = np.where(inside, height, ground)
    layers.append(sky_view(np.where(inside, height, ground), top + 0.3))
    return np.stack(layers, -1)


def cast_shadow(height, azimuth, elevation):
    """Points que le soleil n'atteint pas."""
    rise = math.tan(math.radians(elevation))
    way = math.sin(math.radians(azimuth)), math.cos(math.radians(azimuth))
    dark = np.zeros(height.shape, bool)
    for distance in range(1, SHADOW_REACH):
        dark |= shifted(height, distance * way[0], distance * way[1]) - distance * rise > height + 0.5
    return dark


def photo_sun(height, light):
    """Position du soleil au moment de la photo : celle dont les ombres collent le mieux."""

    def score(azimuth, elevation):
        return np.corrcoef(cast_shadow(height, azimuth, elevation).ravel(), -light.ravel())[0, 1]

    best = max((score(a, e), a, e) for a in range(90, 271, 20) for e in (35, 50, 65))
    for step in (8, 4, 2):
        _, a, e = best
        best = max([best] + [
            (score(a + i * step, e + j * step), a + i * step, e + j * step)
            for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j
        ])
    return best


def tile_photo(image, surface, inside, canopy, corner, side, suns):
    """Photo d'une tuile sans ses ombres. `corner` : sa position (x, y) dans les tableaux.

    `suns` : positions possibles du soleil (azimut, hauteur) ; la plus vraisemblable est retenue.
    """
    x, y = corner
    margin = min(x, y, SHADOW_REACH)
    area = np.s_[max(0, y - margin):y + side + SHADOW_REACH, max(0, x - margin):x + side + SHADOW_REACH]
    relief, offset = surface[area], (y - area[0].start, x - area[1].start)
    scale = len(image) // side
    here = np.s_[offset[0]:offset[0] + side, offset[1]:offset[1] + side]
    light = image[::scale, ::scale].astype(np.float32).mean(-1)
    # Les photos viennent de plusieurs passages d'avion : le soleil bouge un peu d'une tuile à l'autre.
    _, azimuth, elevation = max(
        (np.corrcoef(cast_shadow(relief, a, e)[here].ravel(), -light.ravel())[0, 1], a, e)
        for a, e in suns
    )
    dark = cast_shadow(relief, azimuth, elevation)[offset[0]:offset[0] + side + 1, offset[1]:offset[1] + side + 1]
    dark = ndimage.gaussian_filter(ndimage.maximum_filter(dark.astype(np.float32), 3), 0.7)
    grid = np.meshgrid(*[np.arange(side * scale) / scale] * 2, indexing="ij")

    def finer(values):
        return ndimage.map_coordinates(values.astype(np.float32), grid, order=1, mode="nearest")

    part = np.s_[y:y + side + 1, x:x + side + 1]
    ground = ~inside[part] & (canopy[part] < 2.2)
    return lift_shadows(image, finer(dark), [finer(ground), finer(inside[part])], scale)


def around(values, weight, spread, fallback):
    """Moyenne locale des points retenus, ou `fallback` là où il n'y en a pas assez."""
    count = ndimage.gaussian_filter(weight, spread) + 1e-3
    return np.stack([
        (ndimage.gaussian_filter(values[..., i] * weight, spread) + 1e-3 * fallback[i]) / count
        for i in range(3)
    ], -1)


def lift_shadows(image, dark, classes, scale):
    """Donne aux zones à l'ombre la teinte du même genre de surface, au soleil, juste à côté.

    `dark` : ombre attendue (0 à 1) ; `classes` : surfaces à traiter séparément, comme le sol et
    les toits ; `scale` : pixels par mètre.
    """
    image = image.astype(np.float32)
    light = ndimage.gaussian_filter(image.mean(-1), 0.4 * scale)
    result = image.copy()
    for part in classes:
        # L'ombre calculée est à 1 m près : la photo elle-même en précise le bord.
        part = np.minimum(2 * part, 1)
        shade = part * dark * np.clip((92 - light) / 22, 0, 1)
        lit = part * (dark < 0.05) * (light > 80)
        deep = shade > 0.9
        if deep.sum() < 100 or lit.sum() < 100:
            continue
        step = max(1, round(scale))
        small = image[::step, ::step]
        weights = [deep[::step, ::step].astype(np.float32), lit[::step, ::step].astype(np.float32)]
        means = [
            around(small, weight, 9, small[weight > 0].mean(0) if (weight > 0).any() else image[mask].mean(0))
            for weight, mask in zip(weights, (deep, lit))
        ]
        shadow_tone, lit_tone = (
            np.stack([
                ndimage.zoom(m[..., i], np.array(light.shape) / m.shape[:2], order=1) for i in range(3)
            ], -1) for m in means
        )
        # Le soleil étale aussi les contrastes, que l'ombre écrase.
        lifted = lit_tone * 0.96 + (image - shadow_tone) * 1.45
        # La pénombre du bord suit l'ombre voisine, sinon il reste un liseré sombre.
        edge = ndimage.maximum_filter(shade, round(0.8 * scale)) * np.clip((118 - light) / 30, 0, 1)
        amount = ndimage.gaussian_filter(np.maximum(shade, edge), 0.16 * scale)[..., None]
        result += (np.clip(lifted, 0, 255) - image) * amount
    return np.clip(result, 0, 255).astype(np.uint8)
