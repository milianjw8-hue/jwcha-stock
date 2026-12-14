/* 종목·지수 분석 엔진 — 거래량 4분면 · 그랜빌 8신호 · 하이킨아시 · 3박자 진입
 *
 * 입력은 docs/analyze/data/*.json 의 배열형 일봉 {d,o,h,l,c,v} 이다.
 * 분석 화면(analyze.html)과 매매일지(journal.html)가 함께 쓰고, node 로도 테스트한다.
 * 문턱값은 모두 DEFAULTS 에 모았다. 책에 없는 값은 주석에 "예시값"이라고 적었다.
 */
(function (root) {
"use strict";

var DEFAULTS = {
  // 거래량 4분면
  dirMode: "ret",      // "ret" = 20일 수익률, "ma20" = 20일선 5일 기울기
  dirLookback: 20,
  volShort: 5,         // 최근 5일 평균 거래량을
  volLong: 20,         // 그 전 20일 평균으로 나눈다
  volUp: 1.2,          // 이상이면 거래량 증가 (예시값)
  volDown: 0.8,        // 이하면 거래량 감소 (예시값)
  transRvol: 2.0,      // 공포 소진 뒤 하루 거래량 2배 + 양봉 = 전환 후보 (예시값)
  transLookback: 10,   // 공포 소진이 최근 며칠 안에 있었는지
  // 그랜빌 (200일선)
  maLong: 200,
  slopeLag: 20,        // 기울기 = 오늘 200일선 ÷ 20일 전 200일선 − 1
  slopeFlat: 0.5,      // ±0.5% 안이면 횡보 (예시값)
  slopeStrong: 1.0,    // 1% 넘게 오르면 "뚜렷한 상승" (예시값)
  buy3Lo: 100, buy3Hi: 103,   // 매수 3 눌림 구간 (예시값)
  buy4: 80,            // 매수 4 과대 낙폭 (예시값)
  sell1: 130,          // 매도 1 과열 (예시값)
  sell4Far: 90,        // 매도 4: 이만큼 벌어졌다가 (예시값)
  sell4Near: 97,       // 이만큼 선 근처로 돌아오면 (예시값)
  firstLook: 60,       // "처음으로" 판정에 보는 기간
  signalWindow: 5,     // 최근 며칠 안의 신호를 보여줄지
  // 하이킨아시 · 3박자
  dojiBody: 0.25,      // 몸통이 전체 길이의 25% 미만이면 도지형 (예시값)
  align: [5, 20, 60, 120],    // 정배열에 쓰는 이평선 (예시값)
  tripleVol: 1.5,      // 3박자 거래량 = 20일 평균의 1.5배 이상 (책)
  overheat: 130,       // 경계: 200일선 이격도 과열 (예시값)
  // 거래량 등급 (RVOL = 오늘 ÷ 직전 20일 평균) — 책: 1.5 미만 평범, 2~3 주목, 5 이상 결정적
  rvolNotice: 1.5, rvolAttn: 2.0, rvolDecisive: 5.0
};

// 지수 별칭. scripts/update_analyze_data.py 의 INDEX·ALIAS 와 같아야 한다.
var INDEX = {
  "^KS11": { m: "kr", name: "코스피" },
  "^KQ11": { m: "kr", name: "코스닥" },
  "^KS200": { m: "kr", name: "코스피 200" },
  "^GSPC": { m: "us", name: "S&P 500" },
  "^IXIC": { m: "us", name: "나스닥 종합" },
  "^NDX": { m: "us", name: "나스닥 100" },
  "^DJI": { m: "us", name: "다우존스" },
  "^SOX": { m: "us", name: "필라델피아 반도체" },
  "^VIX": { m: "us", name: "VIX 변동성" }
};
var ALIAS = {
  "KOSPI": "^KS11", "KS11": "^KS11", "코스피": "^KS11", "코스피지수": "^KS11",
  "VIX": "^VIX", "공포지수": "^VIX",
  "KOSDAQ": "^KQ11", "KQ11": "^KQ11", "코스닥": "^KQ11", "코스닥지수": "^KQ11",
  "KOSPI200": "^KS200", "KS200": "^KS200", "코스피200": "^KS200",
  "SPX": "^GSPC", "S&P500": "^GSPC", "SP500": "^GSPC", "GSPC": "^GSPC", "에스앤피500": "^GSPC", "S&P": "^GSPC",
  "NASDAQ": "^IXIC", "IXIC": "^IXIC", "COMP": "^IXIC", "나스닥": "^IXIC", "나스닥종합": "^IXIC",
  "NDX": "^NDX", "NASDAQ100": "^NDX", "나스닥100": "^NDX",
  "DJI": "^DJI", "DOW": "^DJI", "다우": "^DJI", "다우존스": "^DJI",
  "SOX": "^SOX", "필라델피아반도체": "^SOX", "반도체지수": "^SOX"
};
var KR_RE = /^\d[0-9A-Z]{5}$/;
var US_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/;

function canon(raw) {
  var t = String(raw == null ? "" : raw).replace(/\s+/g, "").toUpperCase();
  if (!t) return null;
  if (ALIAS[t]) return ALIAS[t];
  if (INDEX[t]) return t;
  if (KR_RE.test(t) || US_RE.test(t)) return t;
  return null;
}
function marketOf(id) { return INDEX[id] ? INDEX[id].m : (KR_RE.test(id) ? "kr" : "us"); }
function slugOf(id) {
  if (INDEX[id]) return "idx_" + id.replace(/^\^/, "");
  return marketOf(id) + "_" + id.replace(/[^A-Za-z0-9._-]/g, "_");
}

// ── 기본 계산 ────────────────────────────────────────────
function sma(a, p) {
  var out = new Array(a.length).fill(null), s = 0;
  for (var i = 0; i < a.length; i++) {
    s += a[i];
    if (i >= p) s -= a[i - p];
    if (i >= p - 1) out[i] = s / p;
  }
  return out;
}
function mean(a, from, to) {          // [from, to] 포함
  if (from < 0) return null;
  var s = 0; for (var i = from; i <= to; i++) s += a[i];
  return s / (to - from + 1);
}
function heikinAshi(o, h, l, c) {
  var n = c.length, ho = [], hc = [], hh = [], hl = [];
  for (var i = 0; i < n; i++) {
    hc[i] = (o[i] + h[i] + l[i] + c[i]) / 4;
    ho[i] = i === 0 ? (o[0] + c[0]) / 2 : (ho[i - 1] + hc[i - 1]) / 2;
    hh[i] = Math.max(h[i], ho[i], hc[i]);
    hl[i] = Math.min(l[i], ho[i], hc[i]);
  }
  return { o: ho, h: hh, l: hl, c: hc };
}
function haShape(ha, i, cfg) {
  var o = ha.o[i], c = ha.c[i], H = ha.h[i], L = ha.l[i];
  var range = H - L, body = Math.abs(c - o), eps = Math.max(Math.abs(c), 1) * 1e-9;
  var bull = c > o, bear = c < o;
  return {
    bull: bull, bear: bear,
    noLower: bull && (Math.min(o, c) - L) <= eps,     // 아랫꼬리 없는 양봉
    noUpper: bear && (H - Math.max(o, c)) <= eps,     // 윗꼬리 없는 음봉
    doji: range > 0 && body / range < cfg.dojiBody
  };
}

function rvolGrade(r, cfg) {
  if (r == null || !isFinite(r)) return { key: "na", label: "자료 없음" };
  if (r >= cfg.rvolDecisive) return { key: "decisive", label: "결정적 순간" };
  if (r >= cfg.rvolAttn) return { key: "attn", label: "주목" };
  if (r >= cfg.rvolNotice) return { key: "notice", label: "증가" };
  return { key: "plain", label: "평범" };
}

var QUAD = {
  trueUp: { label: "진짜 상승", tone: "good", desc: "가격이 오르면서 거래량도 늘었어요. 상승에 힘이 실린 상태예요." },
  fakeUp: { label: "가짜 상승", tone: "warn", desc: "가격은 오르는데 거래량이 줄었어요. 힘이 빠진 상승일 수 있어요." },
  fearOn: { label: "공포 진행", tone: "bad", desc: "가격이 내리면서 거래량이 늘었어요. 매도세가 몰리는 중이에요." },
  fearOut: { label: "공포 소진", tone: "neutral", desc: "가격은 내리지만 거래량이 줄었어요. 매도세가 약해지는 중이에요." },
  flatUp: { label: "상승 · 거래량 보합", tone: "neutral", desc: "가격은 올랐지만 거래량 변화가 뚜렷하지 않아 4분면 판정을 보류해요." },
  flatDown: { label: "하락 · 거래량 보합", tone: "neutral", desc: "가격은 내렸지만 거래량 변화가 뚜렷하지 않아 4분면 판정을 보류해요." }
};

function granvilleText(code, cfg) {
  return ({
    B1: ["매수 1 · 돌파", "200일선이 하락을 멈추고 돌아서는 중에 주가가 선을 위로 뚫었어요."],
    B2: ["매수 2 · 일시 이탈", "200일선이 뚜렷이 오르는 중에 주가가 처음으로 선 아래로 내려갔어요. 곧 선 위로 복귀하는지 봐야 해요."],
    B3: ["매수 3 · 눌림 반등", "오르는 200일선 근처(이격도 " + cfg.buy3Lo + "~" + cfg.buy3Hi + ")까지 눌렸다가 반등했어요."],
    B4: ["매수 4 · 과대 낙폭", "내려가는 200일선에서 이격도 " + cfg.buy4 + " 아래로 크게 벌어졌어요. 단기 반등만 노리는 자리예요."],
    S1: ["매도 1 · 과열", "오르는 200일선 위로 이격도 " + cfg.sell1 + "을 넘어 과열됐어요."],
    S2: ["매도 2 · 추세 꺾임 이탈", "200일선이 횡보나 하락으로 바뀐 뒤 주가가 선 아래로 내려갔어요."],
    S3: ["매도 3 · 하락 중 일시 돌파", "내려가는 200일선을 주가가 처음 위로 넘었어요. 다시 밀릴 수 있는 자리예요."],
    S4: ["매도 4 · 되돌림 저항", "내려가는 200일선 아래로 크게 벌어졌던 주가가 선 근처까지 돌아왔어요."]
  })[code];
}

// ── 본 분석 ──────────────────────────────────────────────
function analyze(data, userCfg) {
  var cfg = Object.assign({}, DEFAULTS, userCfg || {});
  var d = data.d, o = data.o, h = data.h, l = data.l, c = data.c;
  var v = (data.v || []).map(function (x) { return +x || 0; });
  var n = c.length, last = n - 1;
  if (n < 30) return { error: "일봉이 " + n + "개뿐이라 분석할 수 없어요." };

  var ma = {}; [5, 20, 60, 120, cfg.maLong].concat(cfg.align).forEach(function (p) { if (!ma[p]) ma[p] = sma(c, p); });
  var M = ma[cfg.maLong];
  var volMa20 = sma(v, 20);
  var ha = heikinAshi(o, h, l, c);
  var volAvail = mean(v, Math.max(0, n - 30), last) > 0;

  // 일별 보조 배열
  var slope = [], disp = [], rvol = [], quad = [], aligned = [], state = [];
  for (var i = 0; i < n; i++) {
    slope[i] = (M[i] != null && i >= cfg.slopeLag && M[i - cfg.slopeLag] != null) ? (M[i] / M[i - cfg.slopeLag] - 1) * 100 : null;
    state[i] = slope[i] == null ? null : (slope[i] > cfg.slopeFlat ? "up" : (slope[i] < -cfg.slopeFlat ? "down" : "flat"));
    disp[i] = M[i] != null ? c[i] / M[i] * 100 : null;
    var prev = i >= 20 ? mean(v, i - 20, i - 1) : null;
    rvol[i] = (volAvail && prev) ? v[i] / prev : null;
    aligned[i] = cfg.align.every(function (p, k) {
      if (k === 0) return ma[p][i] != null;
      var a = ma[cfg.align[k - 1]][i], b = ma[p][i];
      return a != null && b != null && a > b;
    });
    quad[i] = null;
    var need = Math.max(cfg.dirLookback, cfg.volShort + cfg.volLong - 1);
    if (volAvail && i >= need) {
      var up;
      if (cfg.dirMode === "ma20" && ma[20][i - 5] != null) up = ma[20][i] > ma[20][i - 5];
      else up = c[i] > c[i - cfg.dirLookback];
      var recent = mean(v, i - cfg.volShort + 1, i);
      var base = mean(v, i - cfg.volShort - cfg.volLong + 1, i - cfg.volShort);
      var ratio = base > 0 ? recent / base : null;
      var vs = ratio == null ? "flat" : (ratio >= cfg.volUp ? "up" : (ratio <= cfg.volDown ? "down" : "flat"));
      quad[i] = { up: up, ratio: ratio, key: vs === "flat" ? (up ? "flatUp" : "flatDown") :
        (up ? (vs === "up" ? "trueUp" : "fakeUp") : (vs === "up" ? "fearOn" : "fearOut")) };
    }
  }

  function crossUp(i) { return i > 0 && M[i] != null && M[i - 1] != null && c[i] > M[i] && c[i - 1] <= M[i - 1]; }
  function crossDn(i) { return i > 0 && M[i] != null && M[i - 1] != null && c[i] < M[i] && c[i - 1] >= M[i - 1]; }
  function allSide(i, above) {           // 직전 firstLook 일 동안 내내 선 위(아래)였나
    var from = Math.max(0, i - cfg.firstLook);
    for (var j = from; j < i; j++) {
      if (M[j] == null) return false;
      if (above ? c[j] < M[j] : c[j] >= M[j]) return false;
    }
    return i - from >= 20;
  }
  function slopeRange(i, back) {
    var lo = Infinity, hi = -Infinity;
    for (var j = Math.max(0, i - back); j < i; j++) if (slope[j] != null) { lo = Math.min(lo, slope[j]); hi = Math.max(hi, slope[j]); }
    return { lo: lo, hi: hi };
  }
  function dispMin(i, back) {
    var m = Infinity; for (var j = Math.max(0, i - back); j < i; j++) if (disp[j] != null) m = Math.min(m, disp[j]); return m;
  }
  // 구간형 신호: 조건이 처음 맞은 날을 신호일로 본다
  function condB4(i) { return state[i] === "down" && disp[i] != null && disp[i] < cfg.buy4; }
  function condS1(i) { return state[i] === "up" && disp[i] != null && disp[i] > cfg.sell1; }
  // 매수 3: 상승하는 200일선 근처(이격도 buy3Lo~buy3Hi)까지 눌렸다가 다시 오르는 날
  function inB3Band(j) { return disp[j] != null && disp[j] >= cfg.buy3Lo && disp[j] <= cfg.buy3Hi; }
  function condB3(i) {
    return i >= 1 && state[i] === "up" && M[i] != null && c[i] > M[i] && inB3Band(i - 1) && c[i] > c[i - 1] && disp[i] > disp[i - 1];
  }
  // 같은 눌림 구간에서는 한 번만 낸다. 이격도가 근처 범위를 벗어났다가(위로 멀어지거나 선 아래로) 다시 들어와야 새 구간이다.
  function b3Before(i) {
    for (var j = i - 1; j >= 1 && inB3Band(j); j--) if (condB3(j)) return true;
    return false;
  }
  // 그 날 새로 나온 그랜빌 신호
  function granvilleAt(i) {
    var out = [];
    if (i < 1 || state[i] == null || disp[i - 1] == null) return out;
    var st = state[i], sr = slopeRange(i, cfg.firstLook);
    if (crossUp(i) && st !== "down" && sr.lo < -cfg.slopeFlat) out.push("B1");
    if (crossDn(i) && slope[i] >= cfg.slopeStrong && allSide(i, true)) out.push("B2");
    if (condB3(i) && !b3Before(i)) out.push("B3");
    if (condB4(i) && !condB4(i - 1)) out.push("B4");
    if (condS1(i) && !condS1(i - 1)) out.push("S1");
    if (crossDn(i) && st !== "up" && sr.hi > cfg.slopeFlat) out.push("S2");
    if (crossUp(i) && st === "down" && allSide(i, false)) out.push("S3");
    if (st === "down" && c[i] < M[i] && disp[i] >= cfg.sell4Near && disp[i - 1] < cfg.sell4Near && dispMin(i, 40) < cfg.sell4Far) out.push("S4");
    return out;
  }
  function tripleAt(i) {
    var s = haShape(ha, i, cfg);
    return s.noLower && aligned[i] && rvol[i] != null && rvol[i] >= cfg.tripleVol;
  }

  // 차트 표시용: 전체 기간의 신호
  var markers = [];
  for (var k = 1; k < n; k++) {
    granvilleAt(k).forEach(function (code) { markers.push({ i: k, code: code, side: code[0] === "B" ? "buy" : "sell" }); });
    if (tripleAt(k)) markers.push({ i: k, code: "T3", side: "buy" });
  }

  // ── 오늘 기준 판정 ──
  var res = { cfg: cfg, n: n, asof: d[last], close: c[last],
    chg: n > 1 ? (c[last] / c[last - 1] - 1) * 100 : null,
    series: { ma: ma, volMa20: volMa20, ha: ha }, markers: markers, warnings: [] };

  // 추세
  res.trend = {
    available: M[last] != null && slope[last] != null,
    ma200: M[last], slopePct: slope[last], slopeState: state[last], disparity: disp[last],
    above: M[last] != null ? c[last] > M[last] : null, aligned: aligned[last]
  };
  res.trend.filterPass = res.trend.slopeState === "up" && aligned[last];

  // 거래량
  var q = quad[last];
  res.vol = { available: volAvail && q != null, rvol: rvol[last], grade: rvolGrade(rvol[last], cfg),
    ratio: q ? q.ratio : null, ret: n > cfg.dirLookback ? (c[last] / c[last - cfg.dirLookback] - 1) * 100 : null };
  if (q) {
    res.vol.quad = Object.assign({ key: q.key }, QUAD[q.key]);
    var fearAgo = null;
    for (var j = last - 1; j >= Math.max(0, last - cfg.transLookback); j--) if (quad[j] && quad[j].key === "fearOut") { fearAgo = last - j; break; }
    res.vol.transition = { hit: fearAgo != null && rvol[last] != null && rvol[last] >= cfg.transRvol && c[last] > o[last], fearDaysAgo: fearAgo };
  }

  // 그랜빌: 최근 signalWindow 일 안에 새로 나온 신호
  res.granville = { available: res.trend.available, signals: [] };
  if (res.granville.available) {
    for (var g = last; g >= Math.max(1, last - cfg.signalWindow + 1); g--) {
      granvilleAt(g).forEach(function (code) {
        if (res.granville.signals.some(function (s) { return s.code === code; })) return;  // 같은 신호는 가장 최근 것만
        var t = granvilleText(code, cfg), qq = quad[g], conf = null;
        if (qq && code[0] === "B" && qq.key === "trueUp") conf = "거래량 확인: 진짜 상승 쪽이에요.";
        else if (qq && code[0] === "B" && qq.key === "fakeUp") conf = "거래량 확인: 거래량이 줄어 힘이 약해요.";
        else if (qq && code === "S3" && qq.key === "fakeUp") conf = "거래량 확인: 가짜 상승 쪽이에요.";
        res.granville.signals.push({ code: code, side: code[0] === "B" ? "buy" : "sell", label: t[0], desc: t[1],
          date: d[g], daysAgo: last - g, confirm: conf });
      });
    }
    // 이어지는 상태(신호는 지났어도 아직 해당)
    if (condB4(last) && !res.granville.signals.some(function (s) { return s.code === "B4"; }))
      res.granville.ongoing = "매수 4 구간(과대 낙폭)이 이어지고 있어요.";
    if (condS1(last) && !res.granville.signals.some(function (s) { return s.code === "S1"; }))
      res.granville.ongoing = "매도 1 구간(과열)이 이어지고 있어요.";
  }

  // 하이킨아시
  var sh = haShape(ha, last, cfg), streak = 0;
  for (var s2 = last; s2 >= 0; s2--) {
    var x = haShape(ha, s2, cfg);
    if ((sh.bull && x.bull) || (sh.bear && x.bear)) streak++; else break;
  }
  var shPrev = haShape(ha, last - 1, cfg);
  res.ha = Object.assign({ streak: streak, bear2NoUpper: sh.noUpper && shPrev.noUpper }, sh);

  // 3박자
  var lastTriple = null;
  for (var t3 = last; t3 >= Math.max(1, last - 19); t3--) if (tripleAt(t3)) { lastTriple = t3; break; }
  res.triple = {
    today: tripleAt(last),
    parts: { ha: sh.noLower, align: aligned[last], vol: rvol[last] != null && rvol[last] >= cfg.tripleVol },
    lastDate: lastTriple != null ? d[lastTriple] : null, lastDaysAgo: lastTriple != null ? last - lastTriple : null
  };

  // 경계 신호
  var W = res.warnings;
  if (sh.doji) W.push({ key: "haDoji", label: "하이킨아시 도지형", desc: "몸통이 짧아 추세 힘이 약해졌어요." });
  if (res.ha.bear2NoUpper) W.push({ key: "haBear2", label: "윗꼬리 없는 음봉 2개 연속", desc: "하이킨아시에서 하락 힘이 이어지고 있어요." });
  if (disp[last] != null && disp[last] >= cfg.overheat) W.push({ key: "overheat", label: "이격도 과열", desc: "200일선 대비 " + disp[last].toFixed(1) + "로 " + cfg.overheat + "을 넘었어요." });
  if (q && q.key === "fakeUp") W.push({ key: "fakeUp", label: "상승 중 거래량 감소", desc: "가격은 오르는데 거래량이 줄고 있어요." });

  // 한 줄 요약
  var hl;
  if (res.triple.today) hl = { tone: "good", text: "3박자 진입 조건이 오늘 모두 맞았어요" + (W.length ? ". 단, 경계 신호 " + W.length + "개" : "") };
  else if (res.trend.filterPass && W.length) hl = { tone: "warn", text: "상승 추세 중 경계 신호 " + W.length + "개" };
  else if (res.trend.filterPass) hl = { tone: "good", text: "상승 추세(200일선 상승·정배열) 유지, 3박자는 아직이에요" };
  else if (res.trend.slopeState === "down" && res.trend.above === false) hl = { tone: "bad", text: "200일선 아래, 200일선도 내려가는 하락 추세예요" };
  else if (!res.trend.available) hl = { tone: "neutral", text: "200일선을 계산할 일봉이 모자라요" };
  else hl = { tone: "neutral", text: "추세 필터 미통과 (200일선 기울기 또는 정배열이 맞지 않아요)" };
  res.headline = hl;
  return res;
}

// 매매일지에 남길 짧은 요약 (판정 당시 그대로 보관한다)
function snapshot(res) {
  if (!res || res.error) return null;
  return {
    asof: res.asof, close: res.close, headline: res.headline.text,
    quad: res.vol.quad ? res.vol.quad.label : null,
    rvol: res.vol.rvol != null ? +res.vol.rvol.toFixed(2) : null, rvolGrade: res.vol.grade.label,
    granville: res.granville.signals.map(function (s) { return s.label + (s.daysAgo ? " (" + s.daysAgo + "일 전)" : ""); }),
    slopeState: res.trend.slopeState, disparity: res.trend.disparity != null ? +res.trend.disparity.toFixed(1) : null,
    aligned: res.trend.aligned, filterPass: res.trend.filterPass,
    ha: res.ha.noLower ? "아랫꼬리 없는 양봉" : res.ha.noUpper ? "윗꼬리 없는 음봉" : res.ha.doji ? "도지형" : (res.ha.bull ? "양봉" : "음봉"),
    triple: res.triple.today, warnings: res.warnings.map(function (w) { return w.label; })
  };
}

var API = { DEFAULTS: DEFAULTS, INDEX: INDEX, ALIAS: ALIAS, canon: canon, marketOf: marketOf, slugOf: slugOf,
  sma: sma, heikinAshi: heikinAshi, analyze: analyze, snapshot: snapshot, rvolGrade: rvolGrade, QUAD: QUAD };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else root.AnalyzeEngine = API;
})(this);
