#!/usr/bin/env python3
"""Fetch delayed Yahoo index closes: 5 years of daily pairs and latest 10 weeks."""

from __future__ import annotations

import datetime as dt
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo


SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent if SCRIPT_DIR.name == "scripts" else SCRIPT_DIR
OUTPUTS = (ROOT / "weekly-data.json", ROOT / "docs" / "weekly-data.json")
TICKERS = {"nasdaq": "%5EIXIC", "nyse": "%5ENYA"}
HOSTS = ("query2.finance.yahoo.com", "query1.finance.yahoo.com")


def get_chart(ticker: str) -> dict:
    errors: list[str] = []
    for host in HOSTS:
        url = f"https://{host}/v8/finance/chart/{ticker}?range=5y&interval=1d"
        for attempt in range(3):
            request = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 (compatible; WeeklyIndexCalculator/1.0)",
                    "Accept": "application/json",
                    "Referer": "https://finance.yahoo.com/",
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=25) as response:
                    payload = json.load(response)
                result = payload["chart"]["result"][0]
                timestamps = result["timestamp"]
                closes = result["indicators"]["quote"][0]["close"]
                series: dict[dt.date, float] = {}
                for stamp, close in zip(timestamps, closes):
                    if close is None:
                        continue
                    day = dt.datetime.fromtimestamp(stamp, ZoneInfo("America/New_York")).date()
                    series[day] = float(close)
                if len(series) < 10:
                    raise ValueError(f"only {len(series)} closes returned for {ticker}")
                return series
            except (urllib.error.URLError, urllib.error.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
                errors.append(f"{host} attempt {attempt + 1}: {exc}")
                if attempt < 2:
                    time.sleep(2 ** attempt)
    raise RuntimeError("Could not fetch " + ticker + ": " + "; ".join(errors))


def drop_unfinished_session(series: dict[dt.date, float]) -> dict[dt.date, float]:
    """미국장이 아직 끝나지 않은 날의 장중 값은 종가가 아니므로 뺀다 (16:30 ET 이전)."""
    now_et = dt.datetime.now(ZoneInfo("America/New_York"))
    if now_et.time() < dt.time(16, 30):
        series = {d: v for d, v in series.items() if d < now_et.date()}
    return series


def merge_previous(nasdaq: dict[dt.date, float], nyse: dict[dt.date, float]) -> None:
    """Yahoo 가 최근 종가를 일시적으로 빠뜨려도, 이전에 받아 둔 확정 종가로 메운다.
    그래서 최신 날짜가 뒤로 밀리지 않는다."""
    try:
        old = json.loads(OUTPUTS[-1].read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    try:
        fetched_et = dt.datetime.fromisoformat(old["fetchedAt"]).astimezone(ZoneInfo("America/New_York"))
    except (KeyError, ValueError):
        return
    for row in old.get("daily", []):
        day = dt.date.fromisoformat(row["date"])
        if (fetched_et.date(), fetched_et.time()) < (day, dt.time(16, 30)):
            continue  # 그날 장 마감 전에 받은 값(장중 값)은 쓰지 않는다
        nasdaq.setdefault(day, float(row["nasdaq"]))
        nyse.setdefault(day, float(row["nyse"]))


def iso_week(day: dt.date) -> tuple[int, int]:
    iso = day.isocalendar()
    return iso.year, iso.week


def weekly_map(series: dict[dt.date, float]) -> dict[tuple[int, int], tuple[dt.date, float]]:
    result: dict[tuple[int, int], tuple[dt.date, float]] = {}
    for day, close in sorted(series.items()):
        result[iso_week(day)] = (day, close)
    return result


def main() -> None:
    nasdaq_daily = drop_unfinished_session(get_chart(TICKERS["nasdaq"]))
    nyse_daily = drop_unfinished_session(get_chart(TICKERS["nyse"]))
    merge_previous(nasdaq_daily, nyse_daily)
    shared_days = sorted(set(nasdaq_daily) & set(nyse_daily))
    if len(shared_days) < 500:
        raise RuntimeError(f"Expected at least 500 aligned daily closes, received {len(shared_days)}")

    daily = [{
        "date": day.isoformat(),
        "nasdaq": round(nasdaq_daily[day], 2),
        "nyse": round(nyse_daily[day], 2),
    } for day in shared_days]

    nasdaq = weekly_map(nasdaq_daily)
    nyse = weekly_map(nyse_daily)
    shared_weeks = sorted(set(nasdaq) & set(nyse))[-10:]
    if len(shared_weeks) != 10:
        raise RuntimeError(f"Expected 10 aligned weeks, received {len(shared_weeks)}")

    weeks = []
    for week in reversed(shared_weeks):
        nd, nv = nasdaq[week]
        yd, yv = nyse[week]
        weeks.append({
            "date": min(nd, yd).isoformat(),
            "nasdaq": round(nv, 2),
            "nyse": round(yv, 2),
        })

    payload = {
        "fetchedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "source": "Yahoo Finance delayed index data · 5-year daily history",
        "weeks": weeks,
        "daily": daily,
    }
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    for output in OUTPUTS:
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(encoded, encoding="utf-8")
    print(f"Wrote {len(daily)} paired daily closes and {len(weeks)} weekly closes; latest: {weeks[0]['date']}")


if __name__ == "__main__":
    main()
