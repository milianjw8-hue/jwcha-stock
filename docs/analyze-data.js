/* 분석 자료 불러오기 — analyze.html · journal.html · dashboard.html 공용
 *
 * 시세는 브라우저가 직접 받지 않는다(CORS). Actions '분석 자료 갱신'이 커밋한
 * docs/analyze/data/*.json 만 읽는다. 새 코드는 그 워크플로를 실행해 추가한다.
 */
(function (root) {
"use strict";
var E = root.AnalyzeEngine;

// 저장소 위치: GitHub Pages 주소(owner.github.io/repo/)에서 읽고, 안 되면 기본값
var REPO = (function () {
  var o = "milianjw8-hue", r = "jwcha-stock";
  try {
    var m = location.hostname.match(/^([A-Za-z0-9-]+)\.github\.io$/);
    var seg = location.pathname.split("/").filter(Boolean)[0];
    if (m && seg && !/\.html?$/.test(seg)) { o = m[1]; r = seg; }
  } catch (e) { /* 로컬 파일로 열었을 때 */ }
  return { owner: o, repo: r };
})();
var WORKFLOW = "analyze-data.yml";
var TOKEN_KEY = "jwcha-gh-token";
var CFG_KEY = "jwcha-analyze-cfg";

function getJSON(url) {
  return fetch(url + (url.indexOf("?") < 0 ? "?" : "&") + "t=" + Date.now(), { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });
}

var cache = { list: null, names: null, series: {} };
function loadList() {
  if (cache.list) return Promise.resolve(cache.list);
  return getJSON("analyze/list.json").then(function (d) { cache.list = d || { items: [] }; return cache.list; });
}
function loadNames() {
  if (cache.names) return Promise.resolve(cache.names);
  return getJSON("analyze/kr_names.json").then(function (d) { cache.names = (d && d.items) || {}; return cache.names; });
}
function loadSeries(id, fresh) {
  var slug = E.slugOf(id);
  if (!fresh && cache.series[slug]) return Promise.resolve(cache.series[slug]);
  return getJSON("analyze/data/" + slug + ".json").then(function (d) {
    if (d && d.c && d.c.length) cache.series[slug] = d; else d = null;
    return d;
  });
}

function norm(s) { return String(s == null ? "" : s).replace(/\s+/g, "").toLowerCase(); }

// 입력(코드·지수 별칭·종목명)을 {id, name, sector} 로 바꾼다. 못 찾으면 null.
function resolve(input) {
  return Promise.all([loadList(), loadNames()]).then(function (r) {
    var list = r[0].items || [], names = r[1], key = norm(input);
    if (!key) return null;
    var id = E.canon(input);
    if (id) {
      var hit = list.filter(function (x) { return x.id === id; })[0];
      var nm = hit ? hit.name : (E.INDEX[id] ? E.INDEX[id].name : (names[id] ? names[id][0] : ""));
      return { id: id, name: nm || id, sector: names[id] ? names[id][1] : "" };
    }
    // 종목명: 목록 → 국내 상장사 이름표 순으로 정확히 일치, 그다음 한 건만 포함되면 채택
    var exact = list.filter(function (x) { return norm(x.name) === key; })[0];
    if (exact) return { id: exact.id, name: exact.name, sector: names[exact.id] ? names[exact.id][1] : "" };
    var codes = Object.keys(names);
    var ex2 = codes.filter(function (c) { return norm(names[c][0]) === key; });
    if (ex2.length) return { id: ex2[0], name: names[ex2[0]][0], sector: names[ex2[0]][1] };
    var part = codes.filter(function (c) { return norm(names[c][0]).indexOf(key) >= 0; });
    if (part.length === 1) return { id: part[0], name: names[part[0]][0], sector: names[part[0]][1] };
    return null;
  });
}
// 자동완성 후보 (이름 일부로 최대 8개)
function suggest(input) {
  return Promise.all([loadList(), loadNames()]).then(function (r) {
    var key = norm(input), out = [], seen = {};
    if (!key) return out;
    (r[0].items || []).forEach(function (x) {
      if (out.length < 8 && (norm(x.name).indexOf(key) >= 0 || norm(x.id).indexOf(key) >= 0) && !seen[x.id]) { seen[x.id] = 1; out.push({ id: x.id, name: x.name }); }
    });
    Object.keys(r[1]).some(function (c) {
      if (out.length >= 8) return true;
      if (!seen[c] && (norm(r[1][c][0]).indexOf(key) >= 0 || c.indexOf(key.toUpperCase()) === 0)) { seen[c] = 1; out.push({ id: c, name: r[1][c][0] }); }
      return false;
    });
    return out;
  });
}

function actionsUrl() { return "https://github.com/" + REPO.owner + "/" + REPO.repo + "/actions/workflows/" + WORKFLOW; }
function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } }
function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* 무시 */ } }

// 토큰이 있으면 워크플로를 바로 실행한다. 토큰은 이 기기 브라우저에만 저장된다.
function dispatch(id) {
  var tok = getToken();
  if (!tok) return Promise.reject(new Error("토큰 없음"));
  return fetch("https://api.github.com/repos/" + REPO.owner + "/" + REPO.repo + "/actions/workflows/" + WORKFLOW + "/dispatches", {
    method: "POST",
    headers: { "Accept": "application/vnd.github+json", "Authorization": "Bearer " + tok, "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ ref: "main", inputs: { add: id } })
  }).then(function (r) {
    if (r.status === 204) return true;
    throw new Error(r.status === 401 || r.status === 403 ? "토큰 권한이 없거나 만료됐어요 (HTTP " + r.status + ")" : "요청 실패 (HTTP " + r.status + ")");
  });
}
// 자료 파일이 생길 때까지 기다린다 (기본 20초 간격, 최대 8분)
function waitFor(id, onTick) {
  var start = Date.now();
  return new Promise(function (res) {
    (function poll() {
      loadSeries(id, true).then(function (d) {
        if (d) { cache.list = null; return res(d); }
        var sec = Math.round((Date.now() - start) / 1000);
        if (sec > 480) return res(null);
        if (onTick) onTick(sec);
        setTimeout(poll, 20000);
      });
    })();
  });
}

function getCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch (e) { return {}; } }
function setCfg(c) { try { localStorage.setItem(CFG_KEY, JSON.stringify(c || {})); } catch (e) { /* 무시 */ } }

// 특정 날짜 기준 분석 (매매일지 스냅샷용): 그 날까지의 봉만 잘라서 판정
function analyzeAt(series, date) {
  var cut = series.d.length;
  if (date) { while (cut > 0 && series.d[cut - 1] > date) cut--; }
  if (cut < 30) return null;
  var sl = {}; ["d", "o", "h", "l", "c", "v"].forEach(function (k) { sl[k] = series[k].slice(0, cut); });
  return E.analyze(sl, getCfg());
}

root.AnalyzeData = { REPO: REPO, loadList: loadList, loadNames: loadNames, loadSeries: loadSeries, resolve: resolve,
  suggest: suggest, actionsUrl: actionsUrl, getToken: getToken, setToken: setToken, dispatch: dispatch, waitFor: waitFor,
  getCfg: getCfg, setCfg: setCfg, analyzeAt: analyzeAt };
})(this);
