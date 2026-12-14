#!/usr/bin/env python3
"""종목·지수 분석 화면(docs/analyze.html)이 읽을 일봉 자료를 만든다.

정적 PWA 는 브라우저에서 시세 사이트를 직접 부를 수 없다(CORS). 그래서 이 스크립트가
Actions 에서 야후 파이낸스 일봉(지연 시세) 2년치를 받아 docs/analyze/data/*.json 으로
저장하고, 앱은 그 파일만 읽어 브라우저에서 판정한다. 판정 규칙은 docs/analyze-engine.js
한 곳에만 있다.

대상 = docs/analyze/watchlist.json (지수 + 사용자가 요청한 종목)
     ∪ 오늘의 국장·미장 스캔 후보와 보유 종목 (docs/results*.json)

환경변수
  ADD_TICKERS     관심 목록에 추가할 코드. 쉼표·공백 구분. "005930" 또는 "005930:삼성전자"
  REMOVE_TICKERS  관심 목록에서 뺄 코드

외부 라이브러리 없이 표준 라이브러리만 쓴다 (scripts/update_market_data.py 와 같은 방식).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
OUT_DIR = DOCS / "analyze"
DATA_DIR = OUT_DIR / "data"
WATCHLIST = OUT_DIR / "watchlist.json"
LIST_OUT = OUT_DIR / "list.json"
KR_NAMES = OUT_DIR / "kr_names.json"   # 매매일지의 종목명 → 코드·업종 자동 입력용
KIND_URL = "https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13"
KR_NAMES_MAX_AGE = dt.timedelta(days=7)
SECTORS = OUT_DIR / "sectors.json"     # 탑다운 섹터 대표 ETF
MARKET_IDS = ("^KS11", "^KQ11", "^GSPC", "^IXIC", "^VIX")   # 탑다운 1단계. 관심 목록과 무관하게 늘 받는다
RESULTS = {"kr": DOCS / "results.json", "us": DOCS / "results_us.json"}

HOSTS = ("query2.finance.yahoo.com", "query1.finance.yahoo.com")
RANGE = "2y"            # 200일선 + 기울기(20일 전) + 여유 → 2년이면 충분하다
MAX_WATCH = 60          # 관심 목록 상한. 무한히 늘어나 실행 시간이 길어지는 것을 막는다
UA = "Mozilla/5.0 (compatible; SwingConsoleAnalyze/1.0)"

# 지수 별칭 → (야후 심볼, 시장, 표시 이름). 앱(analyze-engine.js)의 INDEX 표와 같아야 한다.
INDEX = {
    "^KS11": ("^KS11", "kr", "코스피"),
    "^KQ11": ("^KQ11", "kr", "코스닥"),
    "^KS200": ("^KS200", "kr", "코스피 200"),
    "^GSPC": ("^GSPC", "us", "S&P 500"),
    "^IXIC": ("^IXIC", "us", "나스닥 종합"),
    "^NDX": ("^NDX", "us", "나스닥 100"),
    "^DJI": ("^DJI", "us", "다우존스"),
    "^SOX": ("^SOX", "us", "필라델피아 반도체"),
    "^VIX": ("^VIX", "us", "VIX 변동성"),
}
ALIAS = {
    "KOSPI": "^KS11", "KS11": "^KS11", "KOSDAQ": "^KQ11", "KQ11": "^KQ11",
    "KOSPI200": "^KS200", "KS200": "^KS200",
    "SPX": "^GSPC", "S&P500": "^GSPC", "SP500": "^GSPC", "GSPC": "^GSPC",
    "NASDAQ": "^IXIC", "IXIC": "^IXIC", "COMP": "^IXIC", "VIX": "^VIX",
    "NDX": "^NDX", "NASDAQ100": "^NDX", "DJI": "^DJI", "DOW": "^DJI", "SOX": "^SOX",
}
KR_RE = re.compile(r"^\d[0-9A-Z]{5}$")
US_RE = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")


def canon(raw: str) -> str | None:
    """입력을 표준 코드로 바꾼다. 알 수 없으면 None."""
    t = re.sub(r"\s+", "", str(raw or "")).upper()
    if not t:
        return None
    if t in ALIAS:
        return ALIAS[t]
    if t in INDEX:
        return t
    if KR_RE.match(t):
        return t
    if US_RE.match(t):
        return t
    return None


def market_of(cid: str) -> str:
    if cid in INDEX:
        return INDEX[cid][1]
    return "kr" if KR_RE.match(cid) else "us"


def slug_of(cid: str) -> str:
    if cid in INDEX:
        return "idx_" + cid.lstrip("^")
    return market_of(cid) + "_" + re.sub(r"[^A-Za-z0-9._-]", "_", cid)


def clean_name(s: str | None) -> str:
    s = re.sub(r"[\x00-\x1f<>]", "", str(s or "")).strip()
    return s[:40]


def http_json(url: str, referer: str = "https://finance.yahoo.com/") -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", "Referer": referer})
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.load(r)


def fetch_yahoo(symbol: str) -> dict:
    """야후 v8 chart 에서 일봉을 받는다. 실패하면 예외."""
    errors: list[str] = []
    q = urllib.parse.quote(symbol, safe="")
    for host in HOSTS:
        url = f"https://{host}/v8/finance/chart/{q}?range={RANGE}&interval=1d&includePrePost=false"
        for attempt in range(2):
            try:
                payload = http_json(url)
                res = (payload.get("chart") or {}).get("result")
                if not res:
                    err = (payload.get("chart") or {}).get("error") or "결과 없음"
                    raise ValueError(str(err))
                return res[0]
            except urllib.error.HTTPError as e:
                errors.append(f"{host}: HTTP {e.code}")
                if e.code == 404:
                    break  # 없는 심볼은 재시도해도 같다
            except (urllib.error.URLError, KeyError, IndexError, TypeError, ValueError) as e:
                errors.append(f"{host}: {e}")
            time.sleep(1 + attempt)
    raise RuntimeError("; ".join(errors[-3:]))


def to_bars(res: dict) -> dict:
    meta = res.get("meta") or {}
    tz = ZoneInfo(meta.get("exchangeTimezoneName") or "UTC")
    ts = res.get("timestamp") or []
    q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    rows: dict[str, list] = {}
    for i, stamp in enumerate(ts):
        o, h, l, c = (q.get(k, [None])[i] if i < len(q.get(k, [])) else None for k in ("open", "high", "low", "close"))
        v = q.get("volume", [None])[i] if i < len(q.get("volume", [])) else None
        if None in (o, h, l, c) or c <= 0:
            continue
        day = dt.datetime.fromtimestamp(stamp, tz).date().isoformat()
        rows[day] = [round(float(o), 4), round(float(h), 4), round(float(l), 4), round(float(c), 4), int(v or 0)]
    days = sorted(rows)
    if len(days) < 30:
        raise ValueError(f"일봉이 {len(days)}개뿐이다")
    return {
        "d": days,
        "o": [rows[d][0] for d in days],
        "h": [rows[d][1] for d in days],
        "l": [rows[d][2] for d in days],
        "c": [rows[d][3] for d in days],
        "v": [rows[d][4] for d in days],
        "currency": meta.get("currency") or "",
        "yname": meta.get("shortName") or meta.get("longName") or "",
    }


def naver_name(code: str) -> str:
    """국내 종목의 한글 이름. 비공식 경로라 실패해도 조용히 넘어간다."""
    try:
        d = http_json(f"https://m.stock.naver.com/api/stock/{code}/basic", referer="https://m.stock.naver.com/")
        return clean_name(d.get("stockName"))
    except Exception:  # noqa: BLE001 — 이름은 있으면 좋은 정보일 뿐이다
        return ""


def kind_rows(url: str) -> dict[str, list]:
    """KIND 상장법인 목록 다운로드(HTML 표)를 {코드: [이름, 업종]} 으로 읽는다."""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://kind.krx.co.kr/"})
    with urllib.request.urlopen(req, timeout=40) as r:
        raw = r.read()
    html = raw.decode("euc-kr", errors="replace")
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I)
    cell = lambda row: [re.sub(r"<[^>]+>|&nbsp;", "", c).strip() for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, flags=re.S | re.I)]
    head = cell(rows[0])
    i_name, i_code = head.index("회사명"), head.index("종목코드")
    i_sec = head.index("업종") if "업종" in head else None
    items: dict[str, list] = {}
    for row in rows[1:]:
        c = cell(row)
        if len(c) <= max(i_name, i_code):
            continue
        code = c[i_code].zfill(6)
        if KR_RE.match(code):
            items[code] = [clean_name(c[i_name]), clean_name(c[i_sec]) if i_sec is not None and i_sec < len(c) else ""]
    return items


KOSDAQ: set[str] = set()   # refresh_kr_names 가 채운다


def refresh_kr_names() -> dict[str, str]:
    """KIND 상장법인 목록으로 {코드: 이름} 표를 만든다. 일주일에 한 번만 다시 받는다.

    로그인이 필요 없는 공개 다운로드다. 실패해도 지난 파일을 그대로 쓴다.
    """
    old: dict = {}
    try:
        old = json.loads(KR_NAMES.read_text(encoding="utf-8"))
        age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(old["fetchedAt"])
        # markets 표시가 없는 옛 파일은 시장(코스피·코스닥) 구분을 채우려고 다시 받는다
        if age < KR_NAMES_MAX_AGE and old.get("items") and old.get("markets"):
            KOSDAQ.update(k for k, v in old["items"].items() if len(v) > 2 and v[2] == "KQ")
            return {k: v[0] for k, v in old["items"].items()}
    except (OSError, json.JSONDecodeError, KeyError, ValueError, TypeError):
        pass
    try:
        items = kind_rows(KIND_URL)
        if len(items) < 1000:
            raise ValueError(f"목록이 {len(items)}개뿐이다")
        # 코스닥 목록을 따로 받아 시장을 표시한다 (야후 심볼 .KQ, 점검표의 기준 지수). 실패하면 표시 없이 간다.
        markets = False
        try:
            kq = kind_rows(KIND_URL + "&marketType=kosdaqMkt")
            if 300 < len(kq) < len(items):
                for code in kq:
                    if code in items:
                        items[code] = items[code][:2] + ["KQ"]
                markets = True
                print(f"코스닥 종목 표시: {sum(1 for v in items.values() if len(v) > 2)}개")
            else:
                print(f"코스닥 목록이 이상해 시장 표시를 건너뜀 ({len(kq)}개)")
        except Exception as e:  # noqa: BLE001
            print(f"코스닥 목록 받기 실패 (시장 표시 없이 진행): {e}")
        KR_NAMES.write_text(json.dumps({
            "fetchedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
            "source": "KRX KIND 상장법인 목록 (회사명, 업종)",
            "markets": markets,
            "items": dict(sorted(items.items())),
        }, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        print(f"국내 종목 이름표 갱신: {len(items)}개")
        KOSDAQ.update(k for k, v in items.items() if len(v) > 2)
        return {k: v[0] for k, v in items.items()}
    except Exception as e:  # noqa: BLE001 — 이름표는 없어도 분석은 된다
        print(f"국내 종목 이름표 갱신 실패 (지난 파일 사용): {e}")
        if not isinstance(old, dict):
            return {}
        KOSDAQ.update(k for k, v in (old.get("items") or {}).items() if len(v) > 2 and v[2] == "KQ")
        return {k: v[0] for k, v in (old.get("items") or {}).items()}


def fetch_item(cid: str) -> tuple[str, dict]:
    """(야후 심볼, 봉 자료)를 돌려준다."""
    if cid in INDEX:
        sym = INDEX[cid][0]
        return sym, to_bars(fetch_yahoo(sym))
    if market_of(cid) == "kr":
        last: Exception | None = None
        # KIND 목록에서 코스닥으로 표시된 종목은 .KQ 를 먼저 (야후가 .KS 로도 자료를 주는 경우가 있어서)
        for suffix in ((".KQ", ".KS") if cid in KOSDAQ else (".KS", ".KQ")):
            try:
                return cid + suffix, to_bars(fetch_yahoo(cid + suffix))
            except Exception as e:  # noqa: BLE001
                last = e
        raise RuntimeError(f"코스피·코스닥 모두 실패: {last}")
    sym = cid.replace(".", "-")  # BRK.B → BRK-B
    return sym, to_bars(fetch_yahoo(sym))


def parse_tokens(raw: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for tok in re.split(r"[,\s]+", raw or ""):
        if not tok:
            continue
        code, _, name = tok.partition(":")
        cid = canon(code)
        if not cid:
            print(f"  무시: 형식이 맞지 않는 코드 {tok!r}")
            continue
        out.append((cid, clean_name(name)))
    return out


def load_watchlist() -> list[dict]:
    try:
        data = json.loads(WATCHLIST.read_text(encoding="utf-8"))
        items = data.get("items", []) if isinstance(data, dict) else []
    except (OSError, json.JSONDecodeError):
        items = []
    out, seen = [], set()
    for it in items:
        cid = canon(it.get("id") if isinstance(it, dict) else it)
        if cid and cid not in seen:
            seen.add(cid)
            out.append({"id": cid, "name": clean_name(it.get("name") if isinstance(it, dict) else "")})
    return out


def scan_targets() -> list[tuple[str, str, str]]:
    """오늘의 스캔 후보·보유 종목. (코드, 이름, 출처)"""
    out = []
    for mkt, path in RESULTS.items():
        try:
            d = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        for key, src in (("candidates", "scan"), ("holdings", "holding")):
            for c in d.get(key) or []:
                cid = canon(c.get("ticker"))
                if cid and market_of(cid) == mkt:
                    out.append((cid, clean_name(c.get("name")), src))
    return out


def sector_targets() -> list[tuple[str, str]]:
    try:
        d = json.loads(SECTORS.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    out = []
    for mkt in ("kr", "us"):
        for s in d.get(mkt) or []:
            cid = canon(s.get("id"))
            if cid and market_of(cid) == mkt:
                out.append((cid, clean_name(s.get("etf") or s.get("name"))))
            for m in s.get("members") or []:            # 섹터 내 주요 종목 (동반 상승·섹터 내 순위용)
                mid = canon(m)
                if mid and market_of(mid) == mkt:
                    out.append((mid, ""))
    return out


def main() -> None:
    watch = load_watchlist()
    adds = parse_tokens(os.environ.get("ADD_TICKERS", ""))
    removes = {c for c, _ in parse_tokens(os.environ.get("REMOVE_TICKERS", ""))}
    if removes:
        watch = [w for w in watch if w["id"] not in removes]
        print(f"관심 목록에서 뺌: {', '.join(sorted(removes))}")
    for cid, name in adds:
        hit = next((w for w in watch if w["id"] == cid), None)
        if hit:
            if name:
                hit["name"] = name
        else:
            watch.append({"id": cid, "name": name})
            print(f"관심 목록에 추가: {cid}")
    if len(watch) > MAX_WATCH:
        print(f"관심 목록 {len(watch)}개 — 앞의 {MAX_WATCH}개만 유지")
        watch = watch[:MAX_WATCH]

    # 대상 모으기 (관심 목록이 먼저, 같은 코드는 한 번만)
    targets: dict[str, dict] = {}
    for w in watch:
        targets[w["id"]] = {"name": w["name"], "from": "watchlist"}
    for cid in MARKET_IDS:
        targets.setdefault(cid, {"name": INDEX[cid][2], "from": "market"})
    for cid, name in sector_targets():
        targets.setdefault(cid, {"name": name, "from": "sector"})
    for cid, name, src in scan_targets():
        if cid not in targets:
            targets[cid] = {"name": name, "from": src}
        elif not targets[cid]["name"] and name:
            targets[cid]["name"] = name

    # 지난 목록의 이름을 재사용해 이름 조회를 줄인다
    prev_names: dict[str, str] = {}
    prev_items: dict[str, dict] = {}
    try:
        for it in json.loads(LIST_OUT.read_text(encoding="utf-8")).get("items", []):
            prev_names[it.get("id")] = it.get("name") or ""
            if isinstance(it, dict) and it.get("id"):
                prev_items[it["id"]] = it
    except (OSError, json.JSONDecodeError, AttributeError):
        pass

    kr_names = refresh_kr_names()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    items, failed, written = [], [], set()
    for cid, meta in targets.items():
        mkt = market_of(cid)
        try:
            sym, bars = fetch_item(cid)
        except Exception as e:  # noqa: BLE001 — 한 종목 실패가 전체를 막지 않게
            print(f"  실패 {cid}: {e}")
            failed.append({"id": cid, "error": str(e)[:200]})
            # 한 번 실패했다고 지난 자료를 지우지 않는다. 지난 파일과 목록 항목을 그대로 둔다.
            old = DATA_DIR / f"{slug_of(cid)}.json"
            if old.exists():
                written.add(old.name)
                keep = dict(prev_items.get(cid) or {"id": cid, "slug": slug_of(cid),
                            "name": meta["name"] or prev_names.get(cid, "") or cid,
                            "market": mkt, "from": meta["from"]})
                keep["stale"] = True
                items.append(keep)
                print(f"  {cid}: 지난 자료 유지 ({keep.get('asof', '날짜 미상')})")
            continue
        name = meta["name"] or (INDEX[cid][2] if cid in INDEX else "") or prev_names.get(cid, "")
        if not name and mkt == "kr":
            name = kr_names.get(cid) or naver_name(cid)
        if not name:
            name = clean_name(bars["yname"]) or cid
        slug = slug_of(cid)
        payload = {
            "id": cid, "name": name, "market": mkt, "yahoo": sym,
            "currency": bars["currency"], "asof": bars["d"][-1], "fetchedAt": now,
            "source": "Yahoo Finance 일봉 (지연 시세)", "yname": clean_name(bars["yname"]),
            "d": bars["d"], "o": bars["o"], "h": bars["h"], "l": bars["l"], "c": bars["c"], "v": bars["v"],
        }
        (DATA_DIR / f"{slug}.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        written.add(f"{slug}.json")
        items.append({"id": cid, "slug": slug, "name": name, "market": mkt, "asof": bars["d"][-1],
                      "close": bars["c"][-1], "from": meta["from"]})
        print(f"  {cid:8s} {name} · {len(bars['d'])}봉 · {bars['d'][-1]}")
        time.sleep(0.3)

    # 오늘 대상이 아닌 지난 파일은 지운다 (스캔 후보는 매일 바뀐다).
    # 조회에 실패한 대상의 지난 파일은 위에서 written에 넣어 남겨 둔다.
    for f in DATA_DIR.glob("*.json"):
        if f.name not in written:
            f.unlink()

    WATCHLIST.write_text(json.dumps({
        "note": "분석 화면의 관심 목록. Actions '분석 자료 갱신'에서 추가·삭제한다.",
        "items": watch,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    LIST_OUT.write_text(json.dumps({
        "fetchedAt": now, "source": "Yahoo Finance 일봉 (지연 시세)",
        "items": items, "failed": failed,
    }, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    fresh = sum(1 for it in items if not it.get("stale"))
    print(f"완료: {fresh}개 새로 저장, {len(failed)}개 실패 (그중 {len(items) - fresh}개는 지난 자료 유지)")
    if targets and not fresh:
        raise SystemExit("모든 종목 조회 실패 — 시세 서버 응답을 확인하세요")


if __name__ == "__main__":
    main()
