"""Overrides and start-time checks for the calendar rebuild."""

from __future__ import annotations

import copy
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import time_checks as tc  # noqa: E402


def race(**fields):
    row = {
        "id": "xc-1",
        "sport": "xc",
        "gender": "women",
        "discipline": "1.3 km Sprint Classic",
        "venue": "Les Rousses",
        "country": "FRA",
        "date": "2027-01-01",
        "tz": "Europe/Paris",
        "starts": ["2027-01-01T01:15:00Z"],
    }
    row.update(fields)
    return row


ALPINE_HTML = """
<h2>Alpine Ski World Cup 2026/2027 - Calendar Men</h2>
<table>
<tr><th>Date</th><th>Venue</th><th>Discipline</th><th>Time</th></tr>
<tr><td>02 Jan 2027</td><td>Kranjska Gora (SLO)</td><td>Giant Slalom</td><td>10:00 13:00</td></tr>
</table>
<h2>Alpine Ski World Cup 2026/2027 - Calendar Women</h2>
<table>
<tr><th>Date</th><th>Venue</th><th>Discipline</th><th>Time</th></tr>
<tr><td>24 Oct 2026</td><td>Sölden (AUT)</td><td>Giant Slalom</td><td>10:30 13:30</td></tr>
</table>
"""

XC_HTML = """
<table>
<tr><th>Date</th><th>Venue</th><th>Distance</th><th>Start</th></tr>
<tr><td>01.01.2027</td><td>Les Rousses (FRA) Tour de Ski</td><td>Qualification Sprint Classic</td><td>11:45 14:15</td></tr>
<tr><td>02.01.2027</td><td>Les Rousses (FRA) Tour de Ski</td><td>20 km Classic Mass Start</td><td>Women 10:25 Men 14:15</td></tr>
</table>
"""


LES_ROUSSES_OVERRIDES = {
    "xc-52113": {
        "fis_local": "11:09",
        "date": "2027-01-01",
        "local": "10:00",
        "tz": "Europe/Paris",
        "source": "https://example.test/les-rousses",
        "note": "FIS 11:09, heats and finals 10:00",
    },
    "xc-52112": {
        "fis_local": "11:41",
        "date": "2027-01-01",
        "local": "10:30",
        "tz": "Europe/Paris",
        "source": "https://example.test/les-rousses",
        "note": "FIS 11:41, heats and finals 10:30",
    },
}


