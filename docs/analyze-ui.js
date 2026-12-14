/* 첫 번째 규칙(건강한 시장) · 시장 국면 · 탑다운 점검표 · 생존 원칙 20가지 화면 조각 — analyze.html · journal.html 공용
 * 그리기만 한다. 버튼 처리는 각 화면이 data-* 속성으로 받는다.
 *   data-cy="질문id" data-v="yes|no"         시장 국면 직접 확인 답
 *   data-td="항목id" data-v="yes|no|hard"     점검표 직접 확인 답
 *   data-in="입력 이름"                        점검표 입력칸 (input/select/textarea)
 *   data-sec="섹터id"                         섹터 고르기 (select)
 */
(function (root) {
"use strict";
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function nf(n, d) { return n == null || !isFinite(n) ? "—" : Number(n).toLocaleString("ko-KR", { maximumFractionDigits: d == null ? 1 : d }); }
function chip(t, c) { return '<span class="chip ' + (c || "") + '">' + esc(t) + "</span>"; }
var VCLS = { go: "go", wait: "warn", stop: "bad" };
var VTXT = { go: "진행", wait: "대기", stop: "중단" };
var SCLS = { ok: "go", no: "bad", warn: "warn", unknown: "mute", na: "mute" };
var STXT = { ok: "맞음", no: "아님", warn: "애매", unknown: "확인 필요", na: "해당 없음" };
var PCLS = { early: "go", mid: "go", hot: "warn", corr: "bad", bear: "bad" };

var CSS = [
  ".tdst{border-top:1px solid var(--line);padding:10px 0 6px}",
  ".tdst.lock{opacity:.42}",
  ".tdst h3{font-size:13.5px;margin:0 0 4px;display:flex;gap:8px;align-items:center;font-weight:600}",
  ".tdst h3 .chip{margin-left:auto}",
  ".tdst .why{font-size:12.5px;margin:2px 0 6px}",
  ".tdst .core{font-size:12px;color:var(--dim);margin:6px 0 0;border-left:2px solid var(--line);padding-left:8px}",
  ".tdi{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;font-size:12.5px;padding:5px 0;border-bottom:1px dashed rgba(38,80,95,.5)}",
  ".tdi:last-child{border-bottom:none}",
  ".tdi .chip{align-self:start;margin-top:1px;min-width:52px;text-align:center}",
  ".tdi .nt{grid-column:2;color:var(--dim);font-size:11.5px}",
  ".tdi .yn{grid-column:2;display:flex;gap:6px;margin-top:3px}",
  ".yn button{border:1px solid var(--line);background:var(--panel2);color:var(--text);border-radius:8px;padding:5px 12px;font-size:12px;font-family:inherit;min-height:32px;cursor:pointer}",
  ".yn button.on{background:var(--accent);color:var(--ink);font-weight:700;border-color:var(--accent)}",
  ".tdin{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}",
  ".tdin .f{margin:0}.tdin .f.w{grid-column:1/-1}",
  ".tdin input,.tdin select,.tdin textarea{font-size:14px;padding:8px;min-height:38px}",
  ".tdin textarea{min-height:58px;resize:vertical}",
  ".scn{background:var(--panel2);border-radius:9px;padding:9px 11px;font-size:12.5px;margin:6px 0}",
  ".cyb{background:var(--panel2);border-radius:10px;padding:10px 12px;margin:8px 0}",
  ".cyb .top{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}",
  ".cyb .top b{font-size:15px}",
  ".cyb .gd{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12.5px;margin:6px 0}",
  ".cyb .gd span:nth-child(odd){color:var(--dim)}",
  ".cyb .trap{font-size:12px;color:#FFDDA6;margin:6px 0 0}",
  ".cyb .wn{font-size:12px;color:var(--bad);margin:4px 0 0}",
  ".cyph{font-size:12px;margin:6px 0 0}",
  ".cyph h4{font-size:12.5px;margin:8px 0 2px;display:flex;gap:6px;align-items:center}",
  ".board{display:grid;grid-template-columns:auto 1fr auto auto;gap:2px 10px;font-size:12px;margin:6px 0}",
  ".board span:nth-child(4n+3),.board span:nth-child(4n){font-family:'JetBrains Mono',monospace;text-align:right}",
  ".board .me{color:var(--accent);font-weight:700}",
  ".pr h4{font-size:12.5px;margin:10px 0 2px;color:var(--dim);font-weight:600}",
  ".pr ol{margin:0;padding-left:0;list-style:none;font-size:13px}",
  ".pr li{padding:3px 0}.pr li b{font-family:'JetBrains Mono',monospace;color:var(--accent);margin-right:8px}"
].join("\n");
function injectCSS() { if (document.getElementById("aui-css")) return; var s = document.createElement("style"); s.id = "aui-css"; s.textContent = CSS; document.head.appendChild(s); }

function yn(attr, id, cur, three) {
  var opts = three ? [["yes", "답할 수 있음"], ["hard", "어려움"], ["no", "답 못 함"]] : [["yes", "예"], ["no", "아니오"]];
  return '<div class="yn">' + opts.map(function (o) { return '<button type="button" ' + attr + '="' + esc(id) + '" data-v="' + o[0] + '" class="' + (cur === o[0] ? "on" : "") + '">' + o[1] + "</button>"; }).join("") + "</div>";
}
function itemRow(x, ans, attr, editable, three) {
  var h = '<div class="tdi">' + chip(STXT[x.state] || x.state, SCLS[x.state]) + "<span>" + esc(x.text) + "</span>";
  if (x.note) h += '<span class="nt">' + esc(x.note) + "</span>";
  if (editable && (x.kind === "manual" || x.kind === "gate")) h += yn(attr, x.id, ans[x.id], three);
  return h + "</div>";
}

// ── 시장 국면 ──
function cycleBlock(cy, opts) {
  opts = opts || {};
  if (!cy) return "";
  if (!cy.ok) return '<div class="cyb"><b>' + esc(cy.name || "") + "</b> " + esc(cy.text) + "</div>";
  var g = cy.guide, h = '<div class="cyb"><div class="top"><span>' + esc(cy.name) + "</span><b>" + esc(cy.label) + "</b>" +
    chip(cy.sure ? cy.met + "/" + cy.judged + "개 맞음" : "애매 · " + cy.met + "/" + cy.judged, cy.sure ? PCLS[cy.phase] : "warn") +
    '<span class="small">' + esc(cy.asof) + " 기준</span></div>";
  h += '<div class="gd"><span>권장 비중</span><span>주식 ' + g.stock[0] + "~" + g.stock[1] + "% · 현금 " + g.cash[0] + "~" + g.cash[1] + "%</span><span>핵심 전략</span><span>" + esc(g.strategy) + "</span></div>";
  h += '<p class="trap">심리 함정 · ' + esc(g.trap) + "</p>";
  cy.warns.forEach(function (w) { h += '<p class="wn">' + esc(w) + "</p>"; });
  if (!cy.flowAvailable) h += '<p class="small">기관·외국인 수급 자료가 없어 수급 항목은 직접 확인으로 바꿨어요.</p>';
  h += "<details><summary>국면별 근거 보기</summary>";
  cy.phases.forEach(function (p) {
    h += '<div class="cyph"><h4>' + esc(p.label) + " " + chip(p.score.ok + "/" + p.score.judged + "개 맞음", p.key === cy.phase ? PCLS[p.key] : "") + "</h4>";
    p.items.forEach(function (x) { h += itemRow(x, opts.answers || {}, "data-cy", opts.editable, false); });
    h += "</div>";
  });
  return h + "</details></div>";
}
function cycleCard(list, opts) {
  return (list || []).map(function (c) { return cycleBlock(c, opts); }).join("");
}

// ── 첫 번째 규칙 · 건강한 시장 ──
function healthBlock(hl) {
  if (!hl) return "";
  if (!hl.ok) return '<div class="cyb"><b>' + esc(hl.name || "") + "</b> " + esc(hl.text) + "</div>";
  var h = '<div class="cyb"><div class="top"><span>' + esc(hl.name) + "</span><b>" + esc(hl.label) + "</b>" +
    chip("오늘 " + hl.count + "/3 충족", hl.rawCls || hl.cls) + '<span class="small">' + esc(hl.asof) + " 기준</span></div>";
  h += '<p class="why">' + esc(hl.act) + "</p>";
  hl.conds.forEach(function (x) { h += itemRow({ state: x.met ? "ok" : "no", text: x.text, note: x.note }, {}, "", false); });
  h += '<p class="small">' + esc(hl.path.text) + "</p></div>";
  return h;
}
function healthCard(list) {
  return (list || []).map(healthBlock).join("");
}

// ── 탑다운 점검표 ──
var BASIS = (root.AnalyzeTopDown && root.AnalyzeTopDown.BASIS) || ["20일선 이탈", "60일선 이탈", "지지선 붕괴", "전저점 이탈", "하이킨아시 음봉 전환", "기타"];
function input(name, label, val, type, wide, ph) {
  return '<div class="f' + (wide ? " w" : "") + '"><label>' + esc(label) + '</label><input data-in="' + name + '" type="' + (type || "number") +
    '" step="any" inputmode="' + (type === "text" ? "text" : "decimal") + '" value="' + esc(val == null ? "" : val) + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : "") + "></div>";
}
function planInputs(inp, ctx, which) {
  var cur = ctx && ctx.market === "us" ? "달러" : "원";
  if (which === "entry") return '<div class="tdin">' +
    '<div class="f w"><label>근거 (한 문장)</label><textarea data-in="reason" placeholder="예: 반도체 주도 섹터에서 20일선 지지와 거래량 1.5배를 확인">' + esc(inp.reason || "") + "</textarea></div>" +
    input("entry", "매수 가격", inp.entry) + input("target", "목표가", inp.target) + input("stop", "손절가", inp.stop) + "</div>";
  return '<div class="tdin">' +
    '<div class="f"><label>손절 근거</label><select data-in="basis"><option value="">고르기</option>' + BASIS.map(function (b) { return "<option" + (inp.basis === b ? " selected" : "") + ">" + esc(b) + "</option>"; }).join("") + "</select></div>" +
    input("account", "계좌 규모 (" + cur + ")", inp.account) + input("amount", "투입 금액 (" + cur + ")", inp.amount) +
    input("stockWeight", "매수 뒤 전체 주식 비중 (%)", inp.stockWeight) + "</div>";
}
function sectorPicker(ctx) {
  if (!ctx || !ctx.sectorList || !ctx.sectorList.length || ctx.sectorHow === "self") return "";
  var cur = ctx.sector ? ctx.sector.id : "";
  return '<div class="tdin"><div class="f w"><label>이 종목의 섹터' + (ctx.sectorHow === "auto" ? " (자동으로 골랐어요, 바꿀 수 있어요)" : "") + '</label><select data-sec="1"><option value="">고르기</option>' +
    ctx.sectorList.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === cur ? " selected" : "") + ">" + esc(s.name) + " · " + esc(s.etf || s.id) + "</option>"; }).join("") + "</select></div></div>";
}
function boardHTML(ctx) {
  if (!ctx || !ctx.board || !ctx.board.length) return '<p class="small">섹터 자료가 아직 없어요.</p>';
  var me = ctx.sector ? ctx.sector.id : null;
  return '<details><summary>섹터 순위 (20일 수익률)</summary><div class="board">' + ctx.board.map(function (b) {
    var c = b.id === me ? ' class="me"' : "";
    return "<span" + c + ">" + b.rank + "</span><span" + c + ">" + esc(b.name) + "</span><span>" + (b.ret20 >= 0 ? "+" : "") + nf(b.ret20) + "%</span><span>이격 " + nf(b.disp20, 0) + "</span>";
  }).join("") + "</div></details>";
}
function tdCard(ev, store, ctx, opts) {
  opts = opts || {};
  if (!ev) return "";
  if (ev.skip) return '<p class="small">' + esc(ev.text) + "</p>";
  var ans = (store && store.answers) || {}, inp = (store && store.inputs) || {}, ed = opts.editable !== false;
  var h = '<div class="head ' + ev.overall.tone + '">' + esc(ev.overall.text) + "</div>";
  h += '<p class="small">앞 단계가 진행이 아니면 뒤 단계는 흐리게 보여요. 모든 단계가 진행일 때만 진입 가능이에요.</p>';
  ev.stages.forEach(function (s) {
    h += '<div class="tdst' + (s.locked ? " lock" : "") + '"><h3>' + esc(s.no + " " + s.title) + chip(VTXT[s.verdict], VCLS[s.verdict]) + "</h3>";
    h += '<p class="why">' + esc(s.why) + "</p>";
    if (s.key === "sector" && ed) h += sectorPicker(ctx) + boardHTML(ctx);
    s.items.forEach(function (x) { h += itemRow(x, ans, "data-td", ed, s.key === "gate"); });
    if (ed && s.key === "entry") h += planInputs(inp, ctx, "entry");
    if (s.key === "entry" && ev.scenario) h += '<div class="scn">시나리오 · ' + esc(ev.scenario.text) + "</div>";
    if (ed && s.key === "risk") h += planInputs(inp, ctx, "risk");
    if (s.core) h += '<p class="core">' + esc(s.core) + "</p>";
    h += "</div>";
  });
  return h;
}

// ── 생존 원칙 20가지 한눈에 보기 ──
function principlesCard(P) {
  return '<div class="pr">' + P.CATS.map(function (c) {
    return "<h4>" + esc(c.name) + " · " + esc(c.motto) + "</h4><ol>" + P.LIST.filter(function (p) { return p.cat === c.key; })
      .map(function (p) { return "<li><b>" + p.no + "</b>" + esc(p.short) + "</li>"; }).join("") + "</ol>";
  }).join("") + "</div>";
}

root.AnalyzeUI = { injectCSS: injectCSS, healthCard: healthCard, healthBlock: healthBlock, cycleCard: cycleCard, cycleBlock: cycleBlock, tdCard: tdCard, principlesCard: principlesCard,
  chip: chip, esc: esc, VTXT: VTXT, VCLS: VCLS };
})(this);
