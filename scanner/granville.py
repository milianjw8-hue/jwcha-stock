#!/usr/bin/env python3
"""그랜빌의 법칙(200일선)과 거래량 해석을 지표로 만든다.

이동평균선은 후행 지표다. 여기서 만드는 값은 매매 신호가 아니다.
이미 스캔을 통과한 후보의 가점, 보유 종목의 경고로만 쓴다.

아래 임계값은 모두 **잠정값**이다. 백테스트로 확인한 값이 아니다.

산출 지표
  disparity200, disparity200_pctile   200일선 이격도와 그 백분위
  granville        B1~B4 / S1~S4 / None
  granville_label  사람이 읽는 설명
  vol_quadrant     up_inc / up_dec / down_inc / down_dec / None
  weak_breakout    60일 돌파인데 직전 고점 때보다 거래량이 적다 (거짓 돌파 의심)
  vol_lead         횡보 중 거래량만 늘어난다 (돌파 준비 신호)
  vol_lead_ratio   최근 5일 평균 거래량 / 그 전 20일 평균
"""
from __future__ import annotations

import pandas as pd

MA_LEN = 200
SLOPE_SPAN = 20           # 200일선 기울기 = 20거래일 변화율
SLOPE_FLAT_PCT = 0.5      # |기울기| 가 이 값 미만이면 횡보로 본다
CROSS_WINDOW = 5          # 최근 5거래일 안의 돌파·이탈을 '방금'으로 본다
NEAR_PCT = 3.0            # 200일선과 3% 이내면 '근접'
DISP_HOT, DISP_COLD = 95, 5   # 이격도 백분위 과열·과매도 임계값
DISP_MIN_HIST = 60        # 백분위를 내는 데 필요한 최소 표본

PRICE_SPAN = 10           # 가격 방향 = 10거래일 변화율
PRICE_MOVE_PCT = 2.0
VOL_SHORT, VOL_BASE = 5, 20
VOL_INC, VOL_DEC = 1.2, 0.8

BREAKOUT_LOOKBACK = 60
PEAK_HALF_WIDTH = 2       # 직전 고점 앞뒤 2일 중 최대 거래량과 비교

RANGE_LOOKBACK = 20
RANGE_MAX_PCT = 8.0       # 20일 종가 범위가 8% 이내면 횡보
DRIFT_MAX_PCT = 3.0
VOL_LEAD_RATIO = 1.5

LABELS = {
    "B1": "매수1 · 200일선 돌파(추세 전환 초기)",
    "B2": "매수2 · 상승 200일선 첫 이탈(눌림)",
    "B3": "매수3 · 상승 200일선 근접 눌림",
    "B4": "매수4 · 하락 추세 과매도 반등(고위험)",
    "S1": "매도1 · 상승 추세 이격 과열",
    "S2": "매도2 · 꺾이는 200일선 이탈",
    "S3": "매도3 · 하락 200일선 돌파(기술적 반등)",
    "S4": "매도4 · 하락 200일선 접근 반등",
}


def _pctile(hist: pd.Series, value: float) -> float | None:
    hist = hist.dropna()
    if len(hist) < DISP_MIN_HIST:
        return None
    return round(float((hist <= value).mean() * 100), 1)


def vol_trend_ratio(v: pd.Series) -> float | None:
    """최근 5일 평균 거래량 / 그 직전 20일 평균."""
    if len(v) < VOL_SHORT + VOL_BASE:
        return None
    base = float(v.iloc[-(VOL_SHORT + VOL_BASE):-VOL_SHORT].mean())
    if base <= 0:
        return None
    return float(v.iloc[-VOL_SHORT:].mean()) / base


