"""Calendar sync: FIS cancellation marks, makeup races, and stored results."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import build_races as br  # noqa: E402


def event(**fields: str) -> dict[str, str]:
    return fields


BEAVER = event(
    UID="AL131702",
    DTSTART="20261203T200000Z",
    DESCRIPTION=(
        "Cancelled: rescheduled to Val Gardena-Groeden Südtirol 17.12.2026\n"
        "Category: World Cup\n"
        "Gender: Men\n"
        "Event: Downhill\n"
        "Run 1 loc: 13:00\n"
    ),
    SUMMARY="Beaver Creek (USA) - Alpine Skiing World Cup Downhill",
    LOCATION="Beaver Creek",
    STATUS="FREE",
)

GARDENA = event(
    UID="AL135921",
    DTSTART="20261217T110000Z",
    DESCRIPTION=(
        "Replaces: Beaver Creek 03.12.2026\n"
        "Category: World Cup\n"
        "Gender: Men\n"
        "Event: Downhill\n"
        "Run 1 loc: 12:00\n"
    ),
    SUMMARY="Val Gardena-Groeden Südtirol (ITA) - Alpine Skiing World Cup Downhill",
    LOCATION="Val Gardena-Groeden Südtirol",
    STATUS="FREE",
)

PODIUM = [
    {"place": 1, "name": "ODERMATT Marco", "country": "SUI"},
    {"place": 2, "name": "SCHWARZ Marco", "country": "AUT"},
    {"place": 3, "name": "ROGENTIN Stefan", "country": "SUI"},
]


class CalendarFlagsTest(unittest.TestCase):
    def test_status_free_is_not_a_cancellation(self):
        cancelled, note = br.calendar_flags(event(
            DESCRIPTION="Category: World Cup\nGender: Men\nEvent: Downhill\n",
            STATUS="FREE",
        ))
        self.assertFalse(cancelled)
        self.assertIsNone(note)

    def test_description_marks_a_cancelled_race_while_status_stays_free(self):
        cancelled, note = br.calendar_flags(BEAVER)
        self.assertTrue(cancelled)
        self.assertIsNone(note)

    def test_leading_space_and_american_spelling_still_cancel(self):
        self.assertTrue(br.calendar_flags(event(DESCRIPTION=" Cancelled\nCategory: World Cup\n", STATUS="FREE"))[0])
        self.assertTrue(br.calendar_flags(event(DESCRIPTION="Canceled\nCategory: World Cup\n", STATUS="FREE"))[0])

    def test_ical_status_cancelled_is_dropped_too(self):
        cancelled, note = br.calendar_flags(event(
            DESCRIPTION="Category: World Cup\nGender: Men\nEvent: Downhill\n",
            STATUS="CANCELLED",
        ))
        self.assertTrue(cancelled)
        self.assertIsNone(note)

    def test_replacement_keeps_a_note(self):
        cancelled, note = br.calendar_flags(GARDENA)
        self.assertFalse(cancelled)
        self.assertEqual(note, "Replaces Beaver Creek 03.12.2026")


class ParseAlpineTest(unittest.TestCase):
    def test_cancelled_beaver_creek_downhill_is_omitted(self):
        self.assertIsNone(br.parse_alpine(BEAVER))

    def test_date_only_makeup_stays_tba(self):
        race = br.parse_alpine(event(
            UID="AL135968",
            DTSTART="20270226",
            DESCRIPTION=(
                "Replaces: Val Gardena-Groeden 19.12.2026\n"
                "Category: World Cup\n"
                "Gender: Men\n"
                "Event: Downhill\n"
            ),
            SUMMARY="Saalbach (AUT) - Alpine Skiing World Cup Downhill",
            LOCATION="Saalbach",
            STATUS="FREE",
        ))
        self.assertIsNotNone(race)
        assert race is not None
        self.assertEqual(race["id"], "alpine-135968")
        self.assertEqual(race["date"], "2027-02-26")
        self.assertEqual(race["starts"], [None])
        self.assertEqual(race["note"], "Replaces Val Gardena-Groeden 19.12.2026")

    def test_val_gardena_makeup_downhill(self):
        race = br.parse_alpine(GARDENA)
        self.assertIsNotNone(race)
        assert race is not None
        self.assertEqual(race["id"], "alpine-135921")
        self.assertEqual(race["date"], "2026-12-17")
        self.assertEqual(race["starts"], ["2026-12-17T11:00:00Z"])
        self.assertEqual(race["venue"], "Val Gardena")
        self.assertEqual(race["country"], "ITA")
        self.assertEqual(race["tz"], "Europe/Rome")
        self.assertEqual(race["gender"], "men")
        self.assertEqual(race["discipline"], "Downhill")
        self.assertEqual(race["sport"], "alpine")
        self.assertEqual(race["note"], "Replaces Beaver Creek 03.12.2026")
        self.assertEqual(race["watch"], "US: Peacock (live). YouTube after 24h.")
        self.assertEqual(race["results"], {"podium": []})


class AlbertaClockTest(unittest.TestCase):
    def test_calgary_wall_clock_wins_over_the_old_mountain_stamp(self):
        # 11:00 Alberta Time (UTC-6) is 17:00Z. FIS still stamps 18:00Z.
        br.utc_matches(
            "Calgary Halfpipe women",
            "11:00",
            "2027-02-18",
            "America/Edmonton",
            "2027-02-18T17:00:00Z",
            "20270218T180000Z",
        )

    def test_a_real_zone_mismatch_still_stops_the_rebuild(self):
        with self.assertRaises(SystemExit):
            br.utc_matches(
                "Val Gardena Downhill men",
                "12:00",
                "2026-12-17",
                "Europe/Rome",
                "2026-12-17T12:00:00Z",
                "20261217T110000Z",
            )


class MemoryTest(unittest.TestCase):
    def test_refresh_keeps_codex_qual_codex_podium_and_places_and_takes_the_new_start(self):
        fresh = {
            "id": "alpine-131703",
            "sport": "alpine",
            "gender": "men",
            "discipline": "Downhill",
            "venue": "Beaver Creek",
            "country": "USA",
            "date": "2026-12-04",
            "tz": "America/Denver",
            "starts": ["2026-12-04T18:30:00Z"],
            "watch": "US: Peacock (live). Outside TV on demand.",
            "results": {"podium": []},
        }
        places = [{"place": 1, "name": "SVAHN Linn", "country": "SWE"}]
        codex, results, qual = br.remembered([
            {
                "id": "alpine-131703",
                "codex": 9,
                "date": "2026-12-04",
                "starts": ["2026-12-04T18:00:00Z"],
                "results": {"podium": PODIUM},
            },
            {
                "id": "xc-52108",
                "codex": 22,
                "qualCodex": 20,
                "results": {"podium": []},
            },
            {
                "id": "xc-52088",
                "codex": 4,
                "results": {"podium": [], "places": places},
            },
        ])
        merged = br.with_memory(fresh, codex, results, qual)
        self.assertEqual(merged["codex"], 9)
        self.assertEqual(merged["starts"], ["2026-12-04T18:30:00Z"])
        self.assertEqual(merged["results"]["podium"], PODIUM)
        self.assertEqual(list(merged)[0], "id")
        self.assertEqual(list(merged)[1], "codex")

        xc = br.with_memory(
            {"id": "xc-52108", "starts": ["2026-12-11T17:30:00Z"], "results": {"podium": []}},
            codex,
            results,
            qual,
        )
        self.assertEqual(xc["codex"], 22)
        self.assertEqual(xc["qualCodex"], 20)
        self.assertEqual(xc["starts"], ["2026-12-11T17:30:00Z"])
        self.assertEqual(xc["results"]["podium"], [])

        sprint = br.with_memory(
            {"id": "xc-52088", "starts": ["2026-11-28T10:15:00Z"], "results": {"podium": []}},
            codex,
            results,
            qual,
        )
        self.assertEqual(sprint["results"]["places"], places)
        self.assertEqual(sprint["starts"], ["2026-11-28T10:15:00Z"])

    def test_narvik_placeholder_drops_out_once_fis_names_the_venue(self):
        named = [
            {"sport": "alpine", "gender": "women", "discipline": "Downhill", "date": "2027-03-12"},
            {"sport": "alpine", "gender": "women", "discipline": "Super-G", "date": "2027-03-13"},
        ]
        self.assertEqual(br.narvik(named), [])
        self.assertEqual([race["id"] for race in br.narvik([])], [
            "alpine-narvik-20270312-dh",
            "alpine-narvik-20270313-sg",
        ])

    def test_a_finished_race_that_leaves_the_feed_keeps_its_podium(self):
        current = [{"id": "alpine-135921", "results": {"podium": []}}]
        previous = [
            {"id": "alpine-135921", "results": {"podium": []}},
            {"id": "alpine-131703", "results": {"podium": PODIUM}},
            {"id": "alpine-131702", "results": {"podium": []}},
        ]
        kept = br.keep_results(current, previous)
        self.assertEqual([race["id"] for race in kept], ["alpine-135921", "alpine-131703"])
        self.assertEqual(kept[1]["results"]["podium"], PODIUM)


if __name__ == "__main__":
    unittest.main()
