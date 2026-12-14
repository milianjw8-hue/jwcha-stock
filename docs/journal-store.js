/* 매매일지 저장소 — 이 기기의 IndexedDB (저장소·GitHub에는 올라가지 않는다)
 * 기록 하나 = 매매 하나. 차트 이미지는 줄인 뒤 기록 안에 함께 저장한다.
 * 다른 기기로 옮기거나 백업할 때는 JSON 내보내기·가져오기를 쓴다.
 */
(function (root) {
"use strict";
var DBN = "jwcha_journal", ST = "trades", db = null;
function open() {
  return new Promise(function (res, rej) {
    if (db) return res(db);
    if (!root.indexedDB) return rej(new Error("이 브라우저는 기기 저장(IndexedDB)을 쓸 수 없어요."));
    var rq = root.indexedDB.open(DBN, 1);
    rq.onupgradeneeded = function () { rq.result.createObjectStore(ST, { keyPath: "id" }); };
    rq.onsuccess = function () { db = rq.result; res(db); };
    rq.onerror = function () { rej(rq.error || new Error("기기 저장소를 열지 못했어요.")); };
  });
}
function req(mode, fn) {
  return open().then(function (d) {
    return new Promise(function (res, rej) {
      var t = d.transaction(ST, mode), r = fn(t.objectStore(ST));
      t.oncomplete = function () { res(r ? r.result : undefined); };
      t.onerror = function () { rej(t.error); };
      t.onabort = function () { rej(t.error || new Error("저장이 취소됐어요. 저장 공간이 부족할 수 있어요.")); };
    });
  });
}
function all() { return req("readonly", function (s) { return s.getAll(); }).then(function (a) { return a || []; }); }
function get(id) { return req("readonly", function (s) { return s.get(id); }); }
function put(t) { t.updatedAt = new Date().toISOString(); if (!t.createdAt) t.createdAt = t.updatedAt; return req("readwrite", function (s) { return s.put(t); }).then(function () { return t; }); }
function del(id) { return req("readwrite", function (s) { return s.delete(id); }); }
function newId() { return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function persist() { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* 무시 */ } }

function exportBlob(trades) {
  return new Blob([JSON.stringify({ app: "jwcha-journal", version: 1, exportedAt: new Date().toISOString(), trades: trades }, null, 1)],
    { type: "application/json" });
}
// 같은 id는 더 최근에 고친 쪽을 남긴다
function importData(obj) {
  var list = obj && Array.isArray(obj.trades) ? obj.trades : Array.isArray(obj) ? obj : null;
  if (!list) return Promise.reject(new Error("매매일지 내보내기 파일이 아니에요."));
  return all().then(function (cur) {
    var map = {}; cur.forEach(function (t) { map[t.id] = t; });
    var add = 0, upd = 0, skip = 0, todo = [];
    list.forEach(function (t) {
      if (!t || !t.id) { skip++; return; }
      var o = map[t.id];
      if (!o) { add++; todo.push(t); } else if ((t.updatedAt || "") > (o.updatedAt || "")) { upd++; todo.push(t); } else skip++;
    });
    return req("readwrite", function (s) { todo.forEach(function (t) { s.put(t); }); return null; })
      .then(function () { return { added: add, updated: upd, skipped: skip }; });
  });
}
root.JournalStore = { all: all, get: get, put: put, del: del, newId: newId, persist: persist, exportBlob: exportBlob, importData: importData };
})(this);