class OverrideTest(unittest.TestCase):
    def test_override_applies_when_fis_matches_fis_local(self):
        races = [race(id="xc-52113", starts=["2027-01-01T10:09:00Z"])]
        applied = tc.apply_overrides(races, {"xc-52113": LES_ROUSSES_OVERRIDES["xc-52113"]})
        self.assertEqual(applied, ["xc-52113"])
        self.assertEqual(races[0]["starts"], ["2027-01-01T09:00:00Z"])
        self.assertEqual(races[0]["date"], "2027-01-01")
        self.assertTrue(races[0]["_override"])

    def test_override_is_skipped_when_fis_shows_a_different_time(self):
        races = [race(id="xc-52113", starts=["2027-01-01T09:00:00Z"])]
        applied = tc.apply_overrides(races, {"xc-52113": LES_ROUSSES_OVERRIDES["xc-52113"]})
        self.assertEqual(applied, [])
        self.assertEqual(races[0]["starts"], ["2027-01-01T09:00:00Z"])
        self.assertNotIn("_override", races[0])

    def test_override_file_documents_fis_local_source_and_note(self):
        overrides = tc.load_overrides()
        women = overrides["xc-52113"]
        men = overrides["xc-52112"]
        self.assertEqual(women["fis_local"], "11:09")
        self.assertEqual(women["local"], "10:00")
        self.assertEqual(women["tz"], "Europe/Paris")
        self.assertTrue(women["source"].startswith("https://"))
        self.assertIn("10:00", women["note"])
        self.assertEqual(men["fis_local"], "11:41")
        self.assertEqual(men["local"], "10:30")
        self.assertTrue(men["source"].startswith("https://"))
        self.assertIn("10:30", men["note"])

    def test_override_file_requires_fis_local(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as handle:
            handle.write(
                '{"xc-1": {"local": "10:00", "source": "https://example.test", "note": "missing key"}}\n'
            )
            path = Path(handle.name)
        try:
            with self.assertRaises(SystemExit):
                tc.load_overrides(path)
        finally:
            path.unlink(missing_ok=True)


class ImplausibleHourTest(unittest.TestCase):
    def test_local_start_before_seven_is_flagged(self):
        flags = tc.check_implausible_hours([race()])
        self.assertEqual(flags[0]["flag"], "implausible-hour")
        self.assertEqual(flags[0]["fisLocal"], "02:15")

    def test_afternoon_sprint_is_plausible(self):
        flags = tc.check_implausible_hours([
            race(starts=["2027-01-01T13:15:00Z"]),
        ])
        self.assertEqual(flags, [])

    def test_late_night_after_2230_is_flagged(self):
        flags = tc.check_implausible_hours([
            race(starts=["2027-01-01T21:45:00Z"]),  # 22:45 Paris
        ])
        self.assertEqual(flags[0]["fisLocal"], "22:45")

    def test_override_is_treated_as_confirmed(self):
        row = race(starts=["2027-01-01T01:15:00Z"], _override=True)
        self.assertEqual(tc.check_implausible_hours([row]), [])


class PairedGenderTest(unittest.TestCase):
    def pair(self, women_start, men_start):
        women = race(id="xc-w", starts=[women_start])
        men = race(id="xc-m", gender="men", starts=[men_start])
        return [women, men]

    def test_twelve_hour_sprint_gap_is_flagged(self):
        flags = tc.check_paired_genders(self.pair(
            "2027-01-01T01:15:00Z",
            "2027-01-01T13:15:00Z",
        ))
        ids = {flag["id"] for flag in flags}
        self.assertEqual(ids, {"xc-w", "xc-m"})
        self.assertTrue(all(flag["flag"] == "paired-12h" for flag in flags))

    def test_shared_sprint_start_is_fine(self):
        flags = tc.check_paired_genders(self.pair(
            "2027-01-01T13:15:00Z",
            "2027-01-01T13:15:00Z",
        ))
        self.assertEqual(flags, [])

    def test_short_sprint_stagger_is_fine(self):
        flags = tc.check_paired_genders(self.pair(
            "2026-11-28T10:15:00Z",
            "2026-11-28T10:45:00Z",
        ))
        self.assertEqual(flags, [])

    def test_distance_races_three_hours_apart_are_not_flagged(self):
        women = race(
            id="xc-dw",
            discipline="20 km Mass Start Classic",
            starts=["2027-01-02T09:25:00Z"],
            date="2027-01-02",
        )
        men = race(
            id="xc-dm",
            gender="men",
            discipline="20 km Mass Start Classic",
            starts=["2027-01-02T13:15:00Z"],
            date="2027-01-02",
        )
        self.assertEqual(tc.check_paired_genders([women, men]), [])


class SecondSourceTest(unittest.TestCase):
    def test_fis_time_thirty_minutes_off_the_other_schedule_is_flagged(self):
        rows = tc.parse_xc_schedule(XC_HTML)
        women = race(starts=["2027-01-01T01:15:00Z"])
        flags, covered = tc.check_second_source([women], rows)
        self.assertEqual(covered, 1)
        self.assertEqual(flags[0]["id"], "xc-1")
        self.assertEqual(flags[0]["flag"], "second-source")
        self.assertGreaterEqual(flags[0]["deltaMinutes"], 30)

    def test_matching_time_is_not_flagged(self):
        rows = tc.parse_xc_schedule(XC_HTML)
        women = race(starts=["2027-01-01T13:15:00Z"])
        flags, covered = tc.check_second_source([women], rows)
        self.assertEqual(covered, 1)
        self.assertEqual(flags, [])

    def test_twenty_minute_gap_is_under_the_threshold(self):
        rows = tc.parse_alpine_schedule(ALPINE_HTML)
        race_row = {
            "id": "alpine-1",
            "sport": "alpine",
            "gender": "men",
            "discipline": "Giant Slalom",
            "venue": "Kranjska Gora",
            "date": "2027-01-02",
            "tz": "Europe/Ljubljana",
            "starts": ["2027-01-02T09:00:00Z", "2027-01-02T12:20:00Z"],
        }
        flags, covered = tc.check_second_source([race_row], rows)
        self.assertEqual(covered, 1)
        self.assertEqual(flags, [])

    def test_override_is_covered_and_not_flagged(self):
        rows = tc.parse_xc_schedule(XC_HTML)
        women = race(id="xc-52113", starts=["2027-01-01T01:15:00Z"], _override=True)
        flags, covered = tc.check_second_source([women], rows)
        self.assertEqual(covered, 1)
        self.assertEqual(flags, [])

    def test_failed_fetch_does_not_stop_the_build(self):
        def boom(url):
            raise urllib.error.URLError("offline")

        rows, report = tc.load_second_source(boom)
        self.assertEqual(rows, [])
        self.assertTrue(report["errors"])

        races = [race(starts=["2027-01-01T13:15:00Z"])]
        result = tc.run_time_checks(races, fetch=boom, overrides={})
        self.assertEqual(result["covered"], 0)
        self.assertNotIn("timeCheck", races[0])


class AttachFlagTest(unittest.TestCase):
    def test_unconfirmed_race_gets_a_timecheck_field(self):
        races = [race()]
        flags = tc.check_implausible_hours(races)
        tc.attach_flags(races, flags)
        self.assertTrue(races[0]["timeCheck"]["unconfirmed"])
        self.assertIn("implausible-hour", races[0]["timeCheck"]["flags"])
        self.assertIn("02:15", races[0]["timeCheck"]["detail"])

    def test_override_does_not_keep_a_flag(self):
        races = [race(_override=True)]
        tc.attach_flags(races, [{
            "id": "xc-1",
            "flag": "implausible-hour",
            "detail": "FIS 02:15",
        }])
        self.assertNotIn("timeCheck", races[0])


class RunChecksTest(unittest.TestCase):
    def test_override_then_checks_leaves_les_rousses_confirmed(self):
        women = race(id="xc-52113", starts=["2027-01-01T10:09:00Z"])
        men = race(id="xc-52112", gender="men", starts=["2027-01-01T10:41:00Z"])
        races = [women, men]

        def fetch(url):
            if "cross-country" in url:
                return XC_HTML
            if "alpine" in url:
                return ALPINE_HTML
            raise urllib.error.URLError("skip wiki")

        result = tc.run_time_checks(races, fetch=fetch, overrides=LES_ROUSSES_OVERRIDES)
        self.assertEqual(women["starts"], ["2027-01-01T09:00:00Z"])
        self.assertEqual(men["starts"], ["2027-01-01T09:30:00Z"])
        self.assertNotIn("timeCheck", women)
        self.assertNotIn("timeCheck", men)
        self.assertNotIn("_override", women)
        self.assertEqual(result["flagged"], [])

    def test_stale_override_keeps_the_fis_clock(self):
        women = race(id="xc-52113", starts=["2027-01-01T09:00:00Z"])
        men = race(id="xc-52112", gender="men", starts=["2027-01-01T09:30:00Z"])
        races = [women, men]

        def fetch(url):
            if "cross-country" in url:
                return (
                    "<table><tr><th>Date</th><th>Venue</th><th>Distance</th><th>Start</th></tr>"
                    "<tr><td>01.01.2027</td><td>Les Rousses (FRA) Tour de Ski</td>"
                    "<td>Qualification Sprint Classic</td><td>08:30 10:00</td></tr></table>"
                )
            if "alpine" in url:
                return ALPINE_HTML
            raise urllib.error.URLError("skip wiki")

        result = tc.run_time_checks(races, fetch=fetch, overrides=LES_ROUSSES_OVERRIDES)
        self.assertEqual(women["starts"], ["2027-01-01T09:00:00Z"])
        self.assertEqual(men["starts"], ["2027-01-01T09:30:00Z"])
        self.assertEqual(result["overrides"], [])
        self.assertNotIn("timeCheck", women)


if __name__ == "__main__":
    unittest.main()
