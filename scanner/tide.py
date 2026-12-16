#!/usr/bin/env python3
"""주봉 제1스크린(엘더 삼중 스크린의 첫 단계) — 큰 방향 확인.

일봉을 주 단위(금요일 마감)로 묶어 계산한다.
20주선과 MACD 히스토그램은 **끝난 주**만으로 계산한다. 진행 중인 주를 넣으면
주초에는 한 주의 일부만 반영되어 히스토그램 기울기가 낮게 나온다.
조건 ①의 주가만 오늘 종가를 쓴다.
보조 필터로만 쓴다. 스캔 후보를 걸러내거나 룰셋 점수를 바꾸지 않는다.

세 조건
  ① 주가가 20주 이동평균선 위에 있다
  ② 20주선이 상승 중이다           (4주 전 값보다 높다)
  ③ 주봉 MACD 히스토그램이 상승 중이거나 0선 위에 있다  (책의 표현 그대로)
     상승 여부(w_macd_hist_rising)와 0선 위 여부(w_macd_hist_pos)는 따로도 싣는다.
     기울기만 보면 일봉 조정이 몇 주 이어질 때 ③이 먼저 꺼져서,
     제2스크린(조정 대기)과 함께 성립하기 어렵다.

아래 임계값은 모두 **잠정값**이다. 백테스트로 확인한 값이 아니다.

산출 지표
  w_ma20, w_ma20_slope_pct, w_above_ma20, w_ma20_rising
  w_macd_hist, w_macd_hist_rising, w_macd_hist_pos
  w_hist_ok    조건 ③ 충족 여부
  tide_count   충족한 조건 수 (0~3). 판정할 수 없는 조건이 있으면 None
  tide_ok      세 조건 모두 충족
"""
from __future__ import annotations

import pandas as pd

MA_WEEKS = 20
SLOPE_WEEKS = 4
MACD_FAST, MACD_SLOW, MACD_SIGNAL = 12, 26, 9
# EMA 는 초기값 영향이 남는다. 느린 EMA 기간의 약 2배가 지나야 값을 쓴다.
MACD_MIN_WEEKS = 52

KEYS = ("w_ma20", "w_ma20_slope_pct", "w_above_ma20", "w_ma20_rising",
        "w_macd_hist", "w_macd_hist_rising", "w_macd_hist_pos", "w_hist_ok", "tide_count", "tide_ok")


def weekly_close(df: pd.DataFrame) -> pd.Series | None:
    """끝난 주의 주봉 종가. 마지막 일봉이 금요일 전이면 그 주는 진행 중이므로 뺀다."""
    if not isinstance(df.index, pd.DatetimeIndex) or df.empty:
        return None
    w = df["close"].resample("W-FRI").last().dropna()
    if len(w) and df.index[-1].normalize() < w.index[-1]:
        w = w.iloc[:-1]
    return w


def macd_hist(close: pd.Series) -> pd.Series:
    fast = close.ewm(span=MACD_FAST, adjust=False).mean()
    slow = close.ewm(span=MACD_SLOW, adjust=False).mean()
    macd = fast - slow
    return macd - macd.ewm(span=MACD_SIGNAL, adjust=False).mean()


def compute(df: pd.DataFrame) -> dict:
    m: dict = {k: None for k in KEYS}
    w = weekly_close(df)
    if w is None or len(w) < MA_WEEKS + SLOPE_WEEKS:
        return m

    ma = w.rolling(MA_WEEKS).mean()
    now, prev = float(ma.iloc[-1]), float(ma.iloc[-1 - SLOPE_WEEKS])
    m["w_ma20"] = round(now, 4)
    m["w_ma20_slope_pct"] = round((now / prev - 1) * 100, 2) if prev > 0 else None
    m["w_above_ma20"] = bool(float(df["close"].iloc[-1]) > now)
    m["w_ma20_rising"] = bool(now > prev)

    if len(w) >= MACD_MIN_WEEKS:
        h = macd_hist(w)
        m["w_macd_hist"] = round(float(h.iloc[-1]), 4)
        m["w_macd_hist_rising"] = bool(h.iloc[-1] > h.iloc[-2])
        m["w_macd_hist_pos"] = bool(h.iloc[-1] > 0)

    hist_ok = None if m["w_macd_hist"] is None else bool(m["w_macd_hist_rising"] or m["w_macd_hist_pos"])
    m["w_hist_ok"] = hist_ok
    conds = (m["w_above_ma20"], m["w_ma20_rising"], hist_ok)
    if all(c is not None for c in conds):
        m["tide_count"] = sum(conds)
        m["tide_ok"] = bool(all(conds))
    return m
