#!/usr/bin/env python3
"""KRX 를 못 쓸 때 국장 스캔을 이어가는 Yahoo 예비 데이터 소스.

scan_kr.py 가 쓰는 pykrx 함수들과 **같은 이름·같은 한글 컬럼**으로 데이터를 돌려준다.
그래서 스캐너 본체는 `stock` 객체만 바꿔 끼우면 그대로 돈다.

KRX 와 다른 점 (결과에 그대로 드러난다):
- 전 종목 시세를 한 번에 주지 않으므로, 종목 목록을 받아 Yahoo 에서 일괄로 내려받는다.
- 거래대금이 없으므로 종가 × 거래량으로 근사한다.
- 외국인·기관 수급이 없다. get_market_trading_value_by_date 는 예외를 던지고,
  스캐너는 수급 지표를 None(판정 불가)으로 남긴다.

종목 목록은 이 순서로 구한다.
  1. KRX(pykrx)가 살아 있을 때 저장해 둔 캐시 — scanner/kr_universe.json
  2. 한국거래소 KIND 상장법인 목록 (로그인 불필요)
"""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import time

import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
UNIVERSE_PATH = os.path.join(HERE, "kr_universe.json")
KIND_URL = ("https://kind.krx.co.kr/corpgeneral/corpList.do"
            "?method=download&searchType=13&marketType={mkt}")
SUFFIX = {"KOSPI": ".KS", "KOSDAQ": ".KQ"}
INDEX_SYMBOL = {"1001": "^KS11", "2001": "^KQ11"}
KR_COLS = {"Open": "시가", "High": "고가", "Low": "저가", "Close": "종가", "Volume": "거래량"}
CHUNK = 200            # 한 번에 내려받는 종목 수 (Yahoo 접속 제한 완화)


# ───────────────────────── 종목 목록 ─────────────────────────

def save_universe_from_krx(stock, date: str) -> None:
    """KRX 가 정상일 때 종목 목록과 한글 이름을 캐시해 둔다 (예비 경로용)."""
    rows = {}
    for mkt in ("KOSPI", "KOSDAQ"):
        for t in stock.get_market_ticker_list(date, market=mkt):
            rows[t] = {"name": stock.get_market_ticker_name(t), "market": mkt}
    if len(rows) < 1000:
        raise ValueError(f"종목 목록이 너무 적다 ({len(rows)}개) — 캐시 생략")
    payload = {"asof": date, "source": "KRX", "tickers": rows}
    with open(UNIVERSE_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"종목 목록 캐시 저장: {len(rows)}종목")


def _kind_universe() -> dict[str, dict]:
    import requests

    rows: dict[str, dict] = {}
    for mkt, code in (("KOSPI", "stockMkt"), ("KOSDAQ", "kosdaqMkt")):
        r = requests.get(KIND_URL.format(mkt=code), timeout=30,
                         headers={"User-Agent": "Mozilla/5.0"})
        r.raise_for_status()
        r.encoding = "euc-kr"
        table = pd.read_html(io.StringIO(r.text), header=0)[0]
        for _, row in table.iterrows():
            t = str(row["종목코드"]).strip().zfill(6)
            rows[t] = {"name": str(row["회사명"]).strip(), "market": mkt}
        time.sleep(0.5)
    return rows


def load_universe() -> tuple[dict[str, dict], str]:
    """(종목 목록, 출처 설명)."""
    try:
        with open(UNIVERSE_PATH, encoding="utf-8") as f:
            cached = json.load(f)
        if len(cached.get("tickers", {})) >= 1000:
            return cached["tickers"], f"KRX 종목 목록 캐시({cached.get('asof')})"
    except (OSError, ValueError):
        pass
    try:
        rows = _kind_universe()
        if len(rows) >= 1000:
            return rows, "KIND 상장법인 목록"
        print(f"KIND 목록이 너무 적다 ({len(rows)}개)")
    except Exception as e:
        print(f"KIND 종목 목록 조회 실패: {e}")
    raise RuntimeError("국장 종목 목록을 구하지 못했다 (KRX 캐시·KIND 모두 실패)")


# ───────────────────────── 시세 ─────────────────────────

def _to_kr_frame(df: pd.DataFrame) -> pd.DataFrame:
    df = df.rename(columns=KR_COLS)[list(KR_COLS.values())].dropna(subset=["종가"])
    df = df[df["거래량"] > 0]  # 거래정지일·빈 봉 제거
    df.index = pd.to_datetime(df.index).tz_localize(None).normalize()
    df["거래대금"] = df["종가"] * df["거래량"]  # 근사치
    return df


