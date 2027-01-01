#!/usr/bin/env python3
"""Build races.json from the official FIS calendar feeds.

Dates come from the World Cup calendar PDFs linked on
https://www.fis-ski.com/alpine-skiing/documents and
https://www.fis-ski.com/cross-country/documents.
Start times come from the FIS database iCal
(https://www.fis-ski.com/DB/services/public/icalendar-feed-fis-events.html).
Clock times in that feed are venue-local. They are converted to UTC with
the venue IANA zone, so the 25 Oct 2026 Europe DST fallback is applied.
scripts/time_overrides.json can replace a known bad clock, but only while
FIS still shows the exact fis_local value that override corrects. After
that the rebuild checks paired sprints, implausible local hours, and an
independent CET schedule, and writes timeCheck on any race that still
looks wrong.
Each race stores those UTC instants. `tz` is the venue zone (TBA days and
the conversion), not the zone the page displays.

FIS does not cancel a race with STATUS:CANCELLED. Every row in the
2026/27 World Cup feeds uses STATUS:FREE, which is a busy flag. A
cancelled race starts DESCRIPTION with "Cancelled" or
"Cancelled: rescheduled to …". A makeup race starts with "Replaces: …"
and is a normal race with that note. STATUS:CANCELLED is still dropped,
in case the feed switches to the iCal value.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from time_checks import run_time_checks

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "races.json"

ICAL = {
    "alpine": "https://www.fis-ski.com/DB/services/public/icalendar-feed-fis-events.html?seasoncode=2027&sectorcode=AL&categorycode=WC",
    "xc": "https://www.fis-ski.com/DB/services/public/icalendar-feed-fis-events.html?seasoncode=2027&sectorcode=CC&categorycode=WC",
    "freeski": "https://www.fis-ski.com/DB/services/public/icalendar-feed-fis-events.html?seasoncode=2027&sectorcode=FS&categorycode=WC",
}

# Raw FIS LOCATION -> (display venue, IANA zone)
PLACES = {
    "Soelden": ("Sölden", "Europe/Vienna"),
    "Levi": ("Levi", "Europe/Helsinki"),
    "Gurgl": ("Gurgl", "Europe/Vienna"),
    "Killington": ("Killington", "America/New_York"),
    "Copper Mountain, CO": ("Copper Mountain", "America/Denver"),
    "Beaver Creek": ("Beaver Creek", "America/Denver"),
    "Tremblant": ("Tremblant", "America/Toronto"),
    "Val d'Isere": ("Val d'Isère", "Europe/Paris"),
    "Val Gardena-Groeden Südtirol": ("Val Gardena", "Europe/Rome"),
    "St. Moritz": ("St. Moritz", "Europe/Zurich"),
    "Alta Badia": ("Alta Badia", "Europe/Rome"),
    "Courchevel": ("Courchevel", "Europe/Paris"),
    "Madonna di Campiglio": ("Madonna di Campiglio", "Europe/Rome"),
    "Bormio": ("Bormio", "Europe/Rome"),
    "Dachstein West / Gosau": ("Gosau", "Europe/Vienna"),
    "Kranjska Gora": ("Kranjska Gora", "Europe/Ljubljana"),
    "Flachau": ("Flachau", "Europe/Vienna"),
    "Val di Fassa": ("Val di Fassa", "Europe/Rome"),
    "Adelboden": ("Adelboden", "Europe/Zurich"),
    "Wengen": ("Wengen", "Europe/Zurich"),
    "Cortina d'Ampezzo": ("Cortina d'Ampezzo", "Europe/Rome"),
    "Kronplatz": ("Kronplatz", "Europe/Rome"),
    "Kitzbuehel": ("Kitzbühel", "Europe/Vienna"),
    "Jasna": ("Jasná", "Europe/Bratislava"),
    "Schladming": ("Schladming", "Europe/Vienna"),
    "Chamonix": ("Chamonix", "Europe/Paris"),
    "Garmisch-Partenkirchen": ("Garmisch-Partenkirchen", "Europe/Berlin"),
    "Lenzerheide": ("Lenzerheide", "Europe/Zurich"),
    "Saalbach": ("Saalbach", "Europe/Vienna"),
    "Kvitfjell": ("Kvitfjell", "Europe/Oslo"),
    "Soldeu": ("Soldeu", "Europe/Andorra"),
    "Are": ("Åre", "Europe/Stockholm"),
    "Sun Valley": ("Sun Valley", "America/Boise"),
    "Ruka": ("Ruka", "Europe/Helsinki"),
    "Trondheim": ("Trondheim", "Europe/Oslo"),
    "Davos": ("Davos", "Europe/Zurich"),
    "Les Rousses": ("Les Rousses", "Europe/Paris"),
    "Oberstdorf": ("Oberstdorf", "Europe/Berlin"),
    "Val di Fiemme": ("Val di Fiemme", "Europe/Rome"),
    "Engadin": ("Engadin", "Europe/Zurich"),
    "Toblach/Dobbiaco": ("Toblach", "Europe/Rome"),
    "Lahti": ("Lahti", "Europe/Helsinki"),
    "Oslo": ("Oslo", "Europe/Oslo"),
    "Drammen": ("Drammen", "Europe/Oslo"),
    "Ulricehamn": ("Ulricehamn", "Europe/Stockholm"),
    "Innsbruck": ("Innsbruck", "Europe/Vienna"),
    "Beijing": ("Beijing", "Asia/Shanghai"),
    "Breckenridge": ("Breckenridge", "America/Denver"),
    "Secret Garden": ("Secret Garden", "Asia/Shanghai"),
    "Copper": ("Copper Mountain", "America/Denver"),
    "Kreischberg": ("Kreischberg", "Europe/Vienna"),
    "Laax": ("Laax", "Europe/Zurich"),
    "Tignes": ("Tignes", "Europe/Paris"),
    "Calgary": ("Calgary", "America/Edmonton"),
    "Aspen": ("Aspen", "America/Denver"),
    "Silvaplana": ("Silvaplana", "Europe/Zurich"),
}

US_ALPINE = {"Killington", "Copper Mountain", "Beaver Creek", "Sun Valley"}
ALPINE_NAME = {
    "Downhill": "Downhill",
    "Super G": "Super-G",
    "Giant Slalom": "Giant Slalom",
    "Slalom": "Slalom",
}
GENDER = {"Women": "women", "Men": "men", "Mixed": "mixed"}


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=90) as resp:
        return resp.read().decode("utf-8", "replace")


def unfold(text: str) -> str:
    return re.sub(r"\r?\n[ \t]", "", text.replace("\r\n", "\n"))


def unescape(value: str) -> str:
    return (
        value.replace("\\n", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
    )


def calendar_flags(ev: dict[str, str]) -> tuple[bool, str | None]:
    """Whether FIS cancelled this row, and the makeup note when it replaces one.

    Cancellation lives in the description. STATUS is FREE on a cancelled
    row and on a live one, so it cannot be the signal. A leading
    "Cancelled" or "Canceled" (with or without ": rescheduled to …") drops
    the row. "Replaces: …" keeps it and becomes the note.
    """
    desc = ev.get("DESCRIPTION", "").lstrip()
    first = desc.split("\n", 1)[0].strip()
    status = ev.get("STATUS", "").strip().upper()
    if status == "CANCELLED" or re.match(r"(?i)cancell?ed\b", first):
        return True, None
    replaced = re.match(r"(?i)replaces:\s*(.+)$", first)
    if replaced:
        return False, "Replaces " + replaced.group(1).strip()
    return False, None


def events(text: str) -> list[dict[str, str]]:
    out = []
    for block in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", unfold(text), re.S):
        item: dict[str, str] = {}
        for line in block.split("\n"):
            if ":" not in line:
                continue
            key, value = line.split(":", 1)
            key = key.split(";")[0]
            item[key] = unescape(value.strip())
        out.append(item)
    return out


def to_utc(local_date: str, hhmm: str, tz_name: str) -> str:
    hour, minute = map(int, hhmm.split(":"))
    year, month, day = map(int, local_date.split("-"))
    local = datetime(year, month, day, hour, minute, tzinfo=ZoneInfo(tz_name))
    return local.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_matches(summary: str, local_hhmm: str, date: str, tz_name: str, start: str, stamp: str) -> None:
    """Require the venue clock and FIS DTSTART to be the same instant.

    Alberta has been on permanent UTC-6 (Alberta Time) since 2026-11-01.
    FIS still stamps some Calgary clocks an hour later, which is the old
    winter Mountain offset. Those rows keep the wall clock. Any other
    disagreement is a bad zone or a bad feed and stops the rebuild.
    """
    got = datetime.strptime(start, "%Y-%m-%dT%H:%M:%SZ").strftime("%Y%m%dT%H%M%SZ")
    if got == stamp:
        return
    got_dt = datetime.strptime(got, "%Y%m%dT%H%M%SZ").replace(tzinfo=ZoneInfo("UTC"))
    stamp_dt = datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=ZoneInfo("UTC"))
    if (
        tz_name == "America/Edmonton"
        and date >= "2026-11-01"
        and stamp_dt - got_dt == timedelta(hours=1)
    ):
        print(
            f"warning: {summary} wall {local_hhmm} {date} {tz_name} -> {got}, "
            f"FIS DTSTART {stamp} still uses the old Mountain offset; keeping the wall clock"
        )
        return
    raise SystemExit(
        f"UTC mismatch {summary}: local {local_hhmm} {date} {tz_name} -> {got}, FIS DTSTART {stamp}"
    )


def local_date_from_utc(utc_stamp: str, tz_name: str) -> str:
    dt = datetime.strptime(utc_stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=ZoneInfo("UTC"))
    return dt.astimezone(ZoneInfo(tz_name)).date().isoformat()


def watch_for(sport: str, venue: str) -> str:
    if sport == "xc":
        return "US: YouTube & Ski & Snowboard World Cup (live)."
    if venue == "Sölden":
        return "US: Peacock (live). NBCSN delay Oct 25."
    if venue in US_ALPINE:
        return "US: Peacock (live). Outside TV on demand."
    return "US: Peacock (live). YouTube after 24h."


def pretty_xc(event: str) -> str:
    name = event.replace(" Qualification", "").replace(" Final", "")
    name = re.sub(r"(\d+(?:\.\d+)?)km", r"\1 km", name)
    if name.startswith("4×5 km") or name.startswith("4x5 km"):
        return "4×5 km Mixed Relay"
    return name


def parse_alpine(ev: dict[str, str]) -> dict | None:
    cancelled, replaces = calendar_flags(ev)
    if cancelled:
        return None
    desc = ev.get("DESCRIPTION", "")
    summary = ev.get("SUMMARY", "")
    if "Category: World Cup" not in desc:
        raise SystemExit(f"unexpected alpine category: {summary}")
    gender = GENDER[re.search(r"Gender:\s*(Women|Men|Mixed)", desc).group(1)]
    raw_event = re.search(r"Event:\s*(.+)", desc).group(1).split("\n")[0].strip()
    if raw_event not in ALPINE_NAME:
        raise SystemExit(f"unexpected alpine event {raw_event!r} in {summary}")
    location = ev["LOCATION"].strip()
    if location not in PLACES:
        raise SystemExit(f"unmapped alpine place {location!r}")
    venue, tz_name = PLACES[location]
    country = re.search(r"\(([A-Z]{3})\)", summary).group(1)
    run1 = re.search(r"Run 1 loc:\s*(\d{2}:\d{2})", desc)
    run2 = re.search(r"Run 2 loc:\s*(\d{2}:\d{2})", desc)
    stamp = ev["DTSTART"]
    if not run1:
        # A makeup row can land as a date only, with no local clock yet.
        if not re.fullmatch(r"\d{8}", stamp):
            raise SystemExit(f"alpine race missing run 1: {summary}")
        date = f"{stamp[0:4]}-{stamp[4:6]}-{stamp[6:8]}"
        starts = [None]
    else:
        date = local_date_from_utc(stamp, tz_name)
        starts = [to_utc(date, run1.group(1), tz_name)]
        if ALPINE_NAME[raw_event] in ("Giant Slalom", "Slalom"):
            if not run2:
                raise SystemExit(f"two-run race missing run 2: {summary}")
            starts.append(to_utc(date, run2.group(1), tz_name))
        elif run2:
            starts.append(to_utc(date, run2.group(1), tz_name))
        utc_matches(
            f"{venue} {raw_event} {gender}", run1.group(1), date, tz_name, starts[0], stamp
        )
    notes = []
    if desc.startswith("Night event") or "\nNight event" in desc or desc.startswith("Night"):
        notes.append("Night")
    if "Night event" in desc.split("Category:")[0]:
        if "Night" not in notes:
            notes.append("Night")
    if venue == "Sölden":
        notes.append("Opening")
    if venue == "Sun Valley":
        notes.append("Finals")
    if replaces:
        notes.append(replaces)
    race_id = ev["UID"].replace("AL", "")
    race = {
        "id": f"alpine-{race_id}",
        "sport": "alpine",
        "gender": gender,
        "discipline": ALPINE_NAME[raw_event],
        "venue": venue,
        "country": country,
        "date": date,
        "tz": tz_name,
        "starts": starts,
        "watch": watch_for("alpine", venue),
        "results": {"podium": []},
    }
    if notes:
        race["note"] = " · ".join(dict.fromkeys(notes))
    return race


def xc_when(ev: dict[str, str], tz_name: str) -> tuple[str, str | None]:
    """Venue date, and the UTC start when FIS has published one.

    `Run 1 loc` is venue-local, same as alpine. It has to match the UTC
    DTSTART. A date-only row has no clock yet and stays TBA. Sprint
    qualification is folded into the final later; this is one row's clock.
    """
    desc = ev.get("DESCRIPTION", "")
    summary = ev.get("SUMMARY", "")
    stamp = ev["DTSTART"]
    run1 = re.search(r"Run 1 loc:\s*(\d{2}:\d{2})", desc)
    if run1:
        if not re.fullmatch(r"\d{8}T\d{6}Z", stamp):
            raise SystemExit(f"timed xc missing a UTC start: {summary} ({stamp})")
        date = local_date_from_utc(stamp, tz_name)
        start = to_utc(date, run1.group(1), tz_name)
        utc_matches(summary, run1.group(1), date, tz_name, start, stamp)
        return date, start
    if not re.fullmatch(r"\d{8}", stamp):
        raise SystemExit(f"expected a date-only xc start, got {stamp} for {summary}")
    return f"{stamp[0:4]}-{stamp[4:6]}-{stamp[6:8]}", None


def parse_xc_rows(evs: list[dict[str, str]]) -> list[dict]:
    grouped: dict[tuple, dict] = {}
    for ev in evs:
        cancelled, replaces = calendar_flags(ev)
        if cancelled:
            continue
        desc = ev.get("DESCRIPTION", "")
        summary = ev.get("SUMMARY", "")
        if "Overall Standings" in summary or "Overall Standings" in desc:
            continue
        if "World Cup" not in desc:
            raise SystemExit(f"unexpected xc category: {summary}")
        gender = GENDER[re.search(r"Gender:\s*(Women|Men|Mixed)", desc).group(1)]
        raw_event = re.search(r"Event:\s*(.+)", desc).group(1).split("\n")[0].strip()
        location = ev["LOCATION"].strip()
        if location not in PLACES:
            raise SystemExit(f"unmapped xc place {location!r}")
        venue, tz_name = PLACES[location]
        country = re.search(r"\(([A-Z]{3})\)", summary).group(1)
        date, start = xc_when(ev, tz_name)
        base = raw_event.replace(" Qualification", "").replace(" Final", "")
        key = (date, location, gender, base)
        row = grouped.get(key)
        prefer = "Qualification" not in raw_event
        qual_uid = None if prefer else ev["UID"].replace("CC", "")
        if row is None or (prefer and not row["prefer"]):
            grouped[key] = {
                "prefer": prefer,
                "uid": ev["UID"].replace("CC", ""),
                "qual_uid": qual_uid or (row or {}).get("qual_uid"),
                "gender": gender,
                "discipline": pretty_xc(base),
                "venue": venue,
                "country": country,
                "date": date,
                "tz": tz_name,
                "start": start,
                "stage": "Stage World Cup" in desc,
                "mass_engadin": venue == "Engadin" and "Mass Start" in base,
                "replaces": replaces or (row or {}).get("replaces"),
            }
        else:
            if qual_uid:
                row["qual_uid"] = qual_uid
            if replaces and not row.get("replaces"):
                row["replaces"] = replaces
    races = []
    for row in grouped.values():
        notes = []
        if row["stage"]:
            notes.append("Tour de Ski")
        if row["mass_engadin"]:
            notes.append("St. Moritz–Surlej")
        if row.get("replaces"):
            notes.append(row["replaces"])
        race = {
            "id": f"xc-{row['uid']}",
            "sport": "xc",
            "gender": row["gender"],
            "discipline": row["discipline"],
            "venue": row["venue"],
            "country": row["country"],
            "date": row["date"],
            "tz": row["tz"],
            "starts": [row["start"]],
            "watch": watch_for("xc", row["venue"]),
            "results": {"podium": []},
        }
        if row.get("qual_uid"):
            race["qualId"] = row["qual_uid"]
        if notes:
            race["note"] = " · ".join(notes)
        races.append(race)
    return races


FREESKI_EVENT = {
    "Freeski Halfpipe": "Halfpipe",
    "Freeski Slopestyle": "Slopestyle",
    "Freeski Big Air": "Big Air",
}


def parse_freeski(ev: dict[str, str]) -> dict | None:
    """Halfpipe, slopestyle, and big air only. Qualification is its own FIS race."""
    cancelled, replaces = calendar_flags(ev)
    if cancelled:
        return None
    desc = ev.get("DESCRIPTION", "")
    summary = ev.get("SUMMARY", "")
    if "Category: World Cup" not in desc:
        return None
    found = re.search(r"Event:\s*(.+)", desc)
    if not found:
        return None
    raw_event = found.group(1).split("\n")[0].strip()
    qualification = raw_event.endswith(" Qualification")
    base = raw_event.replace(" Qualification", "")
    if base not in FREESKI_EVENT:
        return None
    gender = GENDER[re.search(r"Gender:\s*(Women|Men|Mixed)", desc).group(1)]
    location = ev["LOCATION"].strip()
    if location not in PLACES:
        raise SystemExit(f"unmapped freeski place {location!r}")
    venue, tz_name = PLACES[location]
    country = re.search(r"\(([A-Z]{3})\)", summary).group(1)
    run1 = re.search(r"Run 1 loc:\s*(\d{2}:\d{2})", desc)
    stamp = ev["DTSTART"]
    if run1:
        if "T" not in stamp:
            raise SystemExit(f"timed freeski missing a UTC start: {summary}")
        date = local_date_from_utc(stamp, tz_name)
        starts = [to_utc(date, run1.group(1), tz_name)]
        utc_matches(
            f"{venue} {raw_event} {gender}", run1.group(1), date, tz_name, starts[0], stamp
        )
    else:
        if not re.fullmatch(r"\d{8}", stamp):
            raise SystemExit(f"expected a date-only freeski start, got {stamp} for {summary}")
        date = f"{stamp[0:4]}-{stamp[4:6]}-{stamp[6:8]}"
        starts = [None]
    discipline = FREESKI_EVENT[base] + (" Qualification" if qualification else "")
    race = {
        "id": f"freeski-{ev['UID'].replace('FS', '')}",
        "sport": "freeski",
        "gender": gender,
        "discipline": discipline,
        "venue": venue,
        "country": country,
        "date": date,
        "tz": tz_name,
        "starts": starts,
        "watch": "",
        "results": {"podium": []},
    }
    if replaces:
        race["note"] = replaces
    return race


SECTOR = {"alpine": "AL", "xc": "CC", "freeski": "FS"}


def fetch_codex(race_id: str) -> int:
    sport, number = race_id.split("-", 1)
    sector = SECTOR.get(sport)
    if not sector or not number.isdigit():
        raise SystemExit(f"no codex lookup for {race_id}")
    url = (
        "https://www.fis-ski.com/DB/general/results.html"
        f"?sectorcode={sector}&raceid={number}"
    )
    match = re.search(r'"competitionCodex"\s*:\s*(\d+)', fetch(url))
    if not match:
        raise SystemExit(f"no codex for {race_id}")
    codex = int(match.group(1))
    if not 0 <= codex <= 9999:
        raise SystemExit(f"codex out of range for {race_id}: {codex}")
    return codex


def narvik(existing: list[dict] | None = None) -> list[dict]:
    """Women's 12–13 Mar 2027 speed races until FIS names a venue.

    The calendar PDF listed them as Narvik, venue TBC. Once the feed has
    a women's downhill on 12 Mar and a women's super-G on 13 Mar, those
    rows replace the placeholders.
    """
    covered = {
        (race.get("date"), race.get("discipline"))
        for race in existing or []
        if race.get("sport") == "alpine" and race.get("gender") == "women"
    }
    races = []
    for date, discipline, slug in (
        ("2027-03-12", "Downhill", "dh"),
        ("2027-03-13", "Super-G", "sg"),
    ):
        if (date, discipline) in covered:
            continue
        races.append(
            {
                "id": f"alpine-narvik-2027{date[5:7]}{date[8:10]}-{slug}",
                "sport": "alpine",
                "gender": "women",
                "discipline": discipline,
                "venue": "Narvik",
                "country": "NOR",
                "date": date,
                "tz": "Europe/Oslo",
                "starts": [None],
                "watch": watch_for("alpine", "Narvik"),
                "results": {"podium": []},
                "note": "Venue TBC",
            }
        )
    return races


def previous_races() -> list[dict]:
    """Races already in races.json. A missing or broken file starts from empty."""
    if not OUT.exists():
        return []
    try:
        old = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    races = old.get("races", [])
    if not isinstance(races, list):
        return []
    return [race for race in races if isinstance(race, dict) and race.get("id")]


def stored_results(race: dict) -> dict | None:
    """Podiums and any other stored result fields. An empty podium is not one."""
    results = race.get("results")
    if not isinstance(results, dict):
        return None
    podium = results.get("podium")
    has_podium = isinstance(podium, list) and len(podium) > 0
    if has_podium or any(key != "podium" for key in results):
        return results
    return None


def remembered(old: list[dict] | None = None) -> tuple[dict[str, int], dict[str, dict], dict[str, int]]:
    """Keep codex, qualification codex, and stored results. A rebuild does not refetch them."""
    if old is None:
        old = previous_races()
    codex: dict[str, int] = {}
    results: dict[str, dict] = {}
    qual: dict[str, int] = {}
    for race in old:
        number = race.get("codex")
        if isinstance(number, int) and 0 <= number <= 9999:
            codex[race["id"]] = number
        qual_number = race.get("qualCodex")
        if isinstance(qual_number, int) and 0 <= qual_number <= 9999:
            qual[race["id"]] = qual_number
        stored = stored_results(race)
        if stored is not None:
            results[race["id"]] = stored
    return codex, results, qual


def keep_results(races: list[dict], previous: list[dict]) -> list[dict]:
    """A race that left the feed but already has results stays, results and all."""
    seen = {race["id"] for race in races}
    kept = list(races)
    for old in previous:
        if old["id"] in seen:
            continue
        if stored_results(old) is None:
            continue
        kept.append(old)
        print(f"kept {old['id']} with results after it left the calendar")
    return kept


def with_memory(race: dict, codex: dict[str, int], results: dict[str, dict], qual: dict[str, int]) -> dict:
    out: dict = {}
    for key, value in race.items():
        out[key] = value
        if key == "id" and race["id"] in codex:
            out["codex"] = codex[race["id"]]
    if race["id"] in qual:
        out["qualCodex"] = qual[race["id"]]
    if race["id"] in results:
        out["results"] = results[race["id"]]
    return out


def sort_key(race: dict) -> tuple:
    gender_order = {"women": 0, "men": 1, "mixed": 2}
    first = next((s for s in race["starts"] if s), "9999")
    return (race["date"], first, gender_order[race["gender"]], race["sport"], race["discipline"], race["id"])


def needs_codex(race_id: str) -> bool:
    sport, number = race_id.split("-", 1)
    return sport in SECTOR and number.isdigit()


def main() -> None:
    previous = previous_races()
    alpine_events = events(fetch(ICAL["alpine"]))
    xc_events = events(fetch(ICAL["xc"]))
    freeski_events = events(fetch(ICAL["freeski"]))
    for label, feed in (("alpine", alpine_events), ("xc", xc_events), ("freeski", freeski_events)):
        skipped = [ev.get("UID", "") for ev in feed if calendar_flags(ev)[0]]
        if skipped:
            print(f"skipped cancelled {label}: {', '.join(skipped)}")
    alpine = [race for race in (parse_alpine(ev) for ev in alpine_events) if race]
    xc = parse_xc_rows(xc_events)
    freeski = [race for race in (parse_freeski(ev) for ev in freeski_events) if race]
    codex, stored, qual = remembered(previous)
    built = alpine + xc + freeski
    built += narvik(built)
    missing = [race["id"] for race in built if needs_codex(race["id"]) and race["id"] not in codex]
    if missing:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = {pool.submit(fetch_codex, race_id): race_id for race_id in missing}
            for future in as_completed(futures):
                codex[futures[future]] = future.result()
    races = [with_memory(race, codex, stored, qual) for race in built]
    for race in races:
        previous_results = stored.get(race["id"])
        if previous_results is not None and race.get("results") != previous_results:
            raise SystemExit(f"stored results were dropped for {race['id']}")
    run_time_checks(races)
    if previous and len(built) < int(len(previous) * 0.85):
        raise SystemExit(
            f"calendar shrank from {len(previous)} to {len(built)}; refusing to overwrite"
        )
    races = keep_results(races, previous)
    races.sort(key=sort_key)
    ids = [r["id"] for r in races]
    if len(ids) != len(set(ids)):
        raise SystemExit("duplicate race ids")

    def count(sport, gender=None):
        return sum(1 for r in races if r["sport"] == sport and (gender is None or r["gender"] == gender))

    men = count("alpine", "men")
    women = count("alpine", "women")
    # The published season plan was 43 men and 40 women. Cancellations and
    # makeup races move those totals, so an exact match would stop the daily
    # refresh. The floor only rejects a truncated feed.
    if men < 35 or women < 30 or count("xc") < 45 or len(built) < 150:
        raise SystemExit(
            f"calendar too small alpine men={men} women={women} xc={count('xc')} built={len(built)}"
        )

    by_disc: dict[tuple, int] = {}
    for r in races:
        if r["sport"] != "alpine":
            continue
        by_disc[(r["gender"], r["discipline"])] = by_disc.get((r["gender"], r["discipline"]), 0) + 1
    print(f"alpine disciplines {by_disc}")

    freeski_rows = [r for r in races if r["sport"] == "freeski"]
    # Halfpipe, slopestyle, and big air were 52 rows. A later cancellation
    # should still publish. The floor rejects a truncated freeski feed.
    if len(freeski_rows) < 40:
        raise SystemExit(f"freeski count {len(freeski_rows)}, below the safe floor")
    fs_disc: dict[tuple, int] = {}
    fs_codex: set[int] = set()
    timed = 0
    for race in freeski_rows:
        fs_disc[(race["gender"], race["discipline"])] = fs_disc.get((race["gender"], race["discipline"]), 0) + 1
        if not isinstance(race.get("codex"), int):
            raise SystemExit(f"freeski missing codex: {race['id']}")
        if race["codex"] in fs_codex:
            raise SystemExit(f"duplicate freeski codex {race['codex']}")
        fs_codex.add(race["codex"])
        if any(race["starts"]):
            timed += 1
    print(f"freeski disciplines {fs_disc} timed={timed}")

    tba = [r for r in races if any(s is None for s in r["starts"])]
    payload = {
        "season": "2026/27",
        "sources": {
            "alpineCalendar": "https://www.fis-ski.com/alpine-skiing/documents",
            "alpineCalendarPdfWomen": "https://assets.fis-ski.com/f/252177/x/fbd04e5924/2627women_17-07-2026.pdf",
            "alpineCalendarPdfMen": "https://assets.fis-ski.com/f/252177/x/dbc6f072ae/2627men_13-01-2026.pdf",
            "xcCalendar": "https://www.fis-ski.com/cross-country/documents",
            "xcCalendarPdf": "https://assets.fis-ski.com/f/252177/x/d9032a8e11/draft_formats_wc_calendar_cc_2026-27.pdf",
            "freeskiCalendar": "https://www.fis-ski.com/DB/freestyle-freeski/freeski/calendar-results.html?sectorcode=FS&seasoncode=2027&categorycode=WC&disciplinecode=HP,SS,BA&seasonmonth=X-2027",
            "times": "FIS database iCal, season 2027, category WC, sectors AL, CC, and FS",
            "live": (
                "FIS live timing. Alpine: https://live.fis-ski.com/lv-al{codex}.htm. "
                "Cross-country: https://live.fis-ski.com/cc-{codex}/results-pda.htm. "
                "Freeski: https://live.fis-ski.com/lv-fss{codex}.htm. "
                "Codex is competitionCodex on the FIS results page."
            ),
        },
        "races": races,
    }
    OUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT} races={len(races)}")
    print(f"alpine men={men} women={women} xc={count('xc')} mixed={count('xc','mixed')} freeski={count('freeski')}")
    print(f"tba={len(tba)} range={races[0]['date']}..{races[-1]['date']}")
    solden = [r for r in races if r["venue"] == "Sölden"]
    for r in solden:
        print(r["gender"], r["starts"], r["date"])


if __name__ == "__main__":
    try:
        main()
    except urllib.error.URLError as exc:
        sys.exit(f"FIS download failed: {exc}")
