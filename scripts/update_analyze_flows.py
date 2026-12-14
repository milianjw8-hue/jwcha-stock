"""탑다운 점검표용 국내 수급(외국인·기관 순매수) 자료.

- 시장: 코스피·코스닥 전체의 외국인합계·기관합계 순매수 거래대금 (최근 25 거래일)
- 종목: 분석 목록(docs/analyze/list.json)의 국내 종목·ETF 각각의 같은 값
- 출처: KRX 정보데이터시스템 (pykrx). 국장 스캐너와 같은 KRX_ID / KRX_PW 를 쓴다.
- 계정이 없거나 조회가 실패하면 기존 파일을 그대로 두고 정상 종료한다
  (점검표는 이 파일이 없으면 수급 항목을 '직접 확인'으로 돌린다).
- 단위: 억 원 (소수 첫째 자리). 미국 시장은 무료 공개 수급 자료가 없어 다루지 않는다.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "docs" / "analyze"
LIST = OUT_DIR / "list.json"
OUT = OUT_DIR / "flows.json"
DAYS = 25
MAX_ITEMS = 160
MARKETS = {"^KS11": "KOSPI", "^KQ11": "KOSDAQ"}


def series(df) -> dict | None:
    if df is None or df.empty:
        return None
    cols = {"foreign": "외국인합계", "inst": "기관합계"}
    if not all(c in df.columns for c in cols.values()):
        return None
    df = df.tail(DAYS)
    out = {"d": [i.strftime("%Y-%m-%d") for i in df.index]}
    for k, c in cols.items():
        out[k] = [round(float(v) / 1e8, 1) for v in df[c].tolist()]
    return out


def main() -> None:
    if not (os.environ.get("KRX_ID") and os.environ.get("KRX_PW")):
        print("KRX_ID / KRX_PW 가 없어 수급 자료를 건너뜁니다 (점검표의 수급 항목은 직접 확인으로 표시됨).")
        return
    try:
        from pykrx import stock
    except ImportError:
        print("pykrx 가 설치되지 않아 수급 자료를 건너뜁니다.")
        return

    now = dt.datetime.now(ZoneInfo("Asia/Seoul"))
    to = now.strftime("%Y%m%d")
    frm = (now - dt.timedelta(days=45)).strftime("%Y%m%d")
    result = {"fetchedAt": now.isoformat(timespec="seconds"),
              "source": "KRX 정보데이터시스템 (pykrx) · 투자자별 순매수 거래대금, 억 원",
              "market": {}, "items": {}}

    for idx, name in MARKETS.items():
        try:
            s = series(stock.get_market_trading_value_by_date(frm, to, name))
            if s:
                result["market"][idx] = s
        except Exception as e:  # noqa: BLE001 — 실패해도 나머지는 계속
            print(f"{name} 수급 조회 실패: {e}")
        time.sleep(0.3)

    try:
        items = json.loads(LIST.read_text(encoding="utf-8")).get("items", [])
    except (OSError, json.JSONDecodeError):
        items = []
    codes = [it["id"] for it in items if it.get("market") == "kr" and not str(it["id"]).startswith("^")][:MAX_ITEMS]
    for code in codes:
        try:
            s = series(stock.get_market_trading_value_by_date(frm, to, code))
            if s:
                result["items"][code] = s
        except Exception as e:  # noqa: BLE001
            print(f"{code} 수급 조회 실패: {e}")
        time.sleep(0.15)

    if not result["market"] and not result["items"]:
        print("수급 자료를 하나도 받지 못했습니다. 기존 파일을 유지합니다.")
        return
    dates = [s["d"][-1] for s in list(result["market"].values()) + list(result["items"].values()) if s["d"]]
    result["asof"] = max(dates) if dates else None
    OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"수급 자료 저장: 시장 {len(result['market'])}개, 종목 {len(result['items'])}개, 기준일 {result['asof']}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 — 수급은 보조 자료라 실패해도 워크플로를 멈추지 않는다
        print(f"수급 자료 갱신 실패: {e}")
        sys.exit(0)
