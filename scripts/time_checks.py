"""Start-time overrides and automatic checks for the World Cup calendar.

FIS iCal clocks are venue-local. A 12-hour typo still converts cleanly to UTC,
so the rebuild needs a second look: a manual override file, paired-gender
sprints, implausible local hours, and an independent published schedule.
Each override records the exact FIS clock it corrects (`fis_local`). It
applies only while the feed still shows that value; any other FIS time
skips the override so a later reschedule stays automatic.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
OVERRIDES_PATH = Path(__file__).resolve().parent / "time_overrides.json"

CET = ZoneInfo("Europe/Berlin")
SECOND_SOURCE_MINUTES = 30
EARLIEST_LOCAL = (7, 0)
LATEST_LOCAL = (22, 30)
SPRINT_STAGGER_MINUTES = 90
TWELVE_HOURS = timedelta(hours=12)
TWELVE_HOUR_SLACK = timedelta(minutes=5)

SNOW_XC = "https://www.snow-online.com/skimag/cross-country-world-cup-calendar-dates-venues.htm"
SNOW_ALPINE = "https://www.snow-online.com/skimag/alpine-skiing-world-cup-dates-calendar-schedule-venues.htm"
WIKI_TDS = "https://en.wikipedia.org/w/api.php?action=parse&page=2027_Tour_de_Ski&prop=wikitext&format=json"
WIKI_XC = "https://en.wikipedia.org/w/api.php?action=parse&page=2026%E2%80%9327_FIS_Cross-Country_World_Cup&prop=wikitext&format=json"
WIKI_ALPINE = "https://en.wikipedia.org/w/api.php?action=parse&page=2026%E2%80%9327_FIS_Alpine_Ski_World_Cup&prop=wikitext&format=json"

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/json",
}
WIKI_HEADERS = {
    "User-Agent": "ski-calendar-check/1.0 (https://github.com/brokkssmidja/ski; start-time cross-check)",
    "Accept": "application/json",
}

VENUE_ALIASES = {
    "solden": "Sölden",
    "sölden": "Sölden",
    "soelden": "Sölden",
    "val d'isere": "Val d'Isère",
    "val d'isère": "Val d'Isère",
    "val disere": "Val d'Isère",
    "groden": "Val Gardena",
    "gröden": "Val Gardena",
    "val gardena": "Val Gardena",
    "val gardena-groeden sudtirol": "Val Gardena",
    "madonna": "Madonna di Campiglio",
    "madonna di campiglio": "Madonna di Campiglio",
    "garmisch": "Garmisch-Partenkirchen",
    "garmisch-partenkirchen": "Garmisch-Partenkirchen",
    "jasna": "Jasná",
    "jasná": "Jasná",
    "are": "Åre",
    "åre": "Åre",
    "kitzbuhel": "Kitzbühel",
    "kitzbühel": "Kitzbühel",
    "kitzbuehel": "Kitzbühel",
    "cortina": "Cortina d'Ampezzo",
    "cortina d'ampezzo": "Cortina d'Ampezzo",
    "tremblant": "Tremblant",
    "mont tremblant": "Tremblant",
    "copper mountain": "Copper Mountain",
    "st. moritz": "St. Moritz",
    "st moritz": "St. Moritz",
    "toblach": "Toblach",
    "toblach/dobbiaco": "Toblach",
    "dobbiaco": "Toblach",
}

DISCIPLINE_ALIASES = {
    "giant slalom": "Giant Slalom",
    "gs": "Giant Slalom",
    "slalom": "Slalom",
    "sl": "Slalom",
    "downhill": "Downhill",
    "dh": "Downhill",
    "super-g": "Super-G",
    "super g": "Super-G",
    "sg": "Super-G",
    "super combined": "Super Combined",
}


def fetch_url(url: str) -> str:
    headers = WIKI_HEADERS if "wikipedia.org" in url else BROWSER_HEADERS
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read().decode("utf-8", "replace")


def load_overrides(path: Path | None = None) -> dict[str, dict]:
    target = path or OVERRIDES_PATH
    if not target.exists():
        return {}
    raw = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise SystemExit(f"{target} must be an object keyed by race id")
    out: dict[str, dict] = {}
    for key, value in raw.items():
        if str(key).startswith("_"):
            continue
        if not isinstance(value, dict):
            raise SystemExit(f"override {key} must be an object")
        local = value.get("local")
        if not local:
            raise SystemExit(f"override {key} missing local time")
        if not value.get("fis_local"):
            raise SystemExit(f"override {key} missing fis_local")
        if not value.get("source") or not value.get("note"):
            raise SystemExit(f"override {key} needs source and note")
        _local_list(local)
        _local_list(value["fis_local"])
        out[str(key)] = value
    return out


def _local_list(value) -> list[str]:
    if isinstance(value, list):
        items = value
    else:
        items = [value]
    out = []
    for item in items:
        text = str(item).strip()
        if not re.fullmatch(r"\d{2}:\d{2}", text):
            raise SystemExit(f"override local time must be HH:MM, got {text!r}")
        out.append(text)
    return out


def to_utc(local_date: str, hhmm: str, tz_name: str) -> str:
    hour, minute = map(int, hhmm.split(":"))
    year, month, day = map(int, local_date.split("-"))
    local = datetime(year, month, day, hour, minute, tzinfo=ZoneInfo(tz_name))
    return local.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")


def _fis_local_clocks(race: dict) -> list[str]:
    """Venue-local HH:MM clocks currently stored from the FIS feed."""
    return [hhmm(clock) for clock in local_clocks(race)]


def apply_overrides(races: list[dict], overrides: dict[str, dict] | None = None) -> list[str]:
    """Replace FIS clocks with the override file. Returns the ids that changed.

    An override applies only while FIS still shows the exact `fis_local`
    value it was written to correct. Any other feed time is left in place
    and logged as stale, so a later reschedule is not overwritten.
    """
    if overrides is None:
        overrides = load_overrides()
    applied = []
    by_id = {race["id"]: race for race in races}
    for race_id, spec in overrides.items():
        race = by_id.get(race_id)
        if race is None:
            print(f"time override: {race_id} is not on the calendar")
            continue
        expected = _local_list(spec["fis_local"])
        current = _fis_local_clocks(race)
        if current != expected:
            shown = ", ".join(current) if current else "TBA"
            wanted = ", ".join(expected)
            print(
                f"time override: {race_id} is stale and was skipped; "
                f"FIS now {shown}, override expected {wanted}"
            )
            continue
        date = spec.get("date") or race["date"]
        tz_name = spec.get("tz") or race["tz"]
        locals_ = _local_list(spec["local"])
        starts = [to_utc(date, clock, tz_name) for clock in locals_]
        if len(race.get("starts") or []) > len(starts):
            starts.extend(race["starts"][len(starts):])
        changed = race.get("starts") != starts or race.get("date") != date or race.get("tz") != tz_name
        race["date"] = date
        race["tz"] = tz_name
        race["starts"] = starts
        race["_override"] = True
        applied.append(race_id)
        local_label = ", ".join(locals_)
        print(
            f"time override: {race_id} -> {local_label} {tz_name} on {date}"
            + (" (updated)" if changed else " (already set)")
        )
    return applied


def local_clocks(race: dict) -> list[datetime]:
    tz = ZoneInfo(race["tz"])
    out = []
    for stamp in race.get("starts") or []:
        if not stamp:
            continue
        utc = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=ZoneInfo("UTC"))
        out.append(utc.astimezone(tz))
    return out


def cet_clocks(race: dict) -> list[datetime]:
    out = []
    for stamp in race.get("starts") or []:
        if not stamp:
            continue
        utc = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=ZoneInfo("UTC"))
        out.append(utc.astimezone(CET))
    return out


def hhmm(dt: datetime) -> str:
    return dt.strftime("%H:%M")


def is_sprint(race: dict) -> bool:
    return race.get("sport") == "xc" and "sprint" in str(race.get("discipline") or "").lower()


def _minutes(dt: datetime) -> int:
    return dt.hour * 60 + dt.minute


def check_implausible_hours(races: list[dict]) -> list[dict]:
    flags = []
    earliest = EARLIEST_LOCAL[0] * 60 + EARLIEST_LOCAL[1]
    latest = LATEST_LOCAL[0] * 60 + LATEST_LOCAL[1]
    for race in races:
        if race.get("_override"):
            continue
        for index, local in enumerate(local_clocks(race)):
            minutes = _minutes(local)
            if minutes < earliest or minutes > latest:
                flags.append({
                    "id": race["id"],
                    "flag": "implausible-hour",
                    "fisLocal": hhmm(local),
                    "run": index + 1,
                    "detail": f"FIS {hhmm(local)} {race['tz']}",
                })
    return flags


def _pair_key(race: dict) -> tuple:
    return (race.get("sport"), race.get("date"), race.get("venue"), race.get("discipline"))


def check_paired_genders(races: list[dict]) -> list[dict]:
    groups: dict[tuple, dict[str, dict]] = {}
    for race in races:
        if race.get("gender") not in ("men", "women"):
            continue
        if not any(race.get("starts") or []):
            continue
        groups.setdefault(_pair_key(race), {})[race["gender"]] = race
    flags = []
    for pair in groups.values():
        women = pair.get("women")
        men = pair.get("men")
        if not women or not men:
            continue
        if women.get("_override") and men.get("_override"):
            continue
        w_clocks = cet_clocks(women)
        m_clocks = cet_clocks(men)
        if not w_clocks or not m_clocks:
            continue
        delta = abs(w_clocks[0] - m_clocks[0])
        twelve = abs(delta - TWELVE_HOURS) <= TWELVE_HOUR_SLACK
        sprint_gap = is_sprint(women) and is_sprint(men) and delta >= timedelta(hours=2)
        if not twelve and not sprint_gap:
            continue
        reason = "paired-12h" if twelve else "paired-sprint"
        for race, other, mine, theirs in (
            (women, men, w_clocks[0], m_clocks[0]),
            (men, women, m_clocks[0], w_clocks[0]),
        ):
            if race.get("_override"):
                continue
            flags.append({
                "id": race["id"],
                "flag": reason,
                "fisLocal": hhmm(local_clocks(race)[0]),
                "otherLocal": hhmm(local_clocks(other)[0]),
                "detail": (
                    f"FIS {hhmm(local_clocks(race)[0])} · "
                    f"{other['gender']} {hhmm(local_clocks(other)[0])}"
                ),
            })
    return flags


class _TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables: list[list[list[str]]] = []
        self.headings: list[str] = []
        self._table = None
        self._row = None
        self._cell = None
        self._capture = False
        self._heading = None
        self._heading_text: list[str] = []
        self._pending_heading = ""

    def handle_starttag(self, tag, attrs):
        if tag in ("h1", "h2", "h3"):
            self._heading = tag
            self._heading_text = []
        elif tag == "table":
            self._table = []
            self.tables.append(self._table)
            self.headings.append(self._pending_heading)
        elif tag == "tr" and self._table is not None:
            self._row = []
            self._table.append(self._row)
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []
            self._row.append(self._cell)
            self._capture = True
        elif tag == "br" and self._capture and self._cell is not None:
            self._cell.append(" ")

    def handle_endtag(self, tag):
        if tag in ("h1", "h2", "h3") and self._heading == tag:
            self._pending_heading = " ".join("".join(self._heading_text).split())
            self._heading = None
        elif tag in ("td", "th"):
            if self._cell is not None:
                text = " ".join("".join(self._cell).split())
                self._cell[:] = [text]
            self._capture = False
            self._cell = None
        elif tag == "tr":
            self._row = None
        elif tag == "table":
            self._table = None

    def handle_data(self, data):
        if self._heading:
            self._heading_text.append(data)
        if self._capture and self._cell is not None:
            self._cell.append(data)


def parse_html_tables(html: str) -> list[tuple[str, list[list[str]]]]:
    parser = _TableParser()
    parser.feed(html)
    out = []
    for heading, table in zip(parser.headings, parser.tables):
        rows = []
        for raw in table:
            cells = []
            for cell in raw:
                cells.append(cell[0] if cell else "")
            if any(cells):
                rows.append(cells)
        if rows:
            out.append((heading, rows))
    return out


def _norm_venue(text: str) -> str:
    cleaned = re.sub(r"\([^)]*\)", " ", text)
    cleaned = re.sub(
        r"(?i)tour de ski|world championships|world cup finals|replacement for [^|]+|new!",
        " ",
        cleaned,
    )
    cleaned = " ".join(cleaned.replace("'", "'").split()).strip(" -")
    key = cleaned.lower()
    return VENUE_ALIASES.get(key, cleaned)


def _norm_discipline(text: str) -> str:
    cleaned = re.sub(r"(?i)results|cancellation info|new!", " ", text)
    cleaned = " ".join(cleaned.split())
    return DISCIPLINE_ALIASES.get(cleaned.lower(), cleaned)


def _parse_alpine_date(text: str) -> str | None:
    text = text.strip()
    for fmt in ("%d %b %Y", "%d %B %Y"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _parse_xc_dates(text: str) -> list[str]:
    found = re.findall(r"(\d{2})\.(\d{2})\.(\d{4})", text)
    return [f"{year}-{month}-{day}" for day, month, year in found]


def _times_in(text: str) -> list[str]:
    return re.findall(r"\b(\d{1,2}:\d{2})\b", text)


def parse_alpine_schedule(html: str) -> list[dict]:
    rows = []
    for heading, table in parse_html_tables(html):
        gender = None
        head = heading.lower()
        if "women" in head:
            gender = "women"
        elif "men" in head:
            gender = "men"
        if not table or table[0][:1] != ["Date"]:
            continue
        if gender is None:
            # First calendar on the English page is men, the second is women.
            gender = "men" if not any(r.get("gender") == "men" for r in rows) else "women"
        for cells in table[1:]:
            if len(cells) < 4:
                continue
            date = _parse_alpine_date(cells[0])
            if not date:
                continue
            if re.search(r"(?i)cancel", cells[3] or "") or re.search(r"(?i)cancel", cells[2] or ""):
                continue
            times = _times_in(cells[3])
            if not times:
                continue
            discipline = _norm_discipline(cells[2])
            if discipline not in ("Downhill", "Super-G", "Giant Slalom", "Slalom"):
                continue
            rows.append({
                "sport": "alpine",
                "gender": gender,
                "date": date,
                "venue": _norm_venue(cells[1]),
                "discipline": discipline,
                "times": [t.zfill(5) if len(t) == 4 else t for t in times],
                "kind": "runs",
            })
    return rows


def _xc_kind(distance: str) -> str:
    text = distance.lower()
    if "sprint" in text:
        return "sprint"
    if "mixed" in text:
        return "mixed"
    return "distance"


def parse_xc_schedule(html: str) -> list[dict]:
    rows = []
    for _heading, table in parse_html_tables(html):
        if not table or "Start" not in table[0][-1:]:
            if not table or table[0][:1] != ["Date"]:
                continue
        for cells in table[1:]:
            if len(cells) < 4:
                continue
            dates = _parse_xc_dates(cells[0])
            if not dates:
                continue
            venue_raw = cells[1]
            if re.search(r"(?i)world championships", venue_raw):
                continue
            start = cells[3]
            kind = _xc_kind(cells[2])
            women = re.search(r"Women\s+(\d{1,2}:\d{2})", start)
            men = re.search(r"Men\s+(\d{1,2}:\d{2})", start)
            times = _times_in(start)
            venue = _norm_venue(venue_raw)
            if women or men:
                # A two-day cell is men on the first date and women on the second,
                # as with the Oslo 50 km. A one-day cell keeps that date for both.
                men_date = dates[0]
                women_date = dates[-1] if len(dates) > 1 else dates[0]
                if women:
                    rows.append({
                        "sport": "xc", "gender": "women", "date": women_date, "venue": venue,
                        "kind": kind, "times": [women.group(1)], "distance": cells[2],
                    })
                if men:
                    rows.append({
                        "sport": "xc", "gender": "men", "date": men_date, "venue": venue,
                        "kind": kind, "times": [men.group(1)], "distance": cells[2],
                    })
                continue
            if kind == "mixed" and times:
                rows.append({
                    "sport": "xc", "gender": "mixed", "date": dates[0], "venue": venue,
                    "kind": kind, "times": [times[0]], "distance": cells[2],
                })
                continue
            if kind == "sprint" and times:
                finals = times[-1]
                for gender in ("women", "men"):
                    rows.append({
                        "sport": "xc", "gender": gender, "date": dates[0], "venue": venue,
                        "kind": "sprint-shared", "times": [finals], "listed": times,
                        "distance": cells[2],
                    })
    return rows


def parse_wiki_tds(wikitext: str) -> list[dict]:
    rows = []
    last_venue = ""
    for line in wikitext.splitlines():
        if "January 2027" not in line or "||" not in line:
            continue
        parts = [p.strip() for p in line.split("||")]
        date = None
        date_at = None
        for index, part in enumerate(parts):
            found = re.search(r"(\d{1,2} January 2027)", part)
            if found:
                date = datetime.strptime(found.group(1), "%d %B %Y").date().isoformat()
                date_at = index
                break
        if not date or date_at is None or len(parts) < date_at + 5:
            continue
        venue_part = parts[date_at - 1] if date_at else ""
        venue_part = re.sub(r"\{\{[^}]+\}\}", " ", venue_part)
        venue_part = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", venue_part)
        venue_part = re.sub(r"(?i)rowspan=\d+\s*", " ", venue_part)
        venue_part = re.sub(r'(?i)align="[^"]*"\|?', " ", venue_part)
        venue = _norm_venue(venue_part) if venue_part.strip() else last_venue
        if not venue or venue.startswith("|") or re.fullmatch(r"\d+", venue):
            venue = last_venue
        if venue:
            last_venue = venue
        women = _times_in(parts[-2])
        men = _times_in(parts[-1])
        event = parts[date_at + 1].lower() if date_at + 1 < len(parts) else ""
        kind = "sprint" if "sprint" in event else "distance"
        if women and venue:
            rows.append({
                "sport": "xc", "gender": "women", "date": date,
                "venue": venue, "kind": kind, "times": women[:1],
            })
        if men and venue:
            rows.append({
                "sport": "xc", "gender": "men", "date": date,
                "venue": venue, "kind": kind, "times": men[:1],
            })
    return rows


def wiki_has_start_times(wikitext: str) -> bool:
    return bool(re.search(r"(?i)start time", wikitext)) and bool(_times_in(wikitext))


def _race_kind(race: dict) -> str:
    if race.get("sport") == "alpine":
        return "runs"
    if race.get("gender") == "mixed":
        return "mixed"
    if is_sprint(race):
        return "sprint"
    return "distance"


def _same_distance(race: dict, row: dict) -> bool:
    if race.get("sport") == "alpine":
        return race.get("discipline") == row.get("discipline")
    kind = _race_kind(race)
    row_kind = row.get("kind")
    if kind == "sprint":
        return row_kind in ("sprint", "sprint-shared")
    if kind == "mixed":
        return row_kind == "mixed"
    disc = str(race.get("discipline") or "").lower()
    dist = str(row.get("distance") or "").lower()
    km = re.search(r"(\d+(?:\.\d+)?)\s*km", disc)
    if km and km.group(1) not in dist.replace(",", "."):
        # 4x5 relay already handled as mixed. Distance number should appear.
        if row_kind != "mixed":
            return False
    if "skiathlon" in disc:
        return "skiathlon" in dist
    if "pursuit" in disc:
        return "pursuit" in dist
    if "interval" in disc:
        return "classic" in dist or "free" in dist or "km" in dist
    return True


def match_source_row(race: dict, rows: list[dict]) -> dict | None:
    venue = race.get("venue")
    date = race.get("date")
    gender = race.get("gender")
    candidates = [
        row for row in rows
        if row.get("date") == date
        and row.get("gender") == gender
        and (row.get("venue") in (venue, None) or _norm_venue(str(row.get("venue"))) == venue)
        and _same_distance(race, row)
    ]
    if race.get("sport") == "alpine":
        candidates = [row for row in candidates if row.get("discipline") == race.get("discipline")]
    return candidates[0] if candidates else None


def _delta_minutes(fis: datetime, listed_hhmm: str, date: str) -> int:
    hour, minute = map(int, listed_hhmm.split(":"))
    year, month, day = map(int, date.split("-"))
    listed = datetime(year, month, day, hour, minute, tzinfo=CET)
    return int(abs((fis - listed).total_seconds()) // 60)


def compare_race_to_row(race: dict, row: dict, pair: dict | None = None) -> dict | None:
    fis_clocks = cet_clocks(race)
    listed = row.get("times") or []
    if not fis_clocks or not listed:
        return None
    if race.get("sport") == "alpine":
        worst = 0
        detail_fis = []
        detail_src = []
        for index, clock in enumerate(fis_clocks):
            if index >= len(listed):
                break
            delta = _delta_minutes(clock, listed[index], race["date"])
            worst = max(worst, delta)
            detail_fis.append(hhmm(clock))
            detail_src.append(listed[index])
        if worst >= SECOND_SOURCE_MINUTES:
            return {
                "id": race["id"],
                "flag": "second-source",
                "fisLocal": hhmm(local_clocks(race)[0]),
                "otherLocal": listed[0],
                "detail": f"FIS {', '.join(detail_fis)} CET · other {', '.join(detail_src)} CET",
                "deltaMinutes": worst,
            }
        return None
    delta = _delta_minutes(fis_clocks[0], listed[0], race["date"])
    if delta < SECOND_SOURCE_MINUTES:
        return None
    if row.get("kind") == "sprint-shared" and pair is not None:
        pair_clocks = cet_clocks(pair)
        if pair_clocks:
            pair_delta = _delta_minutes(pair_clocks[0], listed[0], pair["date"])
            if pair_delta < SECOND_SOURCE_MINUTES and delta < SPRINT_STAGGER_MINUTES:
                return None
    return {
        "id": race["id"],
        "flag": "second-source",
        "fisLocal": hhmm(local_clocks(race)[0]),
        "otherLocal": listed[0],
        "detail": f"FIS {hhmm(fis_clocks[0])} CET · other {listed[0]} CET",
        "deltaMinutes": delta,
    }


def load_second_source(fetch=fetch_url) -> tuple[list[dict], dict]:
    """Independent CET schedules. A failed fetch is logged and skipped."""
    report = {
        "snowAlpine": False,
        "snowXc": False,
        "wikiTds": False,
        "wikiXcTimes": False,
        "wikiAlpineTimes": False,
        "errors": [],
    }
    rows: list[dict] = []
    try:
        html = fetch(SNOW_ALPINE)
        parsed = parse_alpine_schedule(html)
        if not parsed:
            raise ValueError("no alpine rows")
        rows.extend(parsed)
        report["snowAlpine"] = True
        print(f"second source: snow-online alpine rows={len(parsed)}")
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        report["errors"].append(f"snow-online alpine: {exc}")
        print(f"second source: snow-online alpine unavailable ({exc})")
    try:
        html = fetch(SNOW_XC)
        parsed = parse_xc_schedule(html)
        if not parsed:
            raise ValueError("no xc rows")
        rows.extend(parsed)
        report["snowXc"] = True
        print(f"second source: snow-online xc rows={len(parsed)}")
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        report["errors"].append(f"snow-online xc: {exc}")
        print(f"second source: snow-online xc unavailable ({exc})")
    try:
        payload = json.loads(fetch(WIKI_TDS))
        wikitext = payload.get("parse", {}).get("wikitext", {})
        if isinstance(wikitext, dict):
            wikitext = wikitext.get("*", "")
        parsed = parse_wiki_tds(wikitext)
        if parsed:
            report["wikiTds"] = True
            print(f"second source: wikipedia tour de ski rows={len(parsed)}")
            # snow-online is preferred when both exist; keep wiki rows as fallback.
            if not report["snowXc"]:
                rows.extend(parsed)
        else:
            print("second source: wikipedia tour de ski had no start times")
    except (urllib.error.URLError, TimeoutError, ValueError, OSError, json.JSONDecodeError) as exc:
        report["errors"].append(f"wikipedia tour de ski: {exc}")
        print(f"second source: wikipedia tour de ski unavailable ({exc})")
    for label, url, key in (
        ("wikipedia xc", WIKI_XC, "wikiXcTimes"),
        ("wikipedia alpine", WIKI_ALPINE, "wikiAlpineTimes"),
    ):
        try:
            payload = json.loads(fetch(url))
            wikitext = payload.get("parse", {}).get("wikitext", {})
            if isinstance(wikitext, dict):
                wikitext = wikitext.get("*", "")
            if wiki_has_start_times(wikitext):
                report[key] = True
                print(f"second source: {label} includes start times")
            else:
                print(f"second source: {label} has no start-time column")
        except (urllib.error.URLError, TimeoutError, ValueError, OSError, json.JSONDecodeError) as exc:
            report["errors"].append(f"{label}: {exc}")
            print(f"second source: {label} unavailable ({exc})")
    return rows, report


def check_second_source(races: list[dict], rows: list[dict]) -> tuple[list[dict], int]:
    flags = []
    covered = 0
    by_pair = {}
    for race in races:
        if race.get("gender") in ("men", "women"):
            by_pair.setdefault(_pair_key(race), {})[race["gender"]] = race
    for race in races:
        if race.get("_override"):
            row = match_source_row(race, rows)
            if row:
                covered += 1
            continue
        if not any(race.get("starts") or []):
            continue
        row = match_source_row(race, rows)
        if not row:
            continue
        covered += 1
        pair = None
        if race.get("gender") in ("men", "women"):
            other = "men" if race["gender"] == "women" else "women"
            pair = by_pair.get(_pair_key(race), {}).get(other)
        flag = compare_race_to_row(race, row, pair)
        if flag:
            flags.append(flag)
    return flags, covered


def attach_flags(races: list[dict], flags: list[dict]) -> None:
    by_id: dict[str, list[dict]] = {}
    for flag in flags:
        by_id.setdefault(flag["id"], []).append(flag)
    for race in races:
        race.pop("timeCheck", None)
        if race.get("_override"):
            continue
        items = by_id.get(race["id"])
        if not items:
            continue
        kinds = []
        for item in items:
            if item["flag"] not in kinds:
                kinds.append(item["flag"])
        detail = " · ".join(dict.fromkeys(item["detail"] for item in items if item.get("detail")))
        race["timeCheck"] = {
            "unconfirmed": True,
            "flags": kinds,
            "detail": detail,
        }


def strip_build_marks(races: list[dict]) -> None:
    for race in races:
        race.pop("_override", None)


def run_time_checks(races: list[dict], fetch=fetch_url, overrides: dict[str, dict] | None = None) -> dict:
    applied = apply_overrides(races, overrides)
    flags = []
    flags.extend(check_implausible_hours(races))
    flags.extend(check_paired_genders(races))
    rows, source_report = load_second_source(fetch)
    source_flags, covered = check_second_source(races, rows)
    flags.extend(source_flags)
    attach_flags(races, flags)
    flagged_ids = sorted({flag["id"] for flag in flags if not next((r for r in races if r["id"] == flag["id"] and r.get("_override")), None)})
    print(
        f"time checks: overrides={len(applied)} flags={len(flagged_ids)} "
        f"second-source covered={covered} flagged={len({f['id'] for f in source_flags})}"
    )
    for flag in flags:
        race = next((item for item in races if item["id"] == flag["id"]), None)
        if race and race.get("_override"):
            continue
        print(f"time flag: {flag['id']} {flag['flag']} {flag.get('detail', '')}")
    if not flagged_ids:
        print("time checks: no unconfirmed starts")
    strip_build_marks(races)
    return {
        "overrides": applied,
        "flags": flags,
        "flagged": flagged_ids,
        "covered": covered,
        "source": source_report,
    }
