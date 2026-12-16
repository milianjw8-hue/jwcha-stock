#!/usr/bin/env python3
"""삼중 스크린의 제2스크린(일봉 조정)과 단계 상태.

제1스크린(주봉, tide.py)을 통과한 종목에서 일봉 조정을 찾는다.

주봉 통과 여부(screen_gate)는 이렇게 본다.
  · 20주선 위, 20주선 상승: **지금** 기준
  · 주봉 MACD 히스토그램: **조정이 시작되기 전(최근 20거래일 고가 시점)** 기준
조정이 진행되면 주봉 히스토그램은 자연히 꺾인다. 지금 값으로 보면 조정 대기와
동시에 성립하기 어렵다. 책의 순서(조류를 확인한 뒤 조정을 기다린다)를 따른 것이다.
제3스크린(1시간봉 진입)은 분봉 자료가 없어 계산하지 않는다. '준비' 상태가 되면
사용자가 1시간봉 차트에서 직접 확인한다.

보조 필터로만 쓴다. 후보 선정·룰셋 점수·손절 규칙은 바꾸지 않는다.
아래 임계값은 모두 **잠정값**이다. 백테스트로 확인한 값이 아니다.

스토캐스틱은 슬로 14-3-3 이다 (책에 기간이 없어 정한 값).
  원시 %K = (종가 - 14일 최저가) / (14일 최고가 - 14일 최저가) × 100
  %K = 원시 %K 의 3일 평균,  %D = %K 의 3일 평균

상태 (screen_state)
  out    주봉 통과 조건(screen_gate) 미충족 — 대상 아님
  pre    주봉 통과, 조정 전
  wait   조정 중 · 스토캐스틱 과매도 · 20일선 부근 — 진입 대기
  ready  대기 조건에서 %K 가 %D 를 상향 돌파 — 1시간봉 확인
  None   주봉 자료 부족으로 판정 불가

산출 지표
  stoch_k, stoch_d, stoch_oversold, stoch_cross_up
  stoch_bull_div   강세 다이버전스 (참고용. 저점 판정 방식에 따라 달라진다)
  pullback_pct     최근 20거래일 고가 대비 하락률 (%)
  pullback_low     그 고가 이후의 최저가 — 손절 참고선
  screen_state, screen_label
"""
from __future__ import annotations

import numpy as np
import pandas as pd

import tide

STOCH_N, STOCH_K, STOCH_D = 14, 3, 3
OVERSOLD = 30.0
HIGH_LOOKBACK = 20        # 조정의 기준이 되는 최근 고가 구간
PULLBACK_MIN_PCT = 3.0    # 최근 고가에서 3% 이상 내려오면 조정으로 본다
NEAR_MA20_PCT = 3.0       # 20일선과 ±3% 이내면 '부근'
READY_ABOVE_MA20_PCT = 5.0  # 반등이 시작된 뒤에는 20일선 위 5% 까지 허용
RECENT_BARS = 5           # 과매도·교차를 '최근'으로 보는 구간
CROSS_BARS = 2            # %K 의 %D 상향 돌파를 인정하는 최근 봉 수
DIV_LOOKBACK = 40         # 다이버전스를 찾는 구간
DIV_SWING = 3             # 앞뒤 3봉보다 낮으면 저점

LABELS = {"out": "대상 아님(주봉 미통과)", "pre": "조정 전", "wait": "진입 대기(조정 중)",
          "ready": "준비 — 1시간봉 확인"}
KEYS = ("screen_gate", "stoch_k", "stoch_d", "stoch_oversold", "stoch_cross_up", "stoch_bull_div",
        "pullback_pct", "pullback_low", "screen_state", "screen_label")


