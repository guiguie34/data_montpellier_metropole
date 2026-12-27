"""Modèle de chaque véhicule, déduit de son numéro de parc (valeurs par défaut).

La TaM ne publie pas le modèle en open data. Correspondance relevée le 23/12/2026 dans les
articles Wikipédia « Tramway de Montpellier » et « Autobus de Montpellier », qui s'appuient
sur TC Infos (https://tc-infos.fr/reseau/230). En production, le parc actif est lu dans
PostgreSQL (`vehicle_models` et `vehicles`) ; ces constantes servent de valeurs de repli.
"""

# (numéros, constructeur, modèle, énergie, longueur en m, période de mise en service)
# Énergie et longueur : None quand la source ne les précise pas.
SERIES = [
    ("2001-2011 2013-2030", "Alstom", "Citadis 401", "Électrique", 40.9, "1999-2002"),
    ("2031-2033 2041-2064", "Alstom", "Citadis 302", "Électrique", 32.5, "2006-2007"),
    ("2070-2099", "Alstom", "Citadis 402", "Électrique", 42, "2011-2014"),
    ("2101-2130", "CAF", "Urbos 100X", "Électrique", 43.7, "2025-2026"),
    ("166-201", "Irisbus", "Citelis 12 GNV", "Gaz naturel", None, "2008-2013"),
    ("202-232 234-293", "Iveco Bus", "Urbanway 12 GNV", "Gaz naturel", None, "2015-2023"),
    ("701-712", "MAN", "Lion's City 12 E", "Électrique", 12.2, "2025"),
    ("733 735 762-764 767 770 781-782 867 883", "Heuliez Bus", "GX 327", None, None, "2008-2012"),
    ("661-665 792-793 806", "Heuliez Bus", "GX 337", None, None, "2014-2016"),
    ("910", "Irisbus", "Citelis 12", None, None, "2012"),
    ("809-810 864 866 874", "Irisbus", "Crossway LE", None, None, "2009-2011"),
    (
        "401-407 409-411 413-422 424-425 430 680 697-699 771-773 906-909 6180",
        "Iveco Bus", "Crossway LE City", None, None, "2016-2026",
    ),
    ("656-659", "Mercedes-Benz", "Citaro C2 Hybrid", "Hybride", None, "2020-2022"),
    ("630-635", "Mercedes-Benz", "Conecto LF", None, None, "2026"),
    ("856 858", "Scania", "Citywide LE", None, None, "2015"),
    ("848", "Scania", "Citywide LE Ethanol", "Éthanol", None, "2020"),
    ("740 742 745", "Solaris", "Urbino 12", None, None, "2010-2012"),
    ("868 876", "Mercedes-Benz", "Citaro K", None, None, "2009-2011"),
    ("681 684-685 687 689 691 693", "Altas", "CityLine", None, None, "2016-2026"),
    ("778", "Citroën", "Spacetourer", None, None, "2021"),
    ("796", "Dietrich", "City 29", None, None, "2025"),
    ("774 794", "Durisotti", "Novibus", None, None, "2013-2014"),
    # 761 et 762 sont aussi annoncés, mais pas encore en service (762 est encore un GX 327).
    ("682", "Erener", "Efes Citybus", None, None, "2024-2026"),
    ("783-784", "Renault", "Master III", None, None, "2013-2015"),
    ("9250", "Renault", "Trafic II", None, None, "2010"),
    ("688", "Mercedes-Benz", "Sprinter City 45", None, None, "2022"),
    ("797-798", "Mercedes-Benz", "Sprinter City 65", None, None, "2010-2013"),
    # Connus par la liste du parc fournie le 24/12/2026, sans année ni énergie.
    ("769 775 780", "Heuliez Bus", "GX 327", None, None, None),
    ("655", "Mercedes-Benz", "Citaro C2 Hybrid", "Hybride", None, None),
    ("642 650", "Mercedes-Benz", "Citaro Facelift", None, None, None),
    ("676", "Irisbus", "Citelis 12", None, None, None),
    ("746 748-749", "Irisbus", "Crossway", None, None, None),
    ("877", "Irisbus", "Crossway LE City", None, None, None),
    ("10001-10002", "Irisbus", "Crossway LE Line", None, None, None),
    ("7 785-786", "Ford", "Transit", None, None, "2011"),
]

# Livrée des rames (liste du parc du 24/12/2026) et des bustrams. Les rames noires et
# blanches circulent sur plusieurs lignes ; elles sont parfois couvertes d'une publicité.
LIVERIES = {
    "swallows": "2001-2011 2013-2030",  # ligne 1
    "flowers": "2050-2064 2093-2097",  # ligne 2
    "reef": "2073-2089",  # ligne 3
    "gold": "2031-2033 2041-2045",  # ligne 4
    "foliage": "2101 2103-2112 2115-2117 2120-2121",  # ligne 5
    "black": "2046-2049 2070-2072 2090-2092 2098-2099 2102 2124-2130",
    "white": "2113-2114 2118-2119 2122-2123",
    "ribbons": "701-712",  # ligne A (Bustram)
}


def _numbers(spec: str):
    for part in spec.split():
        first, _, last = part.partition("-")
        yield from range(int(first), int(last or first) + 1)


_LIVERY = {n: name for name, spec in LIVERIES.items() for n in _numbers(spec)}

MODELS = {
    str(number): {
        "maker": maker,
        "name": name,
        "energy": energy,
        "length": length,
        "years": years,
        "black": _LIVERY.get(number) == "black",
        "livery": _LIVERY.get(number),
    }
    for spec, maker, name, energy, length, years in SERIES
    for number in _numbers(spec)
}


def model_of(vehicle_id: str) -> dict | None:
    return MODELS.get(vehicle_id)
