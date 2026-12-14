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
  hlFastFlat: 0.2,    // 임시: 50일선 변화가 ±이 % 안이면 옆으로 누움
  hlConfirm: 2,       // 사용자 선택(12-15): 같은 판정이 이 거래일 수만큼 이어져야 판정을 바꾼다. 1이면 책 그대로
  hlWindow: 60        // 연속 확인을 따라갈 최근 거래일 수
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

// 하루치 조건 판정. back = 며칠 전 (0 = 마지막 날)
function rawAt(c, back, cfg) {
  var L = c.length - 1 - back, close = c[L];
  var f0 = smaAt(c, cfg.hlFast, back), f1 = smaAt(c, cfg.hlFast, back + cfg.hlFastDays);
  var s0 = smaAt(c, cfg.hlSlow, back), s1 = smaAt(c, cfg.hlSlow, back + cfg.hlSlowDays);
  if (f0 == null || f1 == null || s0 == null || s1 == null) return null;
  var fPct = (f0 / f1 - 1) * 100, sPct = (s0 / s1 - 1) * 100;
  var fDir = dir(fPct, cfg.hlFastFlat), sDir = dir(sPct, cfg.hlSlowFlat);
  var met = [close > f0, fDir === "up", sDir === "up"];
  var count = met.filter(Boolean).length;
  return { close: close, f0: f0, s0: s0, fPct: fPct, sPct: sPct, fDir: fDir, sDir: sDir, met: met, count: count,
    level: count === 3 ? "buy" : count === 2 ? "careful" : "rest" };
}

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
  var c = series.c, r = rawAt(c, 0, cfg);
  var close = r.close, f0 = r.f0, s0 = r.s0, fPct = r.fPct, sPct = r.sPct, fDir = r.fDir, sDir = r.sDir;
  var gap = (close / f0 - 1) * 100;
  var conds = [
    { id: "h1", text: "① 지수가 " + cfg.hlFast + "일선 위에 있다", met: r.met[0],
      note: "종가 " + fmt(close, 2) + " · " + cfg.hlFast + "일선 " + fmt(f0, 2) + " (" + sgn(gap, 1) + "%)" },
    { id: "h2", text: "② " + cfg.hlFast + "일선의 기울기가 위를 향한다", met: r.met[1],
      note: DIR_TXT[fDir] + " · " + cfg.hlFastDays + "거래일 전보다 " + sgn(fPct) + "% (횡보 범위 ±" + cfg.hlFastFlat + "%)" },
    { id: "h3", text: "③ " + cfg.hlSlow + "일선의 기울기도 위를 향한다", met: r.met[2],
      note: DIR_TXT[sDir] + " · " + cfg.hlSlowDays + "거래일 전보다 " + sgn(sPct) + "% (횡보 범위 ±" + cfg.hlSlowFlat + "%, 그랜빌 판정과 같은 기준)" }
  ];
  var count = r.count;

  // 연속 확인: 하루 조건이 바뀌었다고 바로 판정을 바꾸지 않는다.
  // 같은 판정이 hlConfirm 거래일 이어져야 바꾼다. 최근 hlWindow 거래일을 처음부터 따라가며 정한다.
  var N = Math.max(1, Math.round(cfg.hlConfirm || 1));
  var raws = [];
  for (var k = Math.min(cfg.hlWindow, c.length - need); k >= 0; k--) { var x = rawAt(c, k, cfg); if (x) raws.push(x.level); }
  var level = raws[0], since = 0;
  for (var i = 1; i < raws.length; i++) {
    if (raws[i] === level) continue;
    var ok = i - N + 1 >= 0;
    for (var j = 0; ok && j < N; j++) if (raws[i - j] !== raws[i]) ok = false;
    if (ok) { level = raws[i]; since = i - N + 1; }
  }
  var days = raws.length - since;   // 확정 판정의 조건이 처음 나온 날부터 오늘까지 (창 안에서)
  var rawLevel = r.level, pending = null;
  if (rawLevel !== level) {
    var run = 0; for (var q = raws.length - 1; q >= 0 && raws[q] === rawLevel; q--) run++;
    pending = { level: rawLevel, label: LEVELS[rawLevel].label, days: run, need: N };
  }

  // 표 1-1 순서: 처음 걸리는 단계에서 멈춘다 (오늘 조건 기준)
  var path;
  if (!conds[0].met) path = { step: 2, act: "매수 보류", text: "표 1-1 2단계에서 멈춤: 지수가 " + cfg.hlFast + "일선 아래예요. 매수 보류." };
  else if (!conds[1].met) path = { step: 3, act: "매수 보류", text: "표 1-1 3단계에서 멈춤: " + cfg.hlFast + "일선이 " + DIR_TXT[fDir] + "이에요. 매수 보류." };
  else if (!conds[2].met) path = { step: 4, act: "매수 자제", text: "표 1-1 4단계: " + cfg.hlSlow + "일선이 " + DIR_TXT[sDir] + "이에요. 매수 자제." };
  else path = { step: 4, act: "관심 두기", text: "표 1-1 4단계까지 통과: 200일선도 위로 향해요. 관심 두기." };
  var L = LEVELS[level];
  var text = L.label + " · 오늘 조건 " + count + "/3";
  var act = L.act;
  if (pending) {
    text += " (" + pending.label + " 쪽 " + pending.days + "일째, " + N + "일 연속이면 바뀜)";
    act = "오늘 조건은 " + count + "/3이라 '" + pending.label + "' 쪽이에요. " + N + "거래일 연속이어야 판정을 바꿔요. 아직 판정은 '" + L.label + "' 그대로예요.";
  } else if (N > 1) {
    act += " 이 판정이 " + (days >= cfg.hlWindow ? cfg.hlWindow + "거래일 넘게" : days + "거래일째") + " 이어지고 있어요.";
  }
  return { ok: true, id: opts.id, name: opts.name, asof: series.d[series.d.length - 1],
    count: count, level: level, rawLevel: rawLevel, pending: pending, days: days, confirm: N,
    label: L.label, tone: L.tone, cls: L.cls, rawCls: LEVELS[rawLevel].cls, act: act,
    text: text, conds: conds, path: path,
    close: close, ma50: f0, ma200: s0, slope50: fPct, slope200: sPct, dir50: fDir, dir200: sDir, cfg: cfg };
}

