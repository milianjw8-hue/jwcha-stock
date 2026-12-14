/* 주식매매 첫 번째 규칙 · 건강한 시장의 세 가지 조건 (책 1장, 표 1-1)
 *   ① 지수가 50일선 위에 있다
 *   ② 50일선의 기울기가 위를 향한다
 *   ③ 200일선의 기울기도 위를 향한다
 *   3개 충족: 매수 가능한 시장 · 2개: 신중하게, 소액으로만 · 1개: 쉬는 것이 전략
 *   0개는 책에 없다. 1개보다 나쁜 상태라 '쉬는 것이 전략'으로 본다.
 *
 * 표 1-1 순서(2단계 50일선 위? → 3단계 50일선 기울기 위? → 4단계 200일선 기울기 위?)도 함께 보여 준다.
 * 기울기 = 이동평균의 오늘 값과 N거래일 전 값의 차이(%). 횡보 범위 안이면 '옆으로 누움'(충족 아님).
 * ③ 200일선 기울기는 그랜빌 판정과 같은 기준(엔진의 maLong·slopeLag·slopeFlat)으로 잰다.
 *   두 카드가 같은 날 200일선 방향을 서로 다르게 말하지 않게 하기 위해서다.
 * ② 50일선 기울기를 재는 기간과 횡보 범위는 책에 없어 임시 기준값이다 (HL_DEFAULTS).
 *
 * 탑다운 점검표 1단계보다 먼저 본다. '쉬는 것이 전략'이면 1단계를 중단으로 낮춘다.
 */
