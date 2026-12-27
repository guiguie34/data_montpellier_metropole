"""URLs des flux et fichiers open data de Montpellier et de la TaM."""

TAM = "https://gtfsproxy.e-tam.fr/COMMON"
GTFS_URL = f"{TAM}/GTFS.zip"
VEHICLES_URL = f"{TAM}/VehiclePosition.pb"
TRIP_UPDATES_URL = f"{TAM}/TripUpdate.pb"
ALERTS_URL = f"{TAM}/Alert.pb"
PORTAL = "https://data.montpellier3m.fr/sites/default/files/ressources"
TRAM_TRACKS_URL = f"{PORTAL}/MMM_MMM_LigneTram.json"
BUS_TRACKS_URL = f"{PORTAL}/MMM_MMM_BusLigne.json"
BUSTRAM_TRACKS_URL = f"{PORTAL}/MMM_MMM_Bustram.json"  # ligne A, absente du fichier des bus
