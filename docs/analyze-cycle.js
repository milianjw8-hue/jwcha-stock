/* 주식시장 사이클 5국면 진단 (책 부록3 '주식시장 사이클 체크리스트')
 *   상승 초기 → 상승 중기 → 상승 과열 → 조정 → 침체
 *
 * 지수 하나의 일봉(+국내면 외국인·기관 수급)으로 국면마다 '맞는 항목 수'를 센다.
 * 점수 = (맞음 1 + 애매 0.5) / (판정한 항목 수). 답하지 않은 직접 확인 항목은 분모에서 뺀다.
 * 가장 높은 국면을 고르고, 같으면 맞은 항목이 많은 쪽, 그래도 같으면 권장 주식 비중이 낮은 국면(침체>조정>초기>과열>중기).
 * 예외: 과열은 중기 조건을 함께 갖기 쉬워, 과열 항목이 2개 이상 맞으면 중기보다 과열을 고른다.
 * 최고 점수가 0.5 미만이면 '애매'로 표시하고 가장 가까운 국면을 함께 보여 준다.
 * 기준값은 CY_DEFAULTS 에 있고 분석 화면의 '판정 기준값'에서 바꿀 수 있다.
 */
(function (root) {
"use strict";
var E = root.AnalyzeEngine || (typeof require !== "undefined" ? require("./analyze-engine.js") : null);

var CY_DEFAULTS = {
  cyBreakLookback: 10,  // 최근 며칠 안의 60·120일선 돌파를 '초기 돌파'로 보나
  cyPriorWeak: 40,      // 돌파 전 며칠을 보고 '오랜 하락·횡보'를 판단하나
  cyPriorBelow: 70,     // 그 기간 중 이평선 아래 종가 비율 %, 이 이상이면 오랜 약세
  cyBreakVol: 1.5,      // 돌파일 거래량 / 직전 20일 평균
  cyValUp: 30,          // 20일 평균 거래대금이 바닥 대비 몇 % 늘었나
  cyValBase: 120,       // 바닥을 찾는 기간(일)
  cyFlowStreak: 3,      // 외국인 또는 기관 연속 순매수 일수
  cyHaBull: 7,          // 최근 10일 중 하이킨아시 양봉 수
  cyHot: 115,           // 20일 이격도 과열
  cyHot2: 120,          // 추가 비중 축소 경고
  cyClimaxDays: 5,      // 최근 며칠 안의 '역대급 거래량'을 보나
  cyClimaxBase: 120,    // 역대급 = 이 기간 최대 거래량
  cyAtrX: 1.5,          // 20일선 이탈 폭이 ATR×이 값 이상이면 추세 이탈
  cyAtr1: 1.0,          // 이 이하면 관망
  cy2Day: 2,            // 2거래일 법칙
  cyValDown: 50,        // 20일 평균 거래대금이 과열기(최근 250일 최대) 대비 이 % 이하
  cyMinConf: 0.5,       // 이 점수 미만이면 '애매'
  cyMinJudged: 3        // 판정 항목이 이보다 적은 국면은, 항목이 충분한 국면이 기준을 넘으면 뒤로 민다
};

var PHASES = [
  { key: "early", label: "상승 초기", stock: [20, 30], cash: [70, 80],
    strategy: "선도 종목 탐색, 작은 비중으로 탐색적 매수",
    trap: "'아직 일찍이다', '또 속는 거 아냐'라는 의심이 들어요. 작은 비중으로 시작하는 용기가 필요해요." },
  { key: "mid", label: "상승 중기", stock: [50, 70], cash: [30, 50],
    strategy: "추세 추종, 적극 매수",
    trap: "'조정이 오면 어떡하지' 하다가 일찍 팔아 버리기 쉬워요. 20일선이 살아 있는 한 추세는 유효해요." },
  { key: "hot", label: "상승 과열", stock: [30, 50], cash: [50, 70],
    strategy: "수익 실현, 신규 매수 자제, 추격 매수 금지",
    trap: "FOMO(나만 뒤처질까 하는 두려움)가 가장 커요. 고점의 역대급 거래량은 마지막 불꽃일 수 있어요." },
  { key: "corr", label: "조정", stock: [10, 30], cash: [70, 90],
    strategy: "리스크 관리, 손절 엄격 (60일선 이탈 시 주식 20% 이하, 2거래일 법칙)",
    trap: "'일시적 조정이니 버티자', '바닥이니 물타기' 하기 쉬워요. 회복 신호를 확인한 뒤 들어가요." },
  { key: "bear", label: "침체", stock: [10, 20], cash: [80, 90],
    strategy: "현금 보유, 다음 사이클 준비",
    trap: "조급함과 포기 사이를 오가요. 지금은 매매가 아니라 관찰할 때예요." }
];
var CAUTION = ["bear", "corr", "early", "hot", "mid"];   // 점수가 같으면 권장 주식 비중이 낮은 국면부터

// 직접 확인 항목 (시장 전체 공통, 국내·미국 따로 저장)
var MANUAL = {
  early: [{ id: "cy_e_lead", text: "선도 종목 2~3개가 시장보다 먼저 오르며 신고가를 낸다" },
          { id: "cy_e_mood", text: "뉴스·커뮤니티 분위기는 아직 비관적이거나 무관심하다" }],
  mid:   [{ id: "cy_m_sec", text: "주도 섹터가 2주 이상 꾸준히 오른다" }],
  hot:   [{ id: "cy_h_you", text: "주변에서 '너도 주식 해'라는 말을 듣는다" },
          { id: "cy_h_rec", text: "주식에 관심 없던 사람이 종목을 추천한다" },
          { id: "cy_h_diff", text: "'이번은 다르다'는 말이 들린다" }],
  corr:  [{ id: "cy_c_lead", text: "선도 종목도 함께 떨어진다" }],
  bear:  [{ id: "cy_b_quiet", text: "주변에서 주식 이야기가 사라졌다" }]
};

// ── 작은 계산 ──────────────────────────────────────────
function smaAt(a, p, back) { var L = a.length - 1 - (back || 0); if (L < p - 1) return null; var s = 0; for (var i = L - p + 1; i <= L; i++) s += a[i]; return s / p; }
function maAtIdx(a, p, i) { if (i < p - 1) return null; var s = 0; for (var k = i - p + 1; k <= i; k++) s += a[k]; return s / p; }
function valArr(s) { return s.c.map(function (c, i) { return c * (s.v[i] || 0); }); }
function hasVol(s) { var n = s.v.length, z = 0; for (var i = Math.max(0, n - 60); i < n; i++) if (s.v[i] > 0) z++; return z >= 40; }
function atr(s, p) {
  var n = s.c.length; if (n < p + 1) return null; var t = 0;
  for (var i = n - p; i < n; i++) t += Math.max(s.h[i] - s.l[i], Math.abs(s.h[i] - s.c[i - 1]), Math.abs(s.l[i] - s.c[i - 1]));
  return t / p;
}
function sumLast(a, n) { if (!a || a.length < n) return null; var t = 0; for (var i = a.length - n; i < a.length; i++) t += a[i]; return t; }
function streak(a) { var k = 0; for (var i = a.length - 1; i >= 0 && a[i] > 0; i--) k++; return k; }
function fmt(x, d) { return x == null || !isFinite(x) ? "–" : Number(x).toLocaleString("ko-KR", { maximumFractionDigits: d == null ? 1 : d }); }
function it(id, text, kind, state, note) { return { id: id, text: text, kind: kind, state: state || "unknown", note: note || "" }; }
function manualItem(m, ans) {
  var a = ans[m.id];
  return it(m.id, m.text, "manual", a === "yes" ? "ok" : a === "no" ? "no" : "unknown", a ? "" : "직접 확인해 주세요.");
}
// 자료가 없는 자동 항목은 직접 답으로 대신한다
function autoOr(x, ans) {
  if (x.state !== "unknown") return x;
  var a = ans[x.id];
  x.kind = "manual";
  x.state = a === "yes" ? "ok" : a === "no" ? "no" : "unknown";
  x.note = (x.note ? x.note + " " : "") + (a ? "" : "자료가 없어 직접 확인해 주세요.");
  return x;
}

// ── 국면별 판정 ────────────────────────────────────────
function early(s, f, ans, cfg) {
  var c = s.c, n = c.length, items = [], br = null;
  [60, 120].forEach(function (p) {
    if (br) return;
    for (var k = n - 1; k >= Math.max(p, n - cfg.cyBreakLookback); k--) {
      var m = maAtIdx(c, p, k), m0 = maAtIdx(c, p, k - 1);
      if (m == null || m0 == null || !(c[k] > m && c[k - 1] <= m0)) continue;
      var below = 0, cnt = 0;
      for (var j = Math.max(p - 1, k - cfg.cyPriorWeak); j < k; j++) { var mj = maAtIdx(c, p, j); if (mj == null) continue; cnt++; if (c[j] < mj) below++; }
      if (cnt >= 20 && below / cnt * 100 >= cfg.cyPriorBelow && c[n - 1] > smaAt(c, p)) br = { p: p, k: k, weak: Math.round(below / cnt * 100) };
      break;
    }
  });
  items.push(it("cy_e1", "오랜 하락·횡보 뒤 60일선 또는 120일선을 종가로 돌파", "auto", br ? "ok" : "no",
    br ? s.d[br.k] + " " + br.p + "일선 돌파 (돌파 전 " + cfg.cyPriorWeak + "일 중 " + br.weak + "%가 선 아래)" : "최근 " + cfg.cyBreakLookback + "거래일 안에 그런 돌파가 없어요."));
  var vol = hasVol(s);
  if (br && vol) {
    var av = 0; for (var q = br.k - 20; q < br.k; q++) av += s.v[q]; av /= 20;
    var x = av ? s.v[br.k] / av : null;
    items.push(it("cy_e2", "돌파일 거래량이 20일 평균의 " + cfg.cyBreakVol + "배 이상", "auto", x == null ? "unknown" : x >= cfg.cyBreakVol ? "ok" : "no", x == null ? "" : fmt(x, 2) + "배"));
  } else items.push(it("cy_e2", "돌파일 거래량이 20일 평균의 " + cfg.cyBreakVol + "배 이상", "auto", vol ? "na" : "unknown", vol ? "돌파가 없어 따지지 않아요." : "거래량 자료가 부족해요."));
  if (vol) {
    var va = valArr(s), now = smaAt(va, 20), low = null;
    for (var b = 0; b < cfg.cyValBase && n - 1 - b >= 19; b++) { var a = smaAt(va, 20, b); if (low == null || a < low) low = a; }
    var up = low ? (now / low - 1) * 100 : null;
    items.push(it("cy_e3", "20일 평균 거래대금이 바닥 대비 " + cfg.cyValUp + "% 이상 증가", "auto", up == null ? "unknown" : up >= cfg.cyValUp ? "ok" : "no",
      up == null ? "" : "최근 " + cfg.cyValBase + "일 바닥 대비 " + (up >= 0 ? "+" : "") + fmt(up) + "%"));
  } else items.push(it("cy_e3", "20일 평균 거래대금이 바닥 대비 " + cfg.cyValUp + "% 이상 증가", "auto", "unknown", "거래량 자료가 부족해요."));
  var fs = f && f.d && f.d.length >= 5 ? Math.max(streak(f.foreign), streak(f.inst)) : null;
  items.push(autoOr(it("cy_e4", "기관·외국인 " + cfg.cyFlowStreak + "일 이상 연속 순매수", "auto", fs == null ? "unknown" : fs >= cfg.cyFlowStreak ? "ok" : "no",
    fs == null ? "" : "외국인 " + streak(f.foreign) + "일 · 기관 " + streak(f.inst) + "일 연속"), ans));
  MANUAL.early.forEach(function (m) { items.push(manualItem(m, ans)); });
  return items;
}

function mid(s, f, ans, cfg, ha) {
  var c = s.c, items = [];
  var a5 = smaAt(c, 5), a20 = smaAt(c, 20), a60 = smaAt(c, 60), a120 = smaAt(c, 120);
  var al = a120 == null ? "unknown" : (a5 > a20 && a20 > a60 && a60 > a120) ? "ok" : "no";
  items.push(it("cy_m1", "이동평균선 정배열 (5 > 20 > 60 > 120일)", "auto", al, a120 == null ? "자료가 부족해요." : ""));
  if (hasVol(s)) {
    var va = valArr(s), now = smaAt(va, 20), prev = smaAt(va, 20, 20);
    var ch = prev ? (now / prev - 1) * 100 : null;
    items.push(it("cy_m2", "거래대금이 계속 늘어난다 (20일 평균, 한 달 전 대비)", "auto", ch == null ? "unknown" : ch > 0 ? "ok" : "no", ch == null ? "" : (ch >= 0 ? "+" : "") + fmt(ch) + "%"));
  } else items.push(it("cy_m2", "거래대금이 계속 늘어난다", "auto", "unknown", "거래량 자료가 부족해요."));
  var n = c.length, bull = 0, nl = 0;
  for (var i = Math.max(0, n - 10); i < n; i++) { if (ha.c[i] > ha.o[i]) { bull++; if (Math.min(ha.o[i], ha.c[i]) - ha.l[i] <= Math.abs(ha.c[i]) * 1e-9) nl++; } }
  items.push(it("cy_m3", "하이킨아시 양봉 우위 (아랫꼬리 없는 양봉 연속)", "auto", bull >= cfg.cyHaBull ? "ok" : bull >= 5 ? "warn" : "no",
    "최근 10일 중 양봉 " + bull + "개, 아랫꼬리 없는 양봉 " + nl + "개"));
  var f10 = f && f.d && f.d.length >= 10 ? sumLast(f.foreign, 10) + sumLast(f.inst, 10) : null;
  items.push(autoOr(it("cy_m4", "기관·외국인 순매수 지속 (10일 합계)", "auto", f10 == null ? "unknown" : f10 > 0 ? "ok" : "no",
    f10 == null ? "" : "10일 합계 " + fmt(f10, 0) + "억 원"), ans));
  MANUAL.mid.forEach(function (m) { items.push(manualItem(m, ans)); });
  return items;
}

function hot(s, f, ans, cfg) {
  var c = s.c, n = c.length, items = [], m20 = smaAt(c, 20), d = m20 ? c[n - 1] / m20 * 100 : null;
  items.push(it("cy_h1", "20일 이격도 " + cfg.cyHot + " 이상", "auto", d == null ? "unknown" : d >= cfg.cyHot ? "ok" : "no",
    d == null ? "" : "이격도 " + fmt(d) + (d >= cfg.cyHot2 ? " · " + cfg.cyHot2 + " 넘음, 비중 추가 축소" : "")));
  var climax = null;
  if (hasVol(s) && n > cfg.cyClimaxBase) {
    var vmax = 0; for (var i = n - cfg.cyClimaxBase; i < n; i++) vmax = Math.max(vmax, s.v[i]);
    var hi = 0; for (var k = n - 60; k < n; k++) hi = Math.max(hi, s.h[k]);
    var A = atr(s, 14);
    for (var t = n - cfg.cyClimaxDays; t < n; t++) {
      if (s.v[t] < vmax || s.h[t] < hi * 0.97) continue;   // 고점 부근에서 나온 최대 거래량
      var rg = s.h[t] - s.l[t], body = s.c[t] - s.o[t], wick = s.h[t] - Math.max(s.o[t], s.c[t]);
      var bigBull = rg > 0 && body / rg >= 0.7 && A && rg >= A * 1.5, longWick = rg > 0 && wick / rg >= 0.5;
      if (bigBull || longWick) climax = { d: s.d[t], kind: bigBull ? "장대양봉" : "긴 윗꼬리" };
    }
    items.push(it("cy_h2", "고점 부근 역대급 거래량 + 장대양봉 또는 긴 윗꼬리", "auto", climax ? "ok" : "no",
      climax ? climax.d + " " + cfg.cyClimaxBase + "일 최대 거래량, " + climax.kind : "최근 " + cfg.cyClimaxDays + "거래일에 없어요."));
  } else items.push(it("cy_h2", "고점 부근 역대급 거래량 + 장대양봉 또는 긴 윗꼬리", "auto", "unknown", "거래량 자료가 부족해요."));
  var turn = null;
  if (f && f.d && f.d.length >= 20) turn = sumLast(f.foreign, 5) < 0 && sumLast(f.inst, 5) < 0 && (sumLast(f.foreign, 20) + sumLast(f.inst, 20)) > 0;
  items.push(autoOr(it("cy_h3", "기관·외국인 매도 전환 (5일 순매도, 그 전엔 순매수)", "auto", turn == null ? "unknown" : turn ? "ok" : "no",
    turn == null ? "" : "5일 합계 외국인 " + fmt(sumLast(f.foreign, 5), 0) + "억 · 기관 " + fmt(sumLast(f.inst, 5), 0) + "억"), ans));
  MANUAL.hot.forEach(function (m) { items.push(manualItem(m, ans)); });
  return items;
}

function corr(s, f, ans, cfg) {
  var c = s.c, n = c.length, items = [], m20 = smaAt(c, 20), L = c[n - 1];
  var below = m20 != null && L < m20, days = 0;
  if (below) { while (days < 60 && n - 1 - days >= 19 && c[n - 1 - days] < smaAt(c, 20, days)) days++; }
  items.push(it("cy_c1", "20일선을 종가로 이탈", "auto", m20 == null ? "unknown" : !below ? "no" : days <= 20 ? "ok" : "no",
    !below ? "20일선 위예요." : "이탈 " + days + "거래일째" + (days > 20 ? " (오래 이어져 침체 쪽일 수 있어요)" : "")));
  items.push(it("cy_c2", cfg.cy2Day + "거래일 안에 20일선을 되찾지 못함 (" + cfg.cy2Day + "거래일 법칙)", "auto",
    !below ? "no" : days >= cfg.cy2Day ? "ok" : "warn", !below ? "" : days >= cfg.cy2Day ? "회복 못 함" : "아직 지켜보는 중"));
  var A = atr(s, 14), gap = below && A ? (m20 - L) / A : null;
  items.push(it("cy_c3", "이탈 폭이 ATR×" + cfg.cyAtrX + " 이상 (추세 이탈)", "auto",
    gap == null ? (below ? "unknown" : "no") : gap >= cfg.cyAtrX ? "ok" : "warn",
    gap == null ? "" : "ATR의 " + fmt(gap, 2) + "배" + (gap <= cfg.cyAtr1 ? " · 1배 이하라 관망" : gap < cfg.cyAtrX ? " · 경계" : " · 추세 이탈")));
  var a5 = smaAt(c, 5);
  items.push(it("cy_c4", "5일선이 20일선 아래", "auto", m20 == null ? "unknown" : a5 < m20 ? "ok" : "no"));
  var f5 = f && f.d && f.d.length >= 5 ? sumLast(f.foreign, 5) + sumLast(f.inst, 5) : null;
  items.push(autoOr(it("cy_c5", "기관·외국인 매도 우위 (5일 합계)", "auto", f5 == null ? "unknown" : f5 < 0 ? "ok" : "no",
    f5 == null ? "" : "5일 합계 " + fmt(f5, 0) + "억 원"), ans));
  MANUAL.corr.forEach(function (m) { items.push(manualItem(m, ans)); });
  return { items: items, trendBreak: gap != null && gap >= cfg.cyAtrX && days >= cfg.cy2Day, gap: gap, days: below ? days : 0 };
}

function bear(s, f, ans, cfg, ha, board) {
  var c = s.c, n = c.length, items = [];
  var a5 = smaAt(c, 5), a20 = smaAt(c, 20), a60 = smaAt(c, 60), a120 = smaAt(c, 120);
  items.push(it("cy_b1", "이동평균선 역배열 (120 > 60 > 20 > 5일)", "auto", a120 == null ? "unknown" : (a120 > a60 && a60 > a20 && a20 > a5) ? "ok" : "no"));
  if (hasVol(s)) {
    var va = valArr(s), now = smaAt(va, 20), mx = 0;
    for (var b = 0; b < 250 && n - 1 - b >= 19; b++) mx = Math.max(mx, smaAt(va, 20, b));
    var r = mx ? now / mx * 100 : null;
    items.push(it("cy_b2", "20일 평균 거래대금이 과열기 대비 " + cfg.cyValDown + "% 이하", "auto", r == null ? "unknown" : r <= cfg.cyValDown ? "ok" : "no",
      r == null ? "" : "최근 250일 최대의 " + fmt(r, 0) + "%"));
  } else items.push(it("cy_b2", "거래대금 급감", "auto", "unknown", "거래량 자료가 부족해요."));
  var k = 0;
  for (var i = n - 1; i >= n - 2; i--) if (ha.c[i] < ha.o[i] && ha.h[i] - Math.max(ha.o[i], ha.c[i]) <= Math.abs(ha.c[i]) * 1e-9) k++;
  items.push(it("cy_b3", "하이킨아시 윗꼬리 없는 음봉 연속", "auto", k >= 2 ? "ok" : k === 1 ? "warn" : "no", "최근 2일 중 " + k + "일"));
  var bs = board && board.length ? board.every(function (x) { return x.ret20 <= 0; }) : null;
  items.push(autoOr(it("cy_b4", "뚜렷한 주도 섹터가 없다 (모든 섹터 20일 수익률 0 이하)", "auto", bs == null ? "unknown" : bs ? "ok" : "no",
    bs == null ? "" : bs ? "모든 섹터가 20일 하락" : "오르는 섹터가 있어요"), ans));
  MANUAL.bear.forEach(function (m) { items.push(manualItem(m, ans)); });
  return items;
}

function score(items) {
  var ok = 0, warn = 0, no = 0;
  items.forEach(function (x) { if (x.state === "ok") ok++; else if (x.state === "warn") warn++; else if (x.state === "no") no++; });
  var den = ok + warn + no;
  return { ok: ok, warn: warn, no: no, judged: den, total: items.length, ratio: den ? (ok + warn * 0.5) / den : 0 };
}

// series: 지수 일봉, opts: {flow, board, answers, cfg, id, name}
function diagnose(series, opts) {
  opts = opts || {};
  var cfg = Object.assign({}, CY_DEFAULTS, opts.cfg || {}), ans = opts.answers || {}, f = opts.flow || null;
  if (!series || !series.c || series.c.length < 130) return { ok: false, id: opts.id, name: opts.name, text: "국면을 판정할 자료가 부족해요 (130거래일 필요)." };
  var ha = E.heikinAshi(series.o, series.h, series.l, series.c);
  var co = corr(series, f, ans, cfg);
  var lists = { early: early(series, f, ans, cfg), mid: mid(series, f, ans, cfg, ha), hot: hot(series, f, ans, cfg), corr: co.items, bear: bear(series, f, ans, cfg, ha, opts.board) };
  var phases = PHASES.map(function (p) { var sc = score(lists[p.key]); return Object.assign({}, p, { items: lists[p.key], score: sc }); });
  var ranked = phases.slice().sort(function (a, b) {
    if (b.score.ratio !== a.score.ratio) return b.score.ratio - a.score.ratio;
    if (b.score.ok !== a.score.ok) return b.score.ok - a.score.ok;
    return CAUTION.indexOf(a.key) - CAUTION.indexOf(b.key);
  });
  // 판정된 항목이 적은 국면이 비율만 높아 이기지 않게 한다.
  // 판정 항목이 cyMinJudged개 이상이고 점수가 기준 이상인 국면이 있으면 그중에서 고른다. 없으면 전체에서 고른다.
  var solid = ranked.filter(function (p) { return p.score.judged >= cfg.cyMinJudged && p.score.ratio >= cfg.cyMinConf; });
  var best = solid.length ? solid[0] : ranked[0];
  // 과열은 중기의 조건(정배열·거래대금 증가·양봉·수급)을 대개 함께 갖는다.
  // 그래서 중기가 1등이어도 과열 항목이 2개 이상 맞고 과열 점수가 기준 이상이면 과열로 본다.
  var hotP = phases.filter(function (p) { return p.key === "hot"; })[0];
  if (best.key === "mid" && hotP.score.ok >= 2 && hotP.score.ratio >= cfg.cyMinConf) best = hotP;
  var sure = best.score.ratio >= cfg.cyMinConf;
  var m20 = smaAt(series.c, 20), d20 = m20 ? series.c[series.c.length - 1] / m20 * 100 : null;
  var warns = [];
  if (d20 != null && d20 >= cfg.cyHot2) warns.push("20일 이격도 " + fmt(d20) + ": " + cfg.cyHot2 + "을 넘었어요. 주식 비중을 더 줄일 때예요.");
  if (co.trendBreak) warns.push("20일선 아래로 ATR의 " + fmt(co.gap, 2) + "배 벌어진 채 " + co.days + "거래일째예요. 추세 이탈로 봐요.");
  var c = series.c, a60 = smaAt(c, 60);
  if (a60 && c[c.length - 1] < a60 && (best.key === "corr" || best.key === "bear")) warns.push("60일선 아래예요. 책 기준으로 주식 비중을 20% 이하로 줄여요.");
  return { ok: true, id: opts.id, name: opts.name, asof: series.d[series.d.length - 1],
    phase: best.key, label: best.label, sure: sure, ratio: best.score.ratio, met: best.score.ok, judged: best.score.judged, total: best.score.total,
    guide: { stock: best.stock, cash: best.cash, strategy: best.strategy, trap: best.trap },
    text: (sure ? "" : "애매 · 가장 가까운 국면 ") + best.label + " (" + best.score.ok + "/" + best.score.judged + "개 맞음)",
    phases: phases, warns: warns, trendBreak: co.trendBreak, disp20: d20, flowAvailable: !!(f && f.d && f.d.length) };
}

// 1단계(시장)에 주는 영향: 과열 → 진행을 대기로, 조정 → 대기(추세 이탈이면 중단), 침체 → 중단. 애매하면 영향 없음.
function effect(cy) {
  if (!cy || !cy.ok || !cy.sure) return null;
  if (cy.phase === "hot") return { cap: "wait", why: "시장 국면이 상승 과열이에요. 신규 매수는 자제하고 추격 매수는 하지 않아요." };
  if (cy.phase === "corr") return cy.trendBreak ? { cap: "stop", why: "시장 국면이 조정이고 20일선 추세가 깨졌어요. 손절을 엄격히 하고 신규 매수는 쉬어요." }
    : { cap: "wait", why: "시장 국면이 조정이에요. 회복 신호(20일선 회복)를 확인한 뒤 들어가요." };
  if (cy.phase === "bear") return { cap: "stop", why: "시장 국면이 침체예요. 현금을 지키며 다음 사이클을 준비해요." };
  return null;
}

function snapshot(cy) {
  if (!cy || !cy.ok) return null;
  return { id: cy.id, name: cy.name, asof: cy.asof, phase: cy.phase, label: cy.label, sure: cy.sure, met: cy.met, judged: cy.judged,
    stockMax: cy.guide.stock[1] };
}

// ── 브라우저: 시장 국면 불러오기 ───────────────────────
// 국내: 코스피·코스닥, 미국: S&P 500·나스닥. 첫째 지수가 판단 기준.
function marketIndices(mkt, yahoo) {
  return mkt === "kr" ? (/\.KQ$/.test(yahoo || "") ? ["^KQ11", "^KS11"] : ["^KS11", "^KQ11"]) : ["^GSPC", "^IXIC"];
}
function cutSeries(s, date) {
  if (!s || !date) return s;
  var n = s.d.length; while (n > 0 && s.d[n - 1] > date) n--;
  var out = {}; Object.keys(s).forEach(function (k) { out[k] = s[k]; });
  ["d", "o", "h", "l", "c", "v"].forEach(function (k) { if (s[k]) out[k] = s[k].slice(0, n); });
  return out;
}
function cutFlow(f, date) {
  if (!f || !date) return f;
  var n = f.d.length; while (n > 0 && f.d[n - 1] > date) n--;
  return { d: f.d.slice(0, n), foreign: f.foreign.slice(0, n), inst: f.inst.slice(0, n) };
}
var MKEY = "jwcha-cycle";
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
function getAnswers(mkt) { return lsGet(MKEY)[mkt] || {}; }
function setAnswers(mkt, a) { var all = lsGet(MKEY); all[mkt] = a; try { localStorage.setItem(MKEY, JSON.stringify(all)); } catch (e) { /* 무시 */ } }
function getCfgCY() { var c = root.AnalyzeData ? root.AnalyzeData.getCfg() : {}; return Object.assign({}, CY_DEFAULTS, c); }
function getJ(url) { return fetch(url + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }

// opts: {date, yahoo, board(있으면 그대로 씀)}
function loadMarket(mkt, opts) {
  var D = root.AnalyzeData; opts = opts || {};
  var ids = marketIndices(mkt, opts.yahoo), date = opts.date || null, cfg = getCfgCY();
  return Promise.all([Promise.all(ids.map(function (x) { return D.loadSeries(x); })), getJ("analyze/flows.json"),
    opts.board ? null : getJ("analyze/sectors.json")]).then(function (R) {
    var boardP = opts.board ? Promise.resolve(opts.board) : Promise.all(((R[2] && R[2][mkt]) || []).map(function (s) {
      return D.loadSeries(E.canon(s.id)).then(function (x) {
        x = cutSeries(x, date); if (!x || x.c.length < 21) return null;
        return { id: s.id, name: s.name, ret20: (x.c[x.c.length - 1] / x.c[x.c.length - 21] - 1) * 100 };
      });
    })).then(function (b) { return b.filter(Boolean); });
    return boardP.then(function (board) {
      var ans = getAnswers(mkt);
      var list = ids.map(function (x, i) {
        var fl = R[1] && R[1].market ? cutFlow(R[1].market[x], date) : null;
        return diagnose(cutSeries(R[0][i], date), { id: x, name: E.INDEX[x].name, flow: fl, board: board, answers: ans, cfg: cfg });
      });
      return { market: mkt, main: list[0], list: list, answers: ans, board: board };
    });
  });
}

var API = { CY_DEFAULTS: CY_DEFAULTS, PHASES: PHASES, MANUAL: MANUAL, diagnose: diagnose, effect: effect, snapshot: snapshot,
  loadMarket: loadMarket, marketIndices: marketIndices, getAnswers: getAnswers, setAnswers: setAnswers,
  _t: { atr: atr, score: score } };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzeCycle = API;
})(this);