def is_vol_lead(c: pd.Series, v: pd.Series) -> tuple[bool, float | None]:
    """횡보 구간인데 거래량만 늘었는가."""
    ratio = vol_trend_ratio(v)
    if ratio is None or len(c) < RANGE_LOOKBACK + 1:
        return False, ratio
    win = c.iloc[-RANGE_LOOKBACK:]
    lo = float(win.min())
    if lo <= 0:
        return False, ratio
    rng = (float(win.max()) / lo - 1) * 100
    drift = abs(float(c.iloc[-1]) / float(c.iloc[-RANGE_LOOKBACK - 1]) - 1) * 100
    return bool(rng <= RANGE_MAX_PCT and drift <= DRIFT_MAX_PCT and ratio >= VOL_LEAD_RATIO), ratio


def compute(df: pd.DataFrame) -> dict:
    """df: open/high/low/close/volume, 과거→현재."""
    c, h, v = df["close"], df["high"], df["volume"]
    n = len(df)
    close = float(c.iloc[-1])
    m: dict = {"disparity200": None, "disparity200_pctile": None,
               "granville": None, "granville_label": None,
               "vol_quadrant": None, "weak_breakout": None,
               "vol_lead": False, "vol_lead_ratio": None}

    # ── 거래량 4분면 ──────────────────────────────────────────────
    ratio = vol_trend_ratio(v)
    if ratio is not None and n > PRICE_SPAN:
        chg = (close / float(c.iloc[-1 - PRICE_SPAN]) - 1) * 100
        p = "up" if chg >= PRICE_MOVE_PCT else "down" if chg <= -PRICE_MOVE_PCT else None
        q = "inc" if ratio >= VOL_INC else "dec" if ratio <= VOL_DEC else None
        if p and q:
            m["vol_quadrant"] = f"{p}_{q}"

    # ── 횡보 + 거래량 증가 ────────────────────────────────────────
    lead, ratio2 = is_vol_lead(c, v)
    m["vol_lead"] = lead
    m["vol_lead_ratio"] = round(ratio2, 2) if ratio2 is not None else None

    # ── 거짓 돌파 의심 ────────────────────────────────────────────
    if n > BREAKOUT_LOOKBACK + 1:
        prior = h.iloc[-(BREAKOUT_LOOKBACK + 1):-1]
        if close > float(prior.max()):
            pos = n - 1 - BREAKOUT_LOOKBACK + int(prior.values.argmax())
            a, b = max(0, pos - PEAK_HALF_WIDTH), min(n - 1, pos + PEAK_HALF_WIDTH + 1)
            peak_vol = float(v.iloc[a:b].max())
            m["weak_breakout"] = bool(float(v.iloc[-1]) < peak_vol)

    # ── 그랜빌 국면 ───────────────────────────────────────────────
    if n < MA_LEN + SLOPE_SPAN:
        return m
    ma = c.rolling(MA_LEN).mean()
    ma_now, ma_prev = float(ma.iloc[-1]), float(ma.iloc[-1 - SLOPE_SPAN])
    if ma_now <= 0 or ma_prev <= 0:
        return m
    slope = (ma_now / ma_prev - 1) * 100
    rising, falling = slope >= SLOPE_FLAT_PCT, slope <= -SLOPE_FLAT_PCT
    disp = c / ma * 100
    d_now = float(disp.iloc[-1])
    m["disparity200"] = round(d_now, 2)
    pct = _pctile(disp.iloc[:-1], d_now)
    m["disparity200_pctile"] = pct

    above = close > ma_now
    gap = (close / ma_now - 1) * 100
    side = (c > ma).iloc[-(CROSS_WINDOW + 1):-1]          # 직전 5거래일의 위/아래
    crossed_up = above and bool((~side).any())
    crossed_down = (not above) and bool(side.any())

    g = None
    if rising and above and pct is not None and pct >= DISP_HOT:
        g = "S1"
    elif falling and not above and pct is not None and pct <= DISP_COLD:
        g = "B4"
    elif crossed_up:
        g = "S3" if falling else "B1"
    elif crossed_down:
        g = "B2" if rising else "S2"
    elif rising and above and gap <= NEAR_PCT:
        g = "B3"
    elif falling and not above and gap >= -NEAR_PCT:
        g = "S4"
    m["granville"] = g
    m["granville_label"] = LABELS.get(g)
    return m
