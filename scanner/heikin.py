#!/usr/bin/env python3
"""하이킨아시(Heikin-Ashi) 상태를 지표로 만든다.

하이킨아시는 후행 지표이고, 표시 가격은 실제 가격이 아니다.
방향 확인용 보조 필터로만 쓴다. 손절가·피봇은 일반 캔들 기준을 그대로 둔다.

계산 (표준 정의)
  HA 종가 = (시가 + 고가 + 저가 + 종가) / 4
  HA 시가 = (이전 HA 시가 + 이전 HA 종가) / 2     첫 봉은 (시가 + 종가) / 2
  HA 고가 = max(고가, HA 시가, HA 종가)
  HA 저가 = min(저가, HA 시가, HA 종가)

아래 임계값은 모두 **잠정값**이다. 백테스트로 확인한 값이 아니다.

산출 지표
  ha_color            up / down                오늘 일봉 HA 색
  ha_streak           같은 색이 이어진 일수
  ha_no_lower_wick    양봉이고 아랫꼬리가 없다 (강한 상승)
  ha_strong_up_days   아랫꼬리 없는 양봉이 이어진 일수
  ha_strong_down      음봉이고 윗꼬리가 없다 (강한 하락)
  ha_doji             몸통이 작고 위아래 꼬리가 모두 있다 (전환 경계)
  ha_week_color, ha_week_streak   주봉 HA 색과 연속 주 수 (이번 주는 진행 중인 봉)
"""
from __future__ import annotations

import numpy as np
import pandas as pd

WICK_TOL = 0.05        # 꼬리 길이가 봉 전체 범위의 5% 이하면 '꼬리 없음'
DOJI_BODY_MAX = 0.30   # 몸통이 범위의 30% 이하
DOJI_WICK_MIN = 0.20   # 위아래 꼬리가 각각 범위의 20% 이상
MIN_BARS = 10          # HA 시가는 재귀식이라 초기값 영향이 사라질 만큼의 봉이 필요하다
MIN_WEEKS = 8


def heikin_ashi(df: pd.DataFrame) -> pd.DataFrame:
    o, h, l, c = (df[k].to_numpy(dtype=float) for k in ("open", "high", "low", "close"))
    ha_c = (o + h + l + c) / 4
    ha_o = np.empty_like(ha_c)
    ha_o[0] = (o[0] + c[0]) / 2
    for i in range(1, len(ha_c)):
        ha_o[i] = (ha_o[i - 1] + ha_c[i - 1]) / 2
    ha_h = np.maximum.reduce([h, ha_o, ha_c])
    ha_l = np.minimum.reduce([l, ha_o, ha_c])
    return pd.DataFrame({"open": ha_o, "high": ha_h, "low": ha_l, "close": ha_c}, index=df.index)


def _streak(flags: np.ndarray) -> int:
    """끝에서부터 True 가 이어진 개수."""
    n = 0
    for f in flags[::-1]:
        if not f:
            break
        n += 1
    return n


def _shape(ha: pd.DataFrame) -> dict:
    o, h, l, c = (ha[k].to_numpy() for k in ("open", "high", "low", "close"))
    rng = h - l
    safe = np.where(rng > 0, rng, np.nan)
    up = c > o
    lower = (np.minimum(o, c) - l) / safe
    upper = (h - np.maximum(o, c)) / safe
    body = np.abs(c - o) / safe
    return {"up": up, "lower": lower, "upper": upper, "body": body}


def weekly(df: pd.DataFrame) -> pd.DataFrame | None:
    if not isinstance(df.index, pd.DatetimeIndex):
        return None
    w = df.resample("W-FRI").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    return w if len(w) >= MIN_WEEKS else None


def compute(df: pd.DataFrame) -> dict:
    m: dict = {"ha_color": None, "ha_streak": None, "ha_no_lower_wick": None,
               "ha_strong_up_days": None, "ha_strong_down": None, "ha_doji": None,
               "ha_week_color": None, "ha_week_streak": None}
    if len(df) < MIN_BARS:
        return m

    s = _shape(heikin_ashi(df))
    up = s["up"]
    strong_up = up & (s["lower"] <= WICK_TOL)
    m["ha_color"] = "up" if up[-1] else "down"
    m["ha_streak"] = _streak(up if up[-1] else ~up)
    m["ha_no_lower_wick"] = bool(strong_up[-1])
    m["ha_strong_up_days"] = _streak(strong_up)
    m["ha_strong_down"] = bool((not up[-1]) and s["upper"][-1] <= WICK_TOL)
    m["ha_doji"] = bool(s["body"][-1] <= DOJI_BODY_MAX
                        and s["lower"][-1] >= DOJI_WICK_MIN and s["upper"][-1] >= DOJI_WICK_MIN)

    w = weekly(df)
    if w is not None:
        wu = _shape(heikin_ashi(w))["up"]
        m["ha_week_color"] = "up" if wu[-1] else "down"
        m["ha_week_streak"] = _streak(wu if wu[-1] else ~wu)
    return m