(function (root) {
"use strict";
var E = root.AnalyzeEngine || require("./analyze-engine.js");

var HL_DEFAULTS = {
  hlFast: 50,         // 책: 50일선
  hlFastDays: 10,     // 임시: 50일선 기울기를 몇 거래일 전과 비교하나
  hlFastFlat: 0.2     // 임시: 50일선 변화가 ±이 % 안이면 옆으로 누움
  // 200일선은 엔진 기준값을 쓴다: maLong(200), slopeLag(20), slopeFlat(±0.5%)
};
function slowCfg() { var D = E.DEFAULTS; return { maLong: D.maLong, slopeLag: D.slopeLag, slopeFlat: D.slopeFlat }; }

var LEVELS = {
  buy:     { label: "매수 가능한 시장", tone: "good", cls: "go", act: "세 가지 모두 충족이에요. 매수할 수 있는 시장이에요." },
  careful: { label: "신중하게, 소액으로만", tone: "warn", cls: "warn", act: "두 가지만 충족이에요. 들어가더라도 신중하게, 소액으로만 접근해요." },
  rest:    { label: "쉬는 것이 전략", tone: "bad", cls: "bad", act: "한 가지 이하만 충족이에요. 매수를 쉬고 현금을 지켜요." }
};

function smaAt(a, p, back) { var L = a.length - 1 - (back || 0); if (L < p - 1) return null; var s = 0; for (var i = L - p + 1; i <= L; i++) s += a[i]; return s / p; }
function fmt(x, d) { return x == null || !isFinite(x) ? "–" : Number(x).toLocaleString("ko-KR", { maximumFractionDigits: d == null ? 1 : d }); }
function sgn(x, d) { return x == null || !isFinite(x) ? "–" : (x > 0 ? "+" : "") + x.toFixed(d == null ? 2 : d); }
function dir(pct, flat) { return pct == null ? "unknown" : pct > flat ? "up" : pct < -flat ? "down" : "flat"; }
var DIR_TXT = { up: "위로", flat: "옆으로 누움", down: "아래로", unknown: "자료 없음" };

// series: 지수 일봉 {d,c,...}, opts: {id, name, cfg}
function check(series, opts) {
  opts = opts || {};
  var cfg = Object.assign({}, HL_DEFAULTS, slowCfg(), opts.cfg || {});
  // 200일선 기울기 = 엔진(그랜빌)과 같은 값
  cfg.hlSlow = cfg.maLong; cfg.hlSlowDays = cfg.slopeLag; cfg.hlSlowFlat = cfg.slopeFlat;
  var need = cfg.hlSlow + cfg.hlSlowDays;
  if (!series || !series.c || series.c.length < need) {
    return { ok: false, id: opts.id, name: opts.name, text: "건강한 시장 조건을 볼 자료가 부족해요 (" + need + "거래일 필요)." };
  }
  var c = series.c, close = c[c.length - 1];
  var f0 = smaAt(c, cfg.hlFast), f1 = smaAt(c, cfg.hlFast, cfg.hlFastDays);
  var s0 = smaAt(c, cfg.hlSlow), s1 = smaAt(c, cfg.hlSlow, cfg.hlSlowDays);
  var fPct = f0 && f1 ? (f0 / f1 - 1) * 100 : null, sPct = s0 && s1 ? (s0 / s1 - 1) * 100 : null;
  var fDir = dir(fPct, cfg.hlFastFlat), sDir = dir(sPct, cfg.hlSlowFlat);
  var gap = f0 ? (close / f0 - 1) * 100 : null;
  var conds = [
    { id: "h1", text: "① 지수가 " + cfg.hlFast + "일선 위에 있다", met: close > f0,
      note: "종가 " + fmt(close, 2) + " · " + cfg.hlFast + "일선 " + fmt(f0, 2) + " (" + sgn(gap, 1) + "%)" },
    { id: "h2", text: "② " + cfg.hlFast + "일선의 기울기가 위를 향한다", met: fDir === "up",
      note: DIR_TXT[fDir] + " · " + cfg.hlFastDays + "거래일 전보다 " + sgn(fPct) + "% (횡보 범위 ±" + cfg.hlFastFlat + "%)" },
    { id: "h3", text: "③ " + cfg.hlSlow + "일선의 기울기도 위를 향한다", met: sDir === "up",
      note: DIR_TXT[sDir] + " · " + cfg.hlSlowDays + "거래일 전보다 " + sgn(sPct) + "% (횡보 범위 ±" + cfg.hlSlowFlat + "%)" }
  ];
  var count = conds.filter(function (x) { return x.met; }).length;
  var level = count === 3 ? "buy" : count === 2 ? "careful" : "rest";
  // 표 1-1 순서: 처음 걸리는 단계에서 멈춘다
  var path;
  if (!conds[0].met) path = { step: 2, act: "매수 보류", text: "표 1-1 2단계에서 멈춤: 지수가 " + cfg.hlFast + "일선 아래예요. 매수 보류." };
  else if (!conds[1].met) path = { step: 3, act: "매수 보류", text: "표 1-1 3단계에서 멈춤: " + cfg.hlFast + "일선이 " + DIR_TXT[fDir] + "이에요. 매수 보류." };
  else if (!conds[2].met) path = { step: 4, act: "매수 자제", text: "표 1-1 4단계: " + cfg.hlSlow + "일선이 " + DIR_TXT[sDir] + "이에요. 매수 자제." };
  else path = { step: 4, act: "관심 두기", text: "표 1-1 4단계까지 통과: 200일선도 위로 향해요. 관심 두기." };
  var L = LEVELS[level];
  return { ok: true, id: opts.id, name: opts.name, asof: series.d[series.d.length - 1],
    count: count, level: level, label: L.label, tone: L.tone, cls: L.cls, act: L.act,
    text: count + "/3 충족 · " + L.label, conds: conds, path: path,
    close: close, ma50: f0, ma200: s0, slope50: fPct, slope200: sPct, dir50: fDir, dir200: sDir, cfg: cfg };
}

// 탑다운 1단계에 주는 영향: 쉬는 것이 전략 → 중단. 신중 → 진행은 막지 않고 소액 경고만.
function effect(h) {
  if (!h || !h.ok) return null;
  if (h.level === "rest") return { cap: "stop", why: "첫 번째 규칙 · 건강한 시장 조건 " + h.count + "/3 (" + h.name + "). 쉬는 것이 전략이에요." };
  if (h.level === "careful") return { cap: null, note: "첫 번째 규칙 · 건강한 시장 조건 2/3이라 소액으로만 들어가요." };
  return null;
}

function snapshot(h) {
  if (!h || !h.ok) return null;
  return { id: h.id, name: h.name, asof: h.asof, count: h.count, level: h.level, label: h.label,
    conds: h.conds.map(function (x) { return { id: x.id, met: x.met }; }), path: h.path.act,
    slope50: h.slope50 == null ? null : Math.round(h.slope50 * 100) / 100,
    slope200: h.slope200 == null ? null : Math.round(h.slope200 * 100) / 100 };
}

function getCfgHL() { var c = root.AnalyzeData ? root.AnalyzeData.getCfg() : {}; return Object.assign({}, HL_DEFAULTS, slowCfg(), c); }

var API = { HL_DEFAULTS: HL_DEFAULTS, LEVELS: LEVELS, check: check, effect: effect, snapshot: snapshot, getCfg: getCfgHL };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzeHealth = API;
})(this);
