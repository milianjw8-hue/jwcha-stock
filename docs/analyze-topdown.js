/* 탑다운 매매 5단계 실전 점검표
 *   1 시장 → 2 섹터 → 3 종목 → 4 진입 조건(타이밍) → 5 손절 기준(리스크) → 최종 관문(사고 과정 자가 점검)
 *
 * 단계마다 진행(go) · 대기(wait) · 중단(stop) 을 낸다. 앞 단계가 진행이 아니면 뒤 단계는 회색으로 두고,
 * 모든 단계가 진행일 때만 '진입 가능'이다. 직접 확인할 항목이 비어 있으면 그 단계는 대기다.
 *
 * 항목 상태: ok(맞음) · no(아님) · warn(애매) · unknown(자료 없음/아직 답 안 함) · na(해당 없음)
 * 자동 판정 기준값은 TD_DEFAULTS 에 있고 분석 화면의 '판정 기준값'에서 바꿀 수 있다 (책 기준값이 기본).
 * 판정 규칙은 각 stageN 함수 머리 주석에 적었다.
 */
(function (root) {
"use strict";
var E = root.AnalyzeEngine || (typeof require !== "undefined" ? require("./analyze-engine.js") : null);
var C = root.AnalyzeCycle || (typeof require !== "undefined" ? require("./analyze-cycle.js") : null);
var H = root.AnalyzeHealth || (typeof require !== "undefined" ? require("./analyze-health.js") : null);

var TD_DEFAULTS = {
  tdVixHigh: 30,        // VIX 종가가 이 값 이상이면 '변동성 과도' (책에는 숫자가 없어 임시값)
  tdFlowStreak: 3,      // 외국인 또는 기관 연속 순매수 일수 (시장·종목)
  tdSecFlowDays: 5,     // 섹터 수급 연속 유입 일수 (책: 5일 이상)
  tdTopN: 3,            // 주도 섹터 = 20일 수익률 상위 N
  tdPeers: 3,           // 섹터 내 동반 상승 종목 수
  tdHot: 115,           // 20일 이격도 과열 기준
  tdStockRank: 2,       // 섹터 내 20일 상승률 순위 이 안이면 '최강'
  tdMinValueKRW: 50,    // 일 거래대금 하한, 억 원 (20일 평균)
  tdMinValueUSD: 20,    // 일 거래대금 하한, 백만 달러 (책에 없어 임시값)
  tdSupportBand: 3,     // 이평선 '부근' 범위, %
  tdVolX: 1.5,          // 진입일 거래량 / 20일 평균
  tdRR: 2,              // 최소 손익비 (손절 1 : 목표 2)
  tdPosMin: 10, tdPosMax: 20,  // 계좌 대비 투입 비중 %
  tdPosHard: 30,        // 원칙 14: 최대 확신이 있어도 넘기지 않는 비중 %
  tdAcctLoss: 2,        // 원칙 15: 한 번 매매에서 잃을 수 있는 최대 금액, 계좌의 %
  tdMa200: 200          // 원칙 04: 지수가 이 이평선 아래면 역추세 매매
};
// 사용자에게는 항목 번호가 아니라 항목 내용을 보여준다
function labels(items, ids) {
  return ids.map(function (k) {
    var it = items.filter(function (x) { return x.id === k; })[0];
    return it ? "'" + it.text.replace(/^원칙 \d+ · /, "").replace(/\s*\([^)]*\)/g, "") + "'" : k;
  }).join(", ");
}
var VERDICT = { go: "진행", wait: "대기", stop: "중단" };
var STATE_TXT = { ok: "맞음", no: "아님", warn: "애매", unknown: "확인 필요", na: "해당 없음" };
var BASIS = ["20일선 이탈", "60일선 이탈", "지지선 붕괴", "전저점 이탈", "하이킨아시 음봉 전환", "기타"];
var GATE = [
  { id: "g1", text: "이 종목을 사는 근거를 세 문장 안으로 설명할 수 있다" },
  { id: "g2", text: "내 근거가 틀렸다고 판단할 조건을 미리 정해 두었다" },
  { id: "g3", text: "최근 이 종목의 부정적인 뉴스·분석을 일부러 찾아봤다" },
  { id: "g4", text: "'이 주식은 무조건 오른다'는 확신이 점점 강해지고 있지 않다" },
  { id: "g5", text: "지금 매수는 분석의 결과다 (손실을 만회하려는 조급함이 아니다)" }
];

// ── 작은 계산 ──────────────────────────────────────────
function smaAt(a, p, back) { var L = a.length - 1 - (back || 0); if (L < p - 1) return null; var s = 0; for (var i = L - p + 1; i <= L; i++) s += a[i]; return s / p; }
function retN(c, n, back) { var L = c.length - 1 - (back || 0); return (L >= n && c[L - n]) ? (c[L] / c[L - n] - 1) * 100 : null; }
function disp20(c) { var m = smaAt(c, 20); return m ? c[c.length - 1] / m * 100 : null; }
function avgValue(s, n) {     // 최근 n일 평균 거래대금 (종가 × 거래량)
  var L = s.c.length - 1; if (L < n - 1) return null; var t = 0;
  for (var i = L - n + 1; i <= L; i++) t += s.c[i] * (s.v[i] || 0);
  return t / n;
}
function maState(c, a, b, d) {  // 정배열 ok / 역배열 no / 그 밖 warn
  var x = smaAt(c, a), y = smaAt(c, b), z = smaAt(c, d);
  if (x == null || y == null || z == null) return "unknown";
  return (x > y && y > z) ? "ok" : (x < y && y < z) ? "no" : "warn";
}
function aboveState(c) {        // 20·60일선 둘 다 위 ok / 둘 다 아래 no / 그 밖 warn
  var L = c[c.length - 1], a = smaAt(c, 20), b = smaAt(c, 60);
  if (a == null || b == null) return "unknown";
  return (L > a && L > b) ? "ok" : (L < a && L < b) ? "no" : "warn";
}
function worst(states) {        // 여러 지수의 상태를 하나로: 하나라도 no 면 no … 모두 ok 여야 ok
  if (!states.length || states.indexOf("unknown") >= 0) return "unknown";
  if (states.every(function (s) { return s === "ok"; })) return "ok";
  if (states.every(function (s) { return s === "no"; })) return "no";
  return "warn";
}
function streak(a) { var k = 0; for (var i = a.length - 1; i >= 0 && a[i] > 0; i--) k++; return k; }
function sumLast(a, n) { var s = 0; for (var i = Math.max(0, a.length - n); i < a.length; i++) s += a[i]; return s; }
function flowState(f, cfg) {    // 외국인 또는 기관 연속 순매수 → ok, 둘 다 5일 합계 순매도 → no
  if (!f || !f.d || f.d.length < 5) return { state: "unknown" };
  var sf = streak(f.foreign), si = streak(f.inst), best = Math.max(sf, si);
  var out = sumLast(f.foreign, 5) < 0 && sumLast(f.inst, 5) < 0;
  return { state: best >= cfg.tdFlowStreak ? "ok" : out ? "no" : "warn", foreign: sf, inst: si,
    note: "외국인 " + sf + "일 · 기관 " + si + "일 연속 순매수 (5일 합계 외국인 " + sumLast(f.foreign, 5).toFixed(0) + "억 · 기관 " + sumLast(f.inst, 5).toFixed(0) + "억)" };
}
function cutFlow(f, date) {
  if (!f || !date) return f;
  var n = f.d.length; while (n > 0 && f.d[n - 1] > date) n--;
  return { d: f.d.slice(0, n), foreign: f.foreign.slice(0, n), inst: f.inst.slice(0, n) };
}
function cutTo(series, date) {
  if (!series) return null;
  var n = series.d.length;
  if (date) while (n > 0 && series.d[n - 1] > date) n--;
  if (n < 30) return null;
  var out = { id: series.id, name: series.name, yahoo: series.yahoo, currency: series.currency };
  ["d", "o", "h", "l", "c", "v"].forEach(function (k) { out[k] = series[k].slice(0, n); });
  return out;
}
function fmt(x, d) { return x == null || isNaN(x) ? "–" : x.toLocaleString("ko-KR", { maximumFractionDigits: d == null ? 1 : d }); }
function sgn(x) { return x == null || isNaN(x) ? "–" : (x > 0 ? "+" : "") + x.toFixed(1); }
function item(id, text, kind, state, note) { return { id: id, text: text, kind: kind, state: state || "unknown", note: note || "" }; }
function manual(id, text, ans, note) {
  var a = ans[id];
  return item(id, text, "manual", a === "yes" ? "ok" : a === "no" ? "no" : "unknown", note);
}
// 자동 자료가 없으면 직접 답으로 대신한다
function autoOr(it, ans) {
  if (it.state !== "unknown") return it;
  var a = ans[it.id];
  it.kind = "manual";
  it.state = a === "yes" ? "ok" : a === "no" ? "no" : "unknown";
  it.note = (it.note ? it.note + " · " : "") + "자동 자료가 없어 직접 확인해요.";
  return it;
}
function has(items, id, st) { return items.some(function (x) { return x.id === id && x.state === st; }); }
function st(items, id) { var x = items.filter(function (y) { return y.id === id; })[0]; return x ? x.state : "unknown"; }
function pendingManual(items) { return items.filter(function (x) { return x.kind === "manual" && x.state === "unknown"; }).length; }

// ── 1단계 시장 ─────────────────────────────────────────
// 진행: 주요 지수 20·60일선 위 + 5>20>60 정배열 + 주도 수급 + (국내면) 미국 지수 우호 + VIX 과도 아님
// 중단: 주요 지수가 20·60일선 아래이면서 역배열, 또는 20·60일선 아래이면서 외국인·기관 순매도
// 대기: 그 밖 (이평선 근처 횡보·방향 불명확)
function stage1(ctx, ans, cfg) {
  var idx = ctx.indices.filter(function (x) { return x.series; });
  var names = ctx.indices.map(function (x) { return x.name; }).join("·");
  var aS = ctx.indices.map(function (x) { return x.series ? aboveState(x.series.c) : "unknown"; });
  var mS = ctx.indices.map(function (x) { return x.series ? maState(x.series.c, 5, 20, 60) : "unknown"; });
  var items = [], cy = ctx.cycle || null, hl = ctx.health || null;
  // 지수 자료가 종목보다 늦게 끝나면 알린다 (야후의 국내 지수 일봉이 하루 늦게 채워지는 날이 있다). 판정에는 넣지 않는다.
  var sd = ctx.stock && ctx.stock.series && ctx.stock.series.d, sAsof = sd && sd[sd.length - 1];
  var lag = idx.filter(function (x) { var d = x.series.d; return sAsof && d && d.length && d[d.length - 1] < sAsof; });
  if (lag.length) items.push(item("m_date", "지수 자료 기준일", "auto", "na",
    lag.map(function (x) { return x.name + " " + x.series.d[x.series.d.length - 1]; }).join(" · ") + " 종가까지예요. 종목은 " + sAsof +
    " 종가라 시장 판정이 하루 이상 늦을 수 있어요."));
  if (hl && hl.ok) items.push(item("h0", "첫 번째 규칙 · 건강한 시장 (" + hl.name + ")", "auto",
    hl.level === "buy" ? "ok" : hl.level === "careful" ? "warn" : "no", hl.text + " · " + hl.path.text));
  if (cy && cy.ok) items.push(item("m0", "시장 국면 (" + cy.name + ")", "auto",
    cy.phase === "early" || cy.phase === "mid" ? "ok" : cy.phase === "bear" ? "no" : "warn",
    cy.text + " · 권장 주식 비중 " + cy.guide.stock[0] + "~" + cy.guide.stock[1] + "%"));
  items.push(item("m1", "주요 지수(" + names + ")가 20일·60일선 위", "auto", worst(aS),
    ctx.indices.map(function (x, i) { return x.name + " " + ({ ok: "둘 다 위", no: "둘 다 아래", warn: "한쪽만 위", unknown: "자료 없음" })[aS[i]]; }).join(" · ")));
  items.push(item("m2", "지수 이동평균선 정배열 (5일 > 20일 > 60일)", "auto", worst(mS),
    ctx.indices.map(function (x, i) { return x.name + " " + ({ ok: "정배열", no: "역배열", warn: "섞임", unknown: "자료 없음" })[mS[i]]; }).join(" · ")));
  var fl = ctx.market === "kr" ? flowState(ctx.flows && ctx.flows.market && ctx.flows.market[ctx.indices[0].id], cfg) : { state: "unknown" };
  items.push(autoOr(item("m3", "시장 주도 수급 확인 (외국인 또는 기관 연속 순매수)", "auto", fl.state,
    fl.note ? ctx.indices[0].name + " " + fl.note : (ctx.market === "us" ? "미국은 무료 공개 수급 자료가 없어요." : "")), ans));
  if (ctx.market === "kr") {
    var g = ctx.global.map(function (x) { return x.series ? aboveState(x.series.c) : "unknown"; });
    items.push(item("m4", "글로벌 증시(S&P 500·나스닥) 추세 우호", "auto", worst(g),
      ctx.global.map(function (x, i) { return x.name + " 20·60일선 " + ({ ok: "위", no: "아래", warn: "사이", unknown: "자료 없음" })[g[i]]; }).join(" · ")));
  } else items.push(item("m4", "글로벌 증시 추세 우호", "auto", "na", "미국 종목은 위 1번 항목과 같아요."));
  items.push(manual("m5", "시장의 핵심 테마(주도 스토리)가 뚜렷하다", ans));
  var vix = ctx.vix ? ctx.vix.c[ctx.vix.c.length - 1] : null;
  items.push(autoOr(item("m6", "VIX(변동성)가 과도하게 높지 않다", "auto", vix == null ? "unknown" : (vix < cfg.tdVixHigh ? "ok" : "no"),
    vix == null ? "" : "VIX " + fmt(vix) + " (기준 " + cfg.tdVixHigh + " 미만)"), ans));
  var mc = ctx.indices[0].series ? ctx.indices[0].series.c : null, m200 = mc ? smaAt(mc, cfg.tdMa200) : null;
  items.push(item("m7", "원칙 04 · " + ctx.indices[0].name + "가 " + cfg.tdMa200 + "일선 위 (역추세 매매가 아니다)", "auto",
    m200 == null ? "unknown" : mc[mc.length - 1] > m200 ? "ok" : "no",
    m200 == null ? "자료가 부족해요." : mc[mc.length - 1] > m200 ? "" : cfg.tdMa200 + "일선 아래 시장의 매수 신호는 역추세 매매예요. 확률이 낮아요."));

  var v, why;
  if ((st(items, "m1") === "no" && st(items, "m2") === "no") || (st(items, "m1") === "no" && st(items, "m3") === "no")) {
    v = "stop"; why = "지수가 이평선 아래이고 " + (st(items, "m2") === "no" ? "역배열이에요" : "외국인·기관이 순매도예요") + ". 매매를 쉬고 현금 비중을 늘릴 때예요.";
  } else {
    var need = ["m1", "m2", "m3", "m4", "m6", "m7"].filter(function (k) { return ["ok", "na"].indexOf(st(items, k)) < 0; });
    if (st(items, "m5") === "no") need.push("m5");
    if (!need.length && !pendingManual(items)) { v = "go"; why = "지수가 이평선 위·정배열이고 수급이 받쳐줘요."; }
    else {
      v = "wait";
      why = need.length ? "맞지 않는 항목: " + labels(items, need) + ". 방향이 정해질 때까지 관망해요." : "직접 확인할 항목 " + pendingManual(items) + "개가 남았어요.";
    }
  }
  // 첫 번째 규칙: 건강한 시장 조건이 1개 이하면 1단계를 중단으로, 2개면 진행은 두되 소액 경고
  var hf = H && hl ? H.effect(hl) : null;
  if (hf && hf.cap === "stop" && v !== "stop") { v = "stop"; why = hf.why; }
  else if (hf && hf.note && v === "go") why += " " + hf.note;
  // 시장 국면이 과열·조정·침체면 한 단계 낮춘다 (국면이 '애매'면 영향 없음)
  var ef = C && cy ? C.effect(cy) : null;
  if (ef && (v === "go" || (v === "wait" && ef.cap === "stop"))) { v = ef.cap; why = ef.why; }
  return { key: "market", no: "1단계", title: "시장 체크", items: items, verdict: v, why: why,
    core: "지금은 " + (v === "go" ? "공격적으로 매매할 시장" : v === "stop" ? "방어적으로 대응할 시장" : "관망하며 기다릴 시장") + "이에요." };
}

// ── 2단계 섹터 ─────────────────────────────────────────
// 주도 섹터 = 섹터 대표 ETF 20일 수익률 순위 상위 N.
// 진행: 상위 N + 섹터 수급 유입 + 동반 상승 N종목 이상 + 20일 이격도 과열 아님 (주도 섹터가 자주 바뀌면 대기)
// 중단: 모든 섹터 20일 수익률이 0 이하(전 섹터 하락), 또는 이 섹터가 상위 N 밖이면서 시장보다 약함
// 대기: 그 밖
function stage2(ctx, ans, cfg) {
  var b = ctx.board, sec = ctx.sector, items = [];
  var top = b.slice(0, cfg.tdTopN).map(function (x) { return x.name; });
  if (!sec) {
    items.push(item("s1", "주도 섹터(20일 수익률 상위 " + cfg.tdTopN + ")에 속한다", "auto", "unknown", "섹터를 골라야 판정해요."));
    return { key: "sector", no: "2단계", title: "섹터 체크", items: items, verdict: "wait", why: "이 종목의 섹터를 먼저 골라 주세요.",
      core: top.length ? "지금 돈이 가장 빨리 모이는 산업: " + top.join(", ") : "섹터 자료가 아직 없어요." };
  }
  items.push(item("s1", "주도 섹터(20일 수익률 상위 " + cfg.tdTopN + ")에 속한다", "auto", sec.rank ? (sec.rank <= cfg.tdTopN ? "ok" : "no") : "unknown",
    sec.rank ? sec.name + " " + sec.rank + "위 / " + b.length + " · 20일 " + sgn(sec.ret20) + "% (시장 대비 " + sgn(sec.rs20) + "%p)" : "섹터 ETF 자료가 아직 없어요."));
  var sf = ctx.sectorFlow;
  items.push(autoOr(item("s2", "섹터에 기관·외국인 수급이 " + cfg.tdSecFlowDays + "일 이상 연속 유입", "auto",
    sf ? (sf.streak >= cfg.tdSecFlowDays ? "ok" : sf.streak === 0 ? "no" : "warn") : "unknown",
    sf ? "섹터 주요 종목 " + sf.n + "개 합계로 " + sf.streak + "일 연속 순유입 (외국인+기관)" : (ctx.market === "us" ? "미국은 무료 공개 수급 자료가 없어요." : "")), ans));
  items.push(manual("s3", "뉴스·정책·산업 사이클이 이 섹터를 뒷받침한다", ans));
  var pm = ctx.peers;
  items.push(autoOr(item("s4", "섹터 내 주요 종목 " + cfg.tdPeers + "개 이상이 동반 상승", "auto",
    pm && pm.total >= cfg.tdPeers ? (pm.up >= cfg.tdPeers ? "ok" : "no") : "unknown",
    pm ? "주요 종목 " + pm.total + "개 중 " + pm.up + "개가 20일 상승 + 20일선 위" + (pm.names.length ? " (" + pm.names.join(", ") + ")" : "") : ""), ans));
  items.push(item("s5", "섹터 20일 이격도가 과열(" + cfg.tdHot + " 이상)이 아니다", "auto",
    sec.disp20 == null ? "unknown" : (sec.disp20 < cfg.tdHot ? "ok" : "no"), sec.disp20 == null ? "" : (sec.etf || sec.name) + " 20일 이격도 " + fmt(sec.disp20)));

  var v, why, allDown = b.length && b.every(function (x) { return x.ret20 <= 0; });
  if (allDown) { v = "stop"; why = "모든 섹터의 20일 수익률이 0 이하예요. 뚜렷한 주도 섹터가 없어요."; }
  else if (st(items, "s1") === "no" && sec.rs20 != null && sec.rs20 <= 0) { v = "stop"; why = "이 섹터는 주도 섹터가 아니고 시장보다도 약해요."; }
  else {
    var need = ["s1", "s2", "s4", "s5"].filter(function (k) { return st(items, k) !== "ok"; });
    if (st(items, "s3") === "no") need.push("s3");
    var rot = ctx.rotation != null && ctx.rotation <= 1;
    if (!need.length && !pendingManual(items) && !rot) { v = "go"; why = "주도 섹터이고 수급과 동반 상승이 확인돼요."; }
    else {
      v = "wait";
      why = need.length ? "맞지 않는 항목: " + labels(items, need) + "." :
        rot ? "10일 전과 비교해 상위 " + cfg.tdTopN + " 섹터가 " + (cfg.tdTopN - ctx.rotation) + "개 바뀌었어요. 방향이 정해질 때까지 기다려요." :
        "직접 확인할 항목 " + pendingManual(items) + "개가 남았어요.";
    }
  }
  return { key: "sector", no: "2단계", title: "섹터 체크", items: items, verdict: v, why: why,
    core: "지금 돈이 가장 빨리 모이는 산업: " + (top.join(", ") || "자료 없음") + (ctx.rotation != null ? " (10일 전 상위와 " + ctx.rotation + "개 겹침)" : "") };
}

// ── 3단계 종목 ─────────────────────────────────────────
// 진행: 섹터 내 최강 + 거래대금 충분 + 20>60>120 정배열 + 하이킨아시 아랫꼬리 없는 양봉 + 수급 확인
// 중단: 역배열, 20·60일선 둘 다 이탈, 수급 이탈(외국인·기관 둘 다 5일 순매도) 중 하나
// 대기: 그 밖 (정배열이지만 하이킨아시 도지·거래량 감소 등)
function stage3(ctx, ans, cfg) {
  var s = ctx.stock.series, r = ctx.stock.res, items = [];
  var rk = ctx.stockRank;
  items.push(autoOr(item("k1", "섹터 안에서 가장 강한 종목 (20일 상승률 " + cfg.tdStockRank + "위 안)", "auto",
    rk ? (rk.retRank <= cfg.tdStockRank ? "ok" : "no") : "unknown",
    rk ? "상승률 " + rk.retRank + "위 · 거래대금 " + rk.valRank + "위 / " + rk.n + "종목" : ""), ans));
  var val = avgValue(s, 20), kr = ctx.market === "kr";
  var vU = val == null ? null : (kr ? val / 1e8 : val / 1e6), lim = kr ? cfg.tdMinValueKRW : cfg.tdMinValueUSD;
  items.push(item("k2", "일 거래대금이 충분하다 (20일 평균 " + lim + (kr ? "억 원" : "백만 달러") + " 이상)", "auto",
    vU == null ? "unknown" : (vU >= lim ? "ok" : "no"), vU == null ? "" : "20일 평균 " + fmt(vU, 0) + (kr ? "억 원" : "백만 달러")));
  var al = maState(s.c, 20, 60, 120);
  items.push(item("k3", "이동평균선 정배열 (20일 > 60일 > 120일)", "auto", al, ({ ok: "정배열", no: "역배열", warn: "섞임", unknown: "일봉 부족" })[al]));
  var ha = r.ha;
  items.push(item("k4", "하이킨아시 일봉이 양봉(아랫꼬리 없음)", "auto", ha.noLower ? "ok" : ha.doji ? "warn" : "no",
    ha.noLower ? "아랫꼬리 없는 양봉" + (ha.streak > 1 ? " " + ha.streak + "일째" : "") : ha.doji ? "도지형 (몸통 짧음)" : ha.bull ? "양봉이지만 아랫꼬리 있음" : "음봉"));
  items.push(manual("k5", "실적·뉴스·이벤트 등 펀더멘털 재료가 있다", ans));
  var fl = kr ? flowState(ctx.flows && ctx.flows.items && ctx.flows.items[ctx.id], cfg) : { state: "unknown" };
  if (fl.state === "unknown" && ctx.scan && ctx.scan.metrics && ctx.scan.metrics.inst_foreign_buy_streak != null) {
    var bs = ctx.scan.metrics.inst_foreign_buy_streak;
    fl = { state: bs >= cfg.tdFlowStreak ? "ok" : "warn", note: "스캐너 기준 외국인·기관 중 긴 쪽 " + bs + "일 연속 순매수" };
  }
  items.push(autoOr(item("k6", "기관 또는 외국인의 종목 수급이 확인된다", "auto", fl.state, fl.note || (kr ? "" : "미국은 무료 공개 수급 자료가 없어요.")), ans));
  items.push(manual("k7", "핵심 질문 · 이 종목은 섹터를 대표하는 리더(대장주)다", ans));

  var L = s.c[s.c.length - 1], below = smaAt(s.c, 20) != null && L < smaAt(s.c, 20) && L < smaAt(s.c, 60);
  var volDown = r.vol.ratio != null && r.vol.ratio <= r.cfg.volDown;
  var v, why;
  if (al === "no" || below || st(items, "k6") === "no") {
    v = "stop"; why = al === "no" ? "이동평균선이 역배열이에요." : below ? "20일·60일선을 모두 이탈했어요." : "외국인·기관이 모두 팔고 있어요 (수급 이탈).";
    why += " 이 종목은 후보에서 빼요.";
  } else {
    var need = ["k1", "k2", "k3", "k4", "k6"].filter(function (k) { return st(items, k) !== "ok"; });
    ["k5", "k7"].forEach(function (k) { if (st(items, k) === "no") need.push(k); });
    if (!need.length && !volDown && !pendingManual(items)) { v = "go"; why = "섹터 최강·정배열·하이킨아시 양봉·수급이 모두 맞아요."; }
    else {
      v = "wait";
      why = need.length ? "맞지 않는 항목: " + labels(items, need) + ". 추세를 다시 확인한 뒤 판단해요." :
        volDown ? "최근 5일 거래량이 앞선 20일보다 줄었어요. 추세를 다시 확인한 뒤 판단해요." : "직접 확인할 항목 " + pendingManual(items) + "개가 남았어요.";
    }
  }
  return { key: "stock", no: "3단계", title: "종목 체크", items: items, verdict: v, why: why, core: "이 종목은 섹터를 대표하는 리더 종목인가?" };
}

// 손익비 · 손실 계산 (4·5단계 공용). entry 가 비면 최근 종가
function riskCalc(ctx, inp) {
  var close = ctx.stock.series.c[ctx.stock.series.c.length - 1];
  var entry = +inp.entry || close, stop = +inp.stop || null, target = +inp.target || null;
  var rr = (stop && target && entry > stop && target > entry) ? (target - entry) / (entry - stop) : null;
  var bad = stop && stop >= entry;
  var amount = +inp.amount || null, account = +inp.account || null;
  var pct = amount && account ? amount / account * 100 : null;
  var lossPct = stop && entry > stop ? (entry - stop) / entry * 100 : null;
  var loss = lossPct != null && amount ? amount * lossPct / 100 : null;
  return { entry: entry, stop: stop, target: target, rr: rr, badStop: !!bad, amount: amount, account: account, pct: pct,
    lossPct: lossPct, loss: loss, lossOfAccount: loss != null && account ? loss / account * 100 : null };
}

// ── 4단계 진입 조건 ────────────────────────────────────
// 진행: 20·60일선 부근 지지 + 거래량 1.5배 이상 동반 상승 + 20일 이격도 정상 + 손익비 1:2 이상
// 중단: 20일 이격도 과열, 또는 손익비 1:2 미달
// 대기: 그 밖 (대부분 맞지만 거래량 미확인, 손절가·목표가 미입력 등)
// 원칙 09: "[근거] 때문에, [가격]에 매수하고, [목표가]에서 수익 실현하며, [손절가]에서 이탈한다."
function scenario(inp, rc) {
  var reason = (inp.reason || "").trim(), miss = [];
  if (!reason) miss.push("근거");
  if (!(+inp.entry)) miss.push("매수 가격");
  if (!rc.target) miss.push("목표가");
  if (!rc.stop) miss.push("손절가");
  return { ok: !miss.length, missing: miss,
    text: (reason || "[근거]") + " 때문에, " + (+inp.entry ? fmt(+inp.entry, 2) : "[가격]") + "에 매수하고, " +
      (rc.target ? fmt(rc.target, 2) : "[목표가]") + "에서 수익 실현하며, " + (rc.stop ? fmt(rc.stop, 2) : "[손절가]") + "에서 이탈한다." };
}
function stage4(ctx, ans, inp, cfg) {
  var s = ctx.stock.series, r = ctx.stock.res, items = [], n = s.c.length;
  var band = cfg.tdSupportBand / 100, sup = null;
  [20, 60].forEach(function (p) {
    if (sup) return;
    for (var k = 0; k < 3; k++) {
      var m = smaAt(s.c, p, k); if (m == null) continue;
      var i = n - 1 - k;
      if (s.l[i] <= m * (1 + band) && s.c[i] >= m * (1 - band) && s.c[n - 1] >= smaAt(s.c, p)) { sup = p; break; }
    }
  });
  items.push(item("e1", "주가가 20일 또는 60일선 부근에서 지지받는다 (±" + cfg.tdSupportBand + "%, 최근 3일)", "auto", sup ? "ok" : "no",
    sup ? sup + "일선 부근 지지" : "20일선 대비 " + sgn((s.c[n - 1] / smaAt(s.c, 20) - 1) * 100) + "% · 60일선 대비 " + sgn(smaAt(s.c, 60) ? (s.c[n - 1] / smaAt(s.c, 60) - 1) * 100 : null) + "%"));
  var rv = r.vol.rvol, upDay = n > 1 && s.c[n - 1] > s.c[n - 2];
  items.push(item("e2", "거래량이 20일 평균의 " + cfg.tdVolX + "배 이상 동반된 상승", "auto",
    rv == null ? "unknown" : (rv >= cfg.tdVolX && upDay ? "ok" : "no"), rv == null ? "" : "오늘 거래량 " + rv.toFixed(2) + "배 · " + (upDay ? "상승" : "하락·보합")));
  var d20 = disp20(s.c);
  items.push(item("e3", "20일 이격도가 과열(" + cfg.tdHot + " 이상)이 아니다", "auto", d20 == null ? "unknown" : (d20 < cfg.tdHot ? "ok" : "no"), "20일 이격도 " + fmt(d20)));
  var rc = riskCalc(ctx, inp);
  items.push(item("e4", "손익비가 1:" + cfg.tdRR + " 이상", "input", rc.rr == null ? "unknown" : (rc.rr >= cfg.tdRR ? "ok" : "no"),
    rc.badStop ? "손절가가 진입가보다 높아요." : rc.rr == null ? "손절가와 목표가를 넣으면 계산해요." : "손익비 1:" + rc.rr.toFixed(2) + " (진입 " + fmt(rc.entry, 2) + " · 손절 " + fmt(rc.stop, 2) + " · 목표 " + fmt(rc.target, 2) + ")"));
  items.push(manual("e5", "'근거'가 확인된 뒤 정한 '가격'에서 산다", ans));
  var reason = (inp.reason || "").trim(), sc = scenario(inp, rc);
  items.push(item("e6", "원칙 09 · 한 문장 시나리오 ([근거] 때문에 [가격]에 사고 [목표가]에서 팔고 [손절가]에서 나온다)", "input",
    sc.ok ? "ok" : "unknown", sc.ok ? "“" + sc.text + "”" : "비어 있는 칸: " + sc.missing.join(", ") + ". 이 문장을 쓸 수 없으면 사지 않아요."));

  var v, why;
  if (st(items, "e3") === "no") { v = "stop"; why = "20일 이격도가 과열이에요. 이 타이밍은 포기하고 다음 기회를 기다려요."; }
  else if (st(items, "e4") === "no") { v = "stop"; why = rc.badStop ? "손절가가 진입가보다 높아요." : "손익비가 1:" + cfg.tdRR + "에 못 미쳐요. 이 타이밍은 포기해요."; }
  else {
    var need = ["e1", "e2", "e4", "e6"].filter(function (k) { return st(items, k) !== "ok"; });
    if (st(items, "e5") === "no") need.push("e5");
    if (!need.length && !pendingManual(items)) { v = "go"; why = "이평선 지지·거래량·이격도·손익비가 모두 맞아요."; }
    else {
      v = "wait";
      why = need.length === 1 && need[0] === "e2" ? "조건은 대부분 맞지만 거래량이 아직이에요. 거래량을 확인한 뒤 들어가요." :
        need.length ? "맞지 않거나 비어 있는 항목: " + labels(items, need) + "." : "직접 확인할 항목 " + pendingManual(items) + "개가 남았어요.";
    }
  }
  return { key: "entry", no: "4단계", title: "진입 조건 체크", items: items, verdict: v, why: why,
    core: "참고: 3박자(하이킨아시 아랫꼬리 없는 양봉 + 5>20>60>120 정배열 + 거래량 1.5배)는 오늘 " + (r.triple.today ? "충족" : "미충족") + "이에요." };
}

// ── 5단계 손절 기준 ────────────────────────────────────
// 진행: 손절가 숫자 + 기술적 근거 + 손익비 1:2 + 비중 계좌의 10~20% 이내 + 기계적 실행 준비
// 중단: 손절가를 정하지 못함, 또는 손익비 1:2 미달
// 대기: 손절가는 정했지만 감정적으로 실행할 자신이 없음(→ 비중을 절반으로 줄여 진입), 근거·비중 미입력
function stage5(ctx, ans, inp, cfg) {
  var rc = riskCalc(ctx, inp), items = [];
  items.push(item("r1", "손절 가격을 숫자로 정했다 (이 가격을 깨면 판다)", "input", rc.stop && !rc.badStop ? "ok" : rc.badStop ? "no" : "unknown",
    rc.stop ? "손절가 " + fmt(rc.stop, 2) + " (진입가 대비 −" + fmt(rc.lossPct) + "%)" : ""));
  items.push(item("r2", "손절 기준에 기술적 근거가 있다", "input", inp.basis ? "ok" : "unknown", inp.basis || "근거를 골라 주세요."));
  items.push(item("r3", "손익비가 1:" + cfg.tdRR + " 이상", "input", rc.rr == null ? "unknown" : (rc.rr >= cfg.tdRR ? "ok" : "no"), rc.rr == null ? "" : "1:" + rc.rr.toFixed(2)));
  items.push(item("r4", "투입 금액이 계좌의 " + cfg.tdPosMin + "~" + cfg.tdPosMax + "% 이내 (최대 " + cfg.tdPosHard + "%)", "input",
    rc.pct == null ? "unknown" : rc.pct <= cfg.tdPosMax ? "ok" : rc.pct <= cfg.tdPosHard ? "warn" : "no",
    rc.pct == null ? "계좌 규모와 투입 금액을 넣으면 계산해요." : "계좌의 " + fmt(rc.pct) + "%" + (rc.pct < cfg.tdPosMin ? " (작은 편)" : rc.pct > cfg.tdPosHard ? " · 원칙 14 위반" : rc.pct > cfg.tdPosMax ? " (확신이 아주 클 때만)" : "")));
  items.push(manual("r5", "손절 조건이 되면 감정 없이 기계적으로 실행할 준비가 됐다", ans));
  items.push(item("r7", "원칙 15 · 틀리면 잃는 돈이 계좌의 " + cfg.tdAcctLoss + "% 이내", "input",
    rc.lossOfAccount == null ? "unknown" : rc.lossOfAccount <= cfg.tdAcctLoss ? "ok" : "no",
    rc.lossOfAccount == null ? "손절가·투입 금액·계좌 규모를 넣으면 계산해요." : "계좌의 " + fmt(rc.lossOfAccount, 2) + "%"));
  var cy = ctx.cycle, tw = +inp.stockWeight || null;
  if (cy && cy.ok) items.push(item("r6", "매수 뒤 전체 주식 비중이 국면(" + cy.label + ") 권장 최대 " + cy.guide.stock[1] + "% 이내", "input",
    tw == null ? "unknown" : tw <= cy.guide.stock[1] ? "ok" : "no",
    tw == null ? "매수 뒤 전체 주식 비중(%)을 넣어 주세요." : "매수 뒤 주식 비중 " + fmt(tw) + "%"));

  var v, why;
  if (!rc.stop || rc.badStop) { v = "stop"; why = rc.badStop ? "손절가가 진입가보다 높아요." : "손절가를 정하지 못했어요. 이 매매는 하지 않아요."; }
  else if (rc.rr != null && rc.rr < cfg.tdRR) { v = "stop"; why = "손익비가 1:" + cfg.tdRR + "에 못 미쳐요. 이 매매는 하지 않아요."; }
  else if (st(items, "r4") === "no") { v = "stop"; why = "투입 금액이 계좌의 " + cfg.tdPosHard + "%를 넘어요. 한 번의 매매에 계좌를 걸지 않아요."; }
  else if (st(items, "r5") === "no") { v = "wait"; why = "손절가는 정했지만 실행할 자신이 없어요. 비중을 절반으로 줄여서 들어가요."; }
  else if (st(items, "r7") === "no") { v = "wait"; why = "틀리면 계좌의 " + fmt(rc.lossOfAccount, 2) + "%를 잃어요. 투입 금액을 줄여 " + cfg.tdAcctLoss + "% 이내로 맞춰요."; }
  else if (st(items, "r6") === "no") { v = "wait"; why = "국면 권장 주식 비중을 넘어요. 투입 금액을 줄이거나 다른 보유를 줄여요."; }
  else {
    var need = ["r2", "r3", "r4", "r7"].concat(cy && cy.ok ? ["r6"] : []).filter(function (k) { return st(items, k) !== "ok"; });
    if (!need.length && !pendingManual(items)) { v = "go"; why = "손절가·근거·손익비·비중이 모두 정해졌어요."; }
    else { v = "wait"; why = need.length ? "비어 있거나 맞지 않는 항목: " + labels(items, need) + "." : "직접 확인할 항목 " + pendingManual(items) + "개가 남았어요."; }
  }
  var core = rc.stop ? "틀리면 " + fmt(rc.stop, 2) + "에서 나오고, 진입가 대비 −" + fmt(rc.lossPct) + "%" +
    (rc.loss != null ? " · 약 " + fmt(rc.loss, 0) + (ctx.market === "kr" ? "원" : "달러") + (rc.lossOfAccount != null ? " (계좌의 " + fmt(rc.lossOfAccount, 2) + "%)" : "") : "") + "를 잃어요." :
    "이 매매가 틀렸을 때, 어디서 얼마를 잃고 나올지 아직 정하지 않았어요.";
  return { key: "risk", no: "5단계", title: "손절 기준 체크", items: items, verdict: v, why: why, core: core, risk: rc };
}

// ── 최종 관문 ──────────────────────────────────────────
// 진행: 5문항 모두 '답할 수 있음' / 대기: 1~2개 '어려움' → 하루 냉각 뒤 재점검
// 중단: '답 못함' 3개 이상, 또는 '무조건 오른다'는 확신 상태(4번 '아니오')
function stageGate(ans) {
  var items = GATE.map(function (g) {
    var a = ans[g.id];
    return item(g.id, g.text, "gate", a === "yes" ? "ok" : a === "hard" ? "warn" : a === "no" ? "no" : "unknown");
  });
  var no = items.filter(function (x) { return x.state === "no"; }).length;
  var hard = items.filter(function (x) { return x.state === "warn"; }).length;
  var pend = items.filter(function (x) { return x.state === "unknown"; }).length;
  var v, why;
  if (no >= 3 || st(items, "g4") === "no") { v = "stop"; why = st(items, "g4") === "no" ? "'무조건 오른다'는 확신 상태예요. 끼워 맞추기 경고, 매수를 멈춰요." : "답하지 못한 항목이 " + no + "개예요. 매수를 멈춰요."; }
  else if (pend) { v = "wait"; why = "아직 답하지 않은 항목이 " + pend + "개예요."; }
  else if (no + hard) { v = "wait"; why = (no + hard) + "개 항목에서 솔직한 답이 어려워요. 하루 냉각한 뒤 다시 점검해요."; }
  else { v = "go"; why = "다섯 항목 모두 답할 수 있어요."; }
  return { key: "gate", no: "최종 관문", title: "사고 과정 자가 점검", items: items, verdict: v, why: why,
    core: "나는 지금 시장에 동기화하고 있는가, 내 희망을 끼워 맞추고 있는가?" };
}

// ── 전체 ───────────────────────────────────────────────
// store: {answers:{}, inputs:{entry, stop, target, basis, account, amount, reason}}
function evaluate(ctx, store, cfg) {
  cfg = Object.assign({}, TD_DEFAULTS, cfg || {});
  store = store || {};
  var ans = store.answers || {}, inp = store.inputs || {};
  if (ctx.skip) return { skip: true, text: ctx.text };
  var stages = [stage1(ctx, ans, cfg), stage2(ctx, ans, cfg), stage3(ctx, ans, cfg), stage4(ctx, ans, inp, cfg), stage5(ctx, ans, inp, cfg), stageGate(ans)];
  var stopAt = -1;
  stages.forEach(function (s, i) { s.locked = stopAt >= 0; if (stopAt < 0 && s.verdict !== "go") stopAt = i; });
  var allGo = stopAt < 0, first = allGo ? null : stages[stopAt];
  var overall = allGo ? { verdict: "go", tone: "good", text: "모든 단계 진행 · 진입 가능" } :
    { verdict: first.verdict, tone: first.verdict === "stop" ? "bad" : "warn",
      text: first.no + " " + VERDICT[first.verdict] + " · " + first.why };
  var autoGo = stages.slice(0, 3).every(function (s) { return s.verdict === "go"; });
  return { skip: false, stages: stages, allGo: allGo, stopAt: stopAt, overall: overall, layersGo: autoGo, cfg: cfg,
    cycle: ctx.cycle || null, cycles: ctx.cycles || [], health: ctx.health || null, healths: ctx.healths || [],
    scenario: scenario(inp, riskCalc(ctx, inp)) };
}

// 매매일지에 남길 요약 (진입 시점 판정 그대로)
function snapshot(ev, store) {
  if (!ev || ev.skip) return null;
  return { allGo: ev.allGo, overall: ev.overall.text, stopAt: ev.stopAt,
    stages: ev.stages.map(function (s) { return { key: s.key, no: s.no, verdict: s.verdict, why: s.why,
      items: s.items.map(function (x) { return { id: x.id, state: x.state }; }) }; }),
    answers: (store && store.answers) || {}, inputs: (store && store.inputs) || {},
    cycle: C && ev.cycle ? C.snapshot(ev.cycle) : null, health: H && ev.health ? H.snapshot(ev.health) : null, scenario: ev.scenario && ev.scenario.ok ? ev.scenario.text : "" };
}

// ── 저장 (이 기기 브라우저) ────────────────────────────
var STORE_KEY = "jwcha-checklist", PICK_KEY = "jwcha-topdown-pick", ACCT_KEY = "jwcha-account";
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 무시 */ } }
function getStore(id) { var s = lsGet(STORE_KEY)[id] || {}; s.answers = s.answers || {}; s.inputs = s.inputs || {}; if (!s.inputs.account) s.inputs.account = getAccount() || ""; return s; }
function setStore(id, s) { var all = lsGet(STORE_KEY); all[id] = s; lsSet(STORE_KEY, all); if (s.inputs && s.inputs.account) setAccount(s.inputs.account); }
function getAccount() { return lsGet(ACCT_KEY).size || ""; }
function setAccount(v) { lsSet(ACCT_KEY, { size: v }); }
function getPick(id) { return lsGet(PICK_KEY)[id] || {}; }
function setPick(id, patch) { var all = lsGet(PICK_KEY), cur = all[id] || {}; Object.keys(patch).forEach(function (k) { cur[k] = patch[k]; }); all[id] = cur; lsSet(PICK_KEY, all); }
function autoSector(krSector, list) {     // 국내: KIND 업종 이름에 키워드가 있으면 그 섹터
  if (!krSector) return null;
  for (var i = 0; i < list.length; i++) {
    var kw = list[i].keywords || [];
    for (var j = 0; j < kw.length; j++) if (krSector.indexOf(kw[j]) >= 0) return list[i];
  }
  return null;
}
function getCfgTD() { var c = root.AnalyzeData ? root.AnalyzeData.getCfg() : {}; return Object.assign({}, TD_DEFAULTS, c); }