def _download(symbols: list[str], period: str) -> dict[str, pd.DataFrame]:
    import yfinance as yf

    out: dict[str, pd.DataFrame] = {}
    for i in range(0, len(symbols), CHUNK):
        part = symbols[i:i + CHUNK]
        for attempt in range(2):
            try:
                data = yf.download(part, period=period, interval="1d", group_by="ticker",
                                   progress=False, auto_adjust=False, threads=True)
                break
            except Exception as e:
                print(f"Yahoo 내려받기 실패 ({i}~, {attempt + 1}회): {e}")
                time.sleep(5)
        else:
            continue
        for s in part:
            try:
                df = data[s] if isinstance(data.columns, pd.MultiIndex) else data
                df = _to_kr_frame(df)
            except (KeyError, AttributeError, ValueError):
                continue
            if not df.empty:
                out[s] = df
        time.sleep(1)
    return out


class YahooKrStock:
    """pykrx.stock 과 같은 함수 이름을 가진 Yahoo 어댑터."""

    source = "yahoo"

    def __init__(self) -> None:
        self.universe, self.universe_src = load_universe()
        self._symbol = {t: t + SUFFIX[v["market"]] for t, v in self.universe.items()
                        if v.get("market") in SUFFIX}
        print(f"Yahoo 예비 경로: {self.universe_src} {len(self._symbol)}종목")
        self._recent: dict[str, pd.DataFrame] | None = None   # 전 종목 최근 며칠
        self._long: dict[str, pd.DataFrame] = {}               # 정밀 스캔용 2년치
        self._index: dict[str, pd.DataFrame] = {}

    # --- 날짜 ---------------------------------------------------------
    def _trading_days(self) -> list[str]:
        idx = self._index_frame("1001")
        return [d.strftime("%Y%m%d") for d in idx.index]

    def get_nearest_business_day_in_a_week(self, date: str | None = None, prev: bool = True) -> str:
        days = self._trading_days()
        if date is None:
            return days[-1]
        before = [d for d in days if d <= date]
        if not before:
            raise ValueError(f"{date} 이전 거래일이 없다")
        return before[-1]

    # --- 지수 ---------------------------------------------------------
    def _index_frame(self, code: str) -> pd.DataFrame:
        if code not in self._index:
            sym = INDEX_SYMBOL[code]
            got = _download([sym], "2y").get(sym)
            if got is None or len(got) < 60:
                raise RuntimeError(f"Yahoo 지수 {sym} 데이터 부족")
            self._index[code] = got
        return self._index[code]

    def get_index_ohlcv(self, frm: str, to: str, code: str) -> pd.DataFrame:
        df = self._index_frame(code)
        return df.loc[pd.Timestamp(frm):pd.Timestamp(to)]

    # --- 종목 ---------------------------------------------------------
    def _recent_all(self) -> dict[str, pd.DataFrame]:
        if self._recent is None:
            t0 = time.time()
            got = _download(list(self._symbol.values()), "10d")
            rev = {v: k for k, v in self._symbol.items()}
            self._recent = {rev[s]: df for s, df in got.items()}
            print(f"전 종목 최근 시세 {len(self._recent)}/{len(self._symbol)}종목 "
                  f"({time.time() - t0:.0f}초)")
            if len(self._recent) < len(self._symbol) * 0.5:
                raise RuntimeError("Yahoo 에서 받은 종목이 절반도 안 된다 — 결과를 믿을 수 없음")
        return self._recent

    def _snapshot(self, date: str) -> pd.DataFrame:
        day = pd.Timestamp(date)
        rows = {}
        for t, df in self._recent_all().items():
            if day in df.index:
                rows[t] = df.loc[day]
        if not rows:
            raise RuntimeError(f"{date} 시세가 없다")
        return pd.DataFrame.from_dict(rows, orient="index")

    def get_market_ohlcv(self, a: str, b: str | None = None, c: str | None = None, market: str = "ALL"):
        if c is None:              # get_market_ohlcv(date, market="ALL") — 전 종목 하루치
            return self._snapshot(a)
        frm, to, ticker = a, b, c   # get_market_ohlcv(frm, to, ticker) — 한 종목 기간
        if ticker not in self._long:
            sym = self._symbol.get(ticker)
            if sym is None:
                raise KeyError(f"{ticker} 는 종목 목록에 없다")
            got = _download([sym], "2y").get(sym)
            self._long[ticker] = got if got is not None else pd.DataFrame(columns=list(KR_COLS.values()))
        df = self._long[ticker]
        return df.loc[pd.Timestamp(frm):pd.Timestamp(to)] if not df.empty else df

    def get_market_ticker_name(self, ticker: str) -> str:
        return self.universe.get(ticker, {}).get("name", ticker)

    def get_market_trading_value_by_date(self, *args, **kwargs):
        raise NotImplementedError("Yahoo 에는 외국인·기관 수급 데이터가 없다")
