/* 트레이더 생존 원칙 20가지 (책 부록4) — 매매일지 셀프체크와 대시보드 '프로세스 준수율'의 기준
 *
 * check(trade, others) 는 원칙마다 자동으로 알 수 있는 답을 미리 채운다.
 *   상태: yes(지킴) · no(어김) · na(해당 없음) · "" (직접 답할 것)
 *   자동 답은 저장할 때 일지에 남고, 사용자가 바꾼 답이 언제나 우선이다.
 * 자동 근거: 진입 때 남긴 탑다운 점검표 스냅샷(trade.snap.topdown), 매매 계획(trade.plan), 매수·매도 차수, 다른 매매 기록.
 * 프로세스 준수율 = 지킴 / (지킴 + 어김). 해당 없음·미답은 빼고 센다.
 */
(function (root) {
"use strict";

var CATS = [
  { key: "market", name: "시장 원칙", motto: "시장을 먼저 보라" },
  { key: "pick", name: "종목 선택 원칙", motto: "강한 종목만 매매하라" },
  { key: "entry", name: "진입 원칙", motto: "타이밍을 기다려라" },
  { key: "risk", name: "리스크 관리 원칙", motto: "생존이 수익보다 먼저다" },
  { key: "mind", name: "심리 원칙", motto: "감정이 아니라 시스템으로 판단하라" },
  { key: "grow", name: "성장 원칙", motto: "매매가 아니라 복기에서 실력이 만들어진다" }
];
// short: 한눈에 보기 문구, q: 일지 셀프체크 질문(이번 매매에서 지켰나)
var P = [
  { no: "01", cat: "market", short: "시장에 동기화하라", q: "시장을 예측하지 않고 지금 흐름에 맞췄다" },
  { no: "02", cat: "market", short: "사이클에 맞춰 공수를 전환하라", q: "시장 국면의 권장 주식 비중 안에서 매매했다" },
  { no: "03", cat: "market", short: "시장 → 섹터 → 종목 순서를 지켜라", q: "시장·섹터·종목 순서로 확인하고 들어갔다" },
  { no: "04", cat: "market", short: "시장의 방향과 싸우지 마라", q: "지수가 200일선 아래인 역추세 매매가 아니었다" },
  { no: "05", cat: "pick", short: "강한 종목만 매매하라", q: "정배열·거래량 증가·수급 유입을 갖춘 종목이었다" },
  { no: "06", cat: "pick", short: "거래대금이 충분한 종목을 선택하라", q: "일 거래대금이 기준(국내 50억 원) 이상이었다" },
  { no: "07", cat: "pick", short: "주도 섹터의 리더 종목을 우선하라", q: "주도 섹터에 속한 종목이었다" },
  { no: "08", cat: "pick", short: "뉴스보다 수급과 차트를 먼저 보라", q: "뉴스가 아니라 수급과 차트에서 근거를 찾았다" },
  { no: "09", cat: "entry", short: "계획이 있을 때만 실행하라", q: "한 문장 시나리오를 적고 들어갔다" },
  { no: "10", cat: "entry", short: "손절가가 없는 매매는 하지 마라", q: "사기 전에 손절가를 숫자로 정했다" },
  { no: "11", cat: "entry", short: "손익비 1:2 이상만 선택하라", q: "손익비가 1:2 이상이었다" },
  { no: "12", cat: "entry", short: "추격 매수를 경계하라", q: "20일 이격도 115를 넘은 추격 매수가 아니었다" },
  { no: "13", cat: "risk", short: "손실은 작게, 수익은 크게", q: "손실은 손절가에서 끊고, 추세가 살아 있는 수익은 들고 갔다" },
  { no: "14", cat: "risk", short: "한 매매에 계좌를 걸지 마라", q: "투입 금액이 계좌의 10~20% (최대 30%) 이내였다" },
  { no: "15", cat: "risk", short: "계좌 리스크를 먼저 계산하라", q: "틀리면 잃는 돈이 계좌의 2% 이내였다" },
  { no: "16", cat: "risk", short: "손절은 실력이다", q: "손절 조건이 왔을 때 버티지 않고 실행했다" },
  { no: "17", cat: "mind", short: "감정을 시스템으로 차단하라", q: "정해 둔 조건이 충족될 때만 기계적으로 실행했다" },
  { no: "18", cat: "mind", short: "자신의 상태를 먼저 관리하라", q: "직전 손실을 만회하려는 조급함 없이 들어갔다 (손실 뒤 24시간 냉각)" },
  { no: "19", cat: "mind", short: "결과가 아니라 과정을 평가하라", q: "이번 매매를 손익이 아니라 과정으로 평가했다" },
  { no: "20", cat: "grow", short: "실력은 복기에서 만들어진다", q: "근거·진입가·청산가·결과·개선점 다섯 가지를 기록했다" }
];
// 책 양식(매매일지)의 기본 셀프체크 항목
var FORM = [
  { id: "f_topdown", q: "탑-다운 사고과정을 거쳤다" },
  { id: "f_stop2", q: "-2% 손절한다 (손절가가 진입가 대비 -2% 이내)" },
  { id: "f_trend", q: "상승 추세의 종목만 매매한다" }
];
var ANS = { yes: "예", no: "아니오", na: "해당 안 됨" };

// ── 계산 ───────────────────────────────────────────────
function num(x) { x = +x; return isFinite(x) && x ? x : null; }
function legs(a) { return (a || []).filter(function (x) { return num(x.price) && num(x.qty); }); }
function avgPrice(a) { var q = 0, t = 0; legs(a).forEach(function (x) { q += +x.qty; t += x.price * x.qty; }); return q ? t / q : null; }
function qty(a) { return legs(a).reduce(function (t, x) { return t + (+x.qty); }, 0); }
function firstDate(a) { var d = legs(a).map(function (x) { return x.date; }).filter(Boolean).sort(); return d[0] || null; }
function lastDate(a) { var d = legs(a).map(function (x) { return x.date; }).filter(Boolean).sort(); return d.length ? d[d.length - 1] : null; }
// 실현 손익 (평균단가 기준). 수수료·세금은 넣지 않는다.
function result(t) {
  var bq = qty(t.buys), sq = qty(t.sells), bp = avgPrice(t.buys), sp = avgPrice(t.sells);
  var closedQ = Math.min(bq, sq);
  var pnl = bp && sp && closedQ ? (sp - bp) * closedQ : null;
  return { buyQty: bq, sellQty: sq, buyAvg: bp, sellAvg: sp, open: bq - sq, closed: bq > 0 && sq >= bq,
    pnl: pnl, pnlPct: bp && sp ? (sp / bp - 1) * 100 : null, cost: bp ? bp * bq : null,
    entryDate: firstDate(t.buys), exitDate: lastDate(t.sells) };
}
function stageItem(td, stageKey, id) {
  if (!td || !td.stages) return null;
  var s = td.stages.filter(function (x) { return x.key === stageKey; })[0];
  if (!s) return null;
  var it = s.items.filter(function (x) { return x.id === id; })[0];
  return it ? it.state : null;
}
function stageVerdict(td, key) { var s = td && td.stages ? td.stages.filter(function (x) { return x.key === key; })[0] : null; return s ? s.verdict : null; }
function fromState(s) { return s === "ok" ? "yes" : s === "no" ? "no" : s === "warn" ? "no" : s === "na" ? "na" : ""; }

// trade: 일지 기록, others: 다른 기록들(냉각 판정용)
function check(t, others) {
  var td = t.snap && t.snap.topdown, plan = t.plan || {}, r = result(t), out = {}, why = {};
  function set(no, v, w) { out[no] = v; if (w) why[no] = w; }
  var entry = num(plan.entry) || r.buyAvg, stop = num(plan.stop), target = num(plan.target);
  // 02 국면 비중
  set("02", fromState(stageItem(td, "risk", "r6")), td && td.cycle ? "국면 " + td.cycle.label + " · 권장 최대 " + td.cycle.stockMax + "%" : "");
  // 03 시장·섹터·종목 순서
  if (td && td.stages) {
    var lay = ["market", "sector", "stock"].map(function (k) { return stageVerdict(td, k); });
    set("03", lay.every(function (v) { return v === "go"; }) ? "yes" : lay.indexOf("stop") >= 0 ? "no" : "", "1~3단계: " + lay.map(function (v) { return v === "go" ? "진행" : v === "wait" ? "대기" : v === "stop" ? "중단" : "–"; }).join(" · "));
  }
  set("04", fromState(stageItem(td, "market", "m7")));
  // 01 시장에 동기화: 첫 번째 규칙(건강한 시장 3조건). 3/3 지킴, 1/3 이하 어김, 2/3은 소액이었는지 직접 답한다
  var hl = td && td.health;
  if (hl) set("01", hl.level === "buy" ? "yes" : hl.level === "rest" ? "no" : "",
    "첫 번째 규칙 " + hl.label + " (오늘 조건 " + hl.count + "/3)" + (hl.level === "careful" ? " (소액으로 들어갔는지 직접 답해 주세요)" : ""));
  // 05 정배열 + (수급 또는 거래량)
  var k3 = stageItem(td, "stock", "k3"), k6 = stageItem(td, "stock", "k6"), rv = t.snap && t.snap.analysis ? t.snap.analysis.rvol : null;
  if (k3) set("05", k3 === "ok" && (k6 === "ok" || (rv != null && rv >= 1)) ? "yes" : "no");
  set("06", fromState(stageItem(td, "stock", "k2")));
  set("07", fromState(stageItem(td, "sector", "s1")));
  // 09 시나리오
  var reason = (plan.reason || "").trim();
  set("09", reason && entry && target && stop ? "yes" : "no", reason ? "" : "근거 문장이 비어 있어요.");
  set("10", stop ? (stop < (entry || Infinity) ? "yes" : "no") : "no", stop ? "" : "손절가가 없어요.");
  var rr = entry && stop && target && entry > stop ? (target - entry) / (entry - stop) : null;
  if (rr != null) set("11", rr >= 2 ? "yes" : "no", "1:" + rr.toFixed(2));
  set("12", fromState(stageItem(td, "entry", "e3")));
  // 13 손실이 손절가에서 끊겼나 (청산 뒤에만)
  if (r.closed && r.pnl != null) {
    if (r.pnl >= 0) set("13", "", "수익 매매는 추세를 끝까지 들고 갔는지 직접 답해 주세요.");
    else if (stop) set("13", r.sellAvg >= stop * 0.99 ? "yes" : "no", "평균 매도가 " + r.sellAvg.toFixed(2) + " · 손절가 " + stop);
  }
  var acct = num(plan.account), amt = num(plan.amount) || r.cost;
  if (acct && amt) {
    var pct = amt / acct * 100; set("14", pct <= 30 ? "yes" : "no", "계좌의 " + pct.toFixed(1) + "%");
    if (entry && stop && entry > stop) { var lo = amt * (entry - stop) / entry / acct * 100; set("15", lo <= 2 ? "yes" : "no", "계좌의 " + lo.toFixed(2) + "%"); }
  }
  set("17", fromState(stageItem(td, "risk", "r5")));
  // 18 직전 손실 매매가 같은 날(24시간 안) 끝났는데 새로 들어갔나
  var cd = cooling(t, others);
  if (cd.checked) set("18", cd.warn ? "no" : "yes", cd.warn ? cd.text : "");
  // 20 다섯 가지 기록
  var miss = missingFive(t);
  set("20", miss.length ? "no" : "yes", miss.length ? "비어 있는 칸: " + miss.join(", ") : "");
  // 양식 항목
  if (td && td.stages) out.f_topdown = "yes";   // 진입 전에 점검표를 거쳤다
  if (entry && stop && entry > stop) { var lp = (entry - stop) / entry * 100; out.f_stop2 = lp <= 2 ? "yes" : "no"; why.f_stop2 = "손절폭 −" + lp.toFixed(1) + "%"; }
  if (k3) out.f_trend = k3 === "ok" ? "yes" : "no";
  return { auto: out, why: why };
}
function missingFive(t) {
  var plan = t.plan || {}, r = result(t), miss = [];
  if (!(plan.reason || "").trim()) miss.push("근거");
  if (!r.buyAvg) miss.push("진입가");
  if (!r.sellAvg) miss.push("청산가");
  if (!r.closed) miss.push("결과");
  if (!(t.improve || "").trim()) miss.push("개선점");
  return miss;
}
// 원칙 18: 이 매매 첫 매수 전 24시간 안에 손실로 끝난 매매가 있으면 경고 (시각이 없으면 그 날 0시로 본다)
function at(x) { var h = parseInt(x.hour, 10); return Date.parse(x.date + "T" + (isFinite(h) ? ("0" + h).slice(-2) : "00") + ":00:00"); }
function firstAt(a) { var v = legs(a).filter(function (x) { return x.date; }).map(at).filter(isFinite).sort(); return v.length ? v[0] : null; }
function lastAt(a) { var v = legs(a).filter(function (x) { return x.date; }).map(at).filter(isFinite).sort(); return v.length ? v[v.length - 1] : null; }
function cooling(t, others) {
  var e = firstAt(t.buys); if (e == null) return { checked: false };
  var prev = (others || []).filter(function (o) { return o.id !== t.id; }).map(function (o) { return { o: o, r: result(o), x: lastAt(o.sells) }; })
    .filter(function (p) { return p.r.closed && p.x != null && p.x <= e; })
    .sort(function (a, b) { return b.x - a.x; })[0];
  if (!prev) return { checked: true, warn: false };
  var gapH = (e - prev.x) / 36e5;
  var warn = prev.r.pnl != null && prev.r.pnl < 0 && gapH < 24;
  return { checked: true, warn: warn, gapH: gapH,
    text: warn ? "직전 매매(" + (prev.o.name || "") + ")가 손실로 끝나고 " + Math.max(0, Math.round(gapH)) + "시간 만에 다시 들어갔어요. 손실 뒤에는 24시간 쉬어 가요." : "" };
}
// 최종 답 = 사용자 답 우선, 없으면 자동 답
function answers(t) { var a = Object.assign({}, (t.check && t.check.auto) || {}); Object.keys(t.selfcheck || {}).forEach(function (k) { if (t.selfcheck[k]) a[k] = t.selfcheck[k]; }); return a; }
function compliance(t) {
  var a = answers(t), y = 0, n = 0, broke = [];
  P.forEach(function (p) { if (a[p.no] === "yes") y++; else if (a[p.no] === "no") { n++; broke.push(p.no); } });
  return { yes: y, no: n, rate: y + n ? y / (y + n) * 100 : null, broken: broke };
}
// 최근 n회 매매에서 2번 이상 어긴 원칙
function repeated(trades, n) {
  var recent = trades.slice().sort(function (a, b) { return (result(b).entryDate || "") < (result(a).entryDate || "") ? -1 : 1; }).slice(0, n || 10);
  var cnt = {};
  recent.forEach(function (t) { compliance(t).broken.forEach(function (no) { cnt[no] = (cnt[no] || 0) + 1; }); });
  return Object.keys(cnt).filter(function (k) { return cnt[k] >= 2; }).sort(function (a, b) { return cnt[b] - cnt[a]; })
    .map(function (no) { return { no: no, count: cnt[no], of: recent.length, short: P.filter(function (p) { return p.no === no; })[0].short }; });
}

var API = { CATS: CATS, LIST: P, FORM: FORM, ANS: ANS, check: check, cooling: cooling, result: result, missingFive: missingFive,
  answers: answers, compliance: compliance, repeated: repeated };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzePrinciples = API;
})(this);