// 탑다운 1단계에 주는 영향: 쉬는 것이 전략 → 중단. 신중 → 진행은 막지 않고 소액 경고만.
function effect(h) {
  if (!h || !h.ok) return null;
  var today = h.pending ? " (오늘 조건 " + h.count + "/3, " + h.pending.days + "일째라 아직 판정 유지)" : "";
  if (h.level === "rest") return { cap: "stop", why: "첫 번째 규칙 · 건강한 시장 판정 '쉬기' (" + h.name + ")" + today + ". 쉬는 것이 전략이에요." };
  if (h.level === "careful") return { cap: null, note: "첫 번째 규칙 · 건강한 시장 판정 '신중'" + today + "이라 소액으로만 들어가요." };
  return null;
}

function snapshot(h) {
  if (!h || !h.ok) return null;
  return { id: h.id, name: h.name, asof: h.asof, count: h.count, level: h.level, label: h.label,
    rawLevel: h.rawLevel, confirm: h.confirm, pendingDays: h.pending ? h.pending.days : 0,
    conds: h.conds.map(function (x) { return { id: x.id, met: x.met }; }), path: h.path.act,
    slope50: h.slope50 == null ? null : Math.round(h.slope50 * 100) / 100,
    slope200: h.slope200 == null ? null : Math.round(h.slope200 * 100) / 100 };
}

function getCfgHL() { var c = root.AnalyzeData ? root.AnalyzeData.getCfg() : {}; return Object.assign({}, HL_DEFAULTS, slowCfg(), c); }

var API = { HL_DEFAULTS: HL_DEFAULTS, LEVELS: LEVELS, check: check, effect: effect, snapshot: snapshot, getCfg: getCfgHL };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzeHealth = API;
})(this);