// ── 자료 모으기 (브라우저) ─────────────────────────────
var cacheJ = {};
function j(url) {
  if (cacheJ[url]) return Promise.resolve(cacheJ[url]);
  return fetch(url + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; }).then(function (d) { cacheJ[url] = d; return d; });
}
// opts: {date, krSector}
function build(id, series, res, opts) {
  var D = root.AnalyzeData; opts = opts || {};
  if (E.INDEX[id]) return Promise.resolve({ skip: true, text: "지수는 점검표의 1단계(시장) 자체예요. 종목을 넣으면 5단계 점검표가 나와요." });
  var mkt = E.marketOf(id), date = opts.date || null, cfg = getCfgTD();
  var idxIds = mkt === "kr" ? (/\.KQ$/.test(series.yahoo || "") ? ["^KQ11", "^KS11"] : ["^KS11", "^KQ11"]) : ["^GSPC", "^IXIC"];
  var load = function (x) { return D.loadSeries(x).then(function (s) { return cutTo(s, date); }); };
  return Promise.all([j("analyze/sectors.json"), Promise.all(idxIds.map(load)), Promise.all(["^GSPC", "^IXIC"].map(load)), load("^VIX"),
    j("analyze/flows.json"), date ? null : j(mkt === "kr" ? "results.json" : "results_us.json")]).then(function (R) {
    var secList = (R[0] && R[0][mkt]) || [];
    var ctx = { id: id, market: mkt, date: date,
      indices: idxIds.map(function (x, i) { return { id: x, name: E.INDEX[x].name, series: R[1][i] }; }),
      global: ["^GSPC", "^IXIC"].map(function (x, i) { return { id: x, name: E.INDEX[x].name, series: R[2][i] }; }),
      vix: R[3], scan: null, stock: { series: cutTo(series, date) || series, res: res } };
    var fl = R[4];
    if (fl && date) {
      var fm = {}, fi = {};
      Object.keys(fl.market || {}).forEach(function (k) { fm[k] = cutFlow(fl.market[k], date); });
      Object.keys(fl.items || {}).forEach(function (k) { fi[k] = cutFlow(fl.items[k], date); });
      fl = { market: fm, items: fi };
    }
    ctx.flows = fl;
    if (R[5] && R[5].candidates) ctx.scan = R[5].candidates.filter(function (c) { return String(c.ticker).toUpperCase() === id; })[0] || null;
    var mainC = ctx.indices[0].series ? ctx.indices[0].series.c : null;

    var pick = getPick(id);
    var selfSec = secList.filter(function (s) { return E.canon(s.id) === id; })[0];
    var sec = selfSec || secList.filter(function (s) { return s.id === pick.sector; })[0] ||
      secList.filter(function (s) { return (s.members || []).indexOf(id) >= 0; })[0] || (mkt === "kr" ? autoSector(opts.krSector, secList) : null);
    ctx.sectorHow = !sec ? "none" : selfSec ? "self" : pick.sector === sec.id ? "pick" : "auto";
    ctx.sectorList = secList;

    return Promise.all(secList.map(function (s) { return load(E.canon(s.id)); })).then(function (ss) {
      var board = secList.map(function (s, i) {
        var c = ss[i] ? ss[i].c : null;
        return { id: s.id, name: s.name, etf: s.etf, members: s.members || [],
          ret20: c ? retN(c, 20) : null, ret20prev: c ? retN(c, 20, 10) : null,
          rs20: c && mainC ? retN(c, 20) - retN(mainC, 20) : null, disp20: c ? disp20(c) : null };
      }).filter(function (b) { return b.ret20 != null; });
      board.sort(function (a, b) { return b.ret20 - a.ret20; });
      board.forEach(function (b, i) { b.rank = i + 1; });
      ctx.board = board;
      if (H) {
        var hlCfg = Object.assign({}, H.HL_DEFAULTS, root.AnalyzeData ? root.AnalyzeData.getCfg() : {});
        ctx.healths = ctx.indices.map(function (x) { return H.check(x.series, { id: x.id, name: x.name, cfg: hlCfg }); });
        ctx.health = ctx.healths[0];
      }
      if (C) {
        var cyAns = C.getAnswers(mkt), cyCfg = Object.assign({}, C.CY_DEFAULTS, root.AnalyzeData ? root.AnalyzeData.getCfg() : {});
        ctx.cycles = ctx.indices.map(function (x) {
          return C.diagnose(x.series, { id: x.id, name: x.name, flow: fl && fl.market ? fl.market[x.id] : null, board: board, answers: cyAns, cfg: cyCfg });
        });
        ctx.cycle = ctx.cycles[0];
      }
      var prevTop = board.slice().filter(function (b) { return b.ret20prev != null; }).sort(function (a, b) { return b.ret20prev - a.ret20prev; }).slice(0, cfg.tdTopN).map(function (b) { return b.id; });
      ctx.rotation = prevTop.length === cfg.tdTopN ? board.slice(0, cfg.tdTopN).filter(function (b) { return prevTop.indexOf(b.id) >= 0; }).length : null;
      ctx.sector = sec ? (board.filter(function (b) { return b.id === sec.id; })[0] || { id: sec.id, name: sec.name, etf: sec.etf, members: sec.members || [] }) : null;
      if (!ctx.sector) return ctx;
      var mem = ctx.sector.members.filter(function (m) { return m !== id; });
      return Promise.all(mem.map(load)).then(function (ms) {
        var peers = { total: 0, up: 0, names: [] }, pool = [];
        ms.forEach(function (s, i) {
          if (!s) return;
          peers.total++;
          var up = retN(s.c, 20) > 0 && s.c[s.c.length - 1] > smaAt(s.c, 20);
          if (up) { peers.up++; peers.names.push(s.name || mem[i]); }
          pool.push({ id: mem[i], ret: retN(s.c, 20), val: avgValue(s, 20) });
        });
        ctx.peers = peers.total ? peers : null;
        var me = ctx.stock.series;
        if (pool.length) {
          pool.push({ id: id, ret: retN(me.c, 20), val: avgValue(me, 20) });
          var byRet = pool.slice().sort(function (a, b) { return (b.ret || -1e9) - (a.ret || -1e9); });
          var byVal = pool.slice().sort(function (a, b) { return (b.val || 0) - (a.val || 0); });
          ctx.stockRank = { n: pool.length, retRank: byRet.map(function (x) { return x.id; }).indexOf(id) + 1, valRank: byVal.map(function (x) { return x.id; }).indexOf(id) + 1 };
        }
        // 섹터 수급: 주요 종목(+이 종목이 멤버면 포함)의 외국인+기관 합계 일별 순유입 연속일
        if (mkt === "kr" && fl && fl.items) {
          var codes = ctx.sector.members.filter(function (m) { return fl.items[m]; });
          if (codes.length) {
            var base = fl.items[codes[0]].d, sum = base.map(function (d, k) {
              return codes.reduce(function (t, m) { var f = fl.items[m], x = f.d.indexOf(d); return t + (x >= 0 ? f.foreign[x] + f.inst[x] : 0); }, 0);
            });
            ctx.sectorFlow = { n: codes.length, streak: streak(sum) };
          }
        }
        return ctx;
      });
    });
  });
}

var API = { TD_DEFAULTS: TD_DEFAULTS, VERDICT: VERDICT, STATE_TXT: STATE_TXT, BASIS: BASIS, GATE: GATE,
  evaluate: evaluate, snapshot: snapshot, riskCalc: riskCalc, scenario: scenario, build: build, cutTo: cutTo,
  getStore: getStore, setStore: setStore, getAccount: getAccount, setAccount: setAccount,
  getPick: getPick, setPick: setPick, autoSector: autoSector,
  _t: { aboveState: aboveState, maState: maState, flowState: flowState, smaAt: smaAt, retN: retN } };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzeTopDown = API;
})(this);