def stochastic(df: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    lo = df["low"].rolling(STOCH_N).min()
    hi = df["high"].rolling(STOCH_N).max()
    rng = (hi - lo).where((hi - lo) > 0)
    raw = (df["close"] - lo) / rng * 100
    k = raw.rolling(STOCH_K).mean()
    return k, k.rolling(STOCH_D).mean()


def _bull_divergence(close: np.ndarray, k: np.ndarray) -> bool:
    """최근 두 저점에서 종가는 낮아지고 %K 는 높아졌는가."""
    n = len(close)
    start = max(DIV_SWING, n - DIV_LOOKBACK)
    lows = [i for i in range(start, n - DIV_SWING)
            if close[i] == close[i - DIV_SWING:i + DIV_SWING + 1].min()]
    if len(lows) < 2:
        return False
    a, b = lows[-2], lows[-1]
    if b - a < DIV_SWING or np.isnan(k[a]) or np.isnan(k[b]):
        return False
    return bool(close[b] < close[a] and k[b] > k[a])


def compute(df: pd.DataFrame, t: dict) -> dict:
    """df: open/high/low/close/volume, 과거→현재. t: tide.compute(df) 결과."""
    m: dict = {key: None for key in KEYS}
    n = len(df)
    if n < max(STOCH_N + STOCH_K + STOCH_D, HIGH_LOOKBACK + 1) + RECENT_BARS:
        return m

    k, d = stochastic(df)
    kv, dv = k.to_numpy(), d.to_numpy()
    if np.isnan(kv[-1]) or np.isnan(dv[-1]):
        return m
    m["stoch_k"], m["stoch_d"] = round(float(kv[-1]), 1), round(float(dv[-1]), 1)
    m["stoch_oversold"] = bool(kv[-1] <= OVERSOLD)
    above = kv > dv
    cross = bool(above[-1] and not above[-1 - CROSS_BARS:-1].all())
    m["stoch_cross_up"] = cross
    m["stoch_bull_div"] = _bull_divergence(df["close"].to_numpy(dtype=float), kv)

    close = float(df["close"].iloc[-1])
    win = df["high"].iloc[-HIGH_LOOKBACK:]
    peak_pos = n - HIGH_LOOKBACK + int(win.to_numpy().argmax())
    peak = float(win.max())
    m["pullback_pct"] = round((1 - close / peak) * 100, 2) if peak > 0 else None
    m["pullback_low"] = round(float(df["low"].iloc[peak_pos:].min()), 4)

    ma20 = float(df["close"].rolling(20).mean().iloc[-1])
    gap = (close / ma20 - 1) * 100 if ma20 > 0 else None
    # 조정의 깊이는 최근 며칠 중 가장 낮았던 종가로 본다 (반등이 시작된 뒤에도 조정이 있었음을 인정)
    trough = float(df["close"].iloc[-RECENT_BARS:].min())
    pulled = peak > 0 and (1 - trough / peak) * 100 >= PULLBACK_MIN_PCT
    oversold_recent = bool(np.nanmin(kv[-RECENT_BARS:]) <= OVERSOLD)

    # 주봉 통과: 추세는 지금, 히스토그램은 조정 시작 전 기준
    hist_at_peak = tide.compute(df.iloc[:peak_pos + 1])["w_hist_ok"]
    parts = (t.get("w_above_ma20"), t.get("w_ma20_rising"), hist_at_peak)
    gate = None if any(p is None for p in parts) else bool(all(parts))
    m["screen_gate"] = gate

    if gate is None:
        state = None
    elif not gate:
        state = "out"
    elif gap is None:
        state = "pre"
    elif pulled and oversold_recent and cross and -NEAR_MA20_PCT <= gap <= READY_ABOVE_MA20_PCT:
        state = "ready"
    elif pulled and m["stoch_oversold"] and abs(gap) <= NEAR_MA20_PCT:
        state = "wait"
    else:
        state = "pre"
    m["screen_state"] = state
    m["screen_label"] = LABELS.get(state)
    return m


def quick(raw: pd.DataFrame, cols: dict[str, str]) -> dict | None:
    """스캔 유니버스용: 원본 일봉에서 삼중 스크린 상태만 빠르게 낸다. 실패하면 None."""
    try:
        df = raw.rename(columns=cols)[["open", "high", "low", "close", "volume"]].dropna()
        t = tide.compute(df)
        s = compute(df, t)
    except Exception:
        return None
    if s["screen_state"] not in ("wait", "ready"):
        return None
    return {"state": s["screen_state"], "stoch_k": s["stoch_k"], "pullback_pct": s["pullback_pct"],
            "pullback_low": s["pullback_low"], "bull_div": s["stoch_bull_div"]}
