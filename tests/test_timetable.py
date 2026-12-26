import io
import zipfile
from datetime import date
from types import SimpleNamespace as Obj

from backend.timetable import timetable

FILES = {
    "calendar_dates": "service_id,date,exception_type\nA,20270112,1\nB,20270113,1\nB,20270112,2\n",
    "trips": "trip_id,route_id,service_id\nt1,1,A\nt2,1,A\nt3,1,B\n",
    "stop_times": "trip_id,departure_time,stop_id,stop_sequence\n"
    "t1,23:58:00,a,1\nt1,24:10:00,c,10\nt1,24:03:00,b,2\n"
    "t2,08:00:00,a2,1\nt2,08:04:00,b,2\nt2,08:09:00,c,3\n"
    "t3,09:00:00,a,1\nt3,09:09:00,c,2\n",
}


def test_only_the_trips_of_the_day_with_times_after_midnight():
    content = io.BytesIO()
    with zipfile.ZipFile(content, "w") as archive:
        for name, text in FILES.items():
            archive.writestr(f"{name}.txt", text)
    stations = {
        k: Obj(name=k, lat=43.6, lon=3.8, stop_ids=ids, line_ids={"1"})
        for k, ids in {"a": ["a", "a2"], "b": ["b"], "c": ["c"]}.items()
    }
    network = Obj(stations=stations, lines={"1": Obj(mode="tram")})
    result = timetable(content.getvalue(), network, date(2027, 1, 12))
    assert result["patterns"] == [{"line": "1", "stops": [0, 1, 2]}]
    assert result["trips"] == [[0, 480, 4, 5], [0, 1438, 5, 7]]
    assert result["stations"][0]["tram"] is True

    # Une station desservie uniquement par un bustram (mode="tram", vehicle="bustram") a aussi tram=True.
    bustram_net = Obj(stations=stations, lines={"1": Obj(mode="tram", vehicle="bustram")})
    assert timetable(content.getvalue(), bustram_net, date(2027, 1, 12))["stations"][0]["tram"] is True
