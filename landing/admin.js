// 관리자 화면. 신고된 글 보기, 복구, 삭제, 관리 기록. admin 클레임이 있는 계정만 들어온다.
// 규칙(firestore.rules)이 최종 판단을 하며, 이 화면은 관리자가 아니면 아무것도 보여 주지 않는다.
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { adminDeleteAccount, adminListMembers, adminSetVerification, db, messageOf, watchAuth } from "./account.js";

const $ = (id) => document.getElementById(id);
const state = { user: null, posts: [], comments: [], open: null, notices: [], editing: null, members: [], memberTotal: 0 };
const ACTION_LABEL = { restore: "글 복구", delete: "글 삭제", "notice-create": "공지 등록", "notice-update": "공지 수정", "notice-delete": "공지 삭제", "account-delete": "계정 삭제", "verify-extend": "인증 연장", "verify-revoke": "인증 해제" };

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function stamp(ts) {
  const d = ts?.toDate?.();
  if (!d) return "";
  const pad = (v) => String(v).padStart(2, "0");
  return `${d.getMonth() + 1}.${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function confirmDialog(title, text, okLabel) {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: "confirm", "aria-labelledby": "cfTitle" });
    const done = (value) => { dlg.close(); dlg.remove(); resolve(value); };
    const ok = h("button", { type: "button", class: "btn danger", onclick: () => done(true) }, okLabel);
    const cancel = h("button", { type: "button", class: "btn ghost", onclick: () => done(false) }, "취소");
    dlg.append(h("h3", { id: "cfTitle" }, title), h("p", {}, text), h("div", { class: "row2" }, cancel, ok));
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) done(false); });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}

function gate(title, body, link) {
  $("adm").hidden = true;
  const box = $("gate");
  box.hidden = false;
  box.replaceChildren(h("h2", {}, title), h("p", {}, body), link ? h("a", { class: "go", href: link[0] }, link[1]) : null);
}

watchAuth(async (user) => {
  state.user = user;
  if (!user) return gate("로그인이 필요해요", "관리자 계정으로 로그인해 주세요.", ["/login", "로그인하기"]);
  let admin = false;
  try { admin = (await user.getIdTokenResult(true)).claims.admin === true; } catch { admin = false; }
  if (!admin) return gate("권한이 없어요", "이 화면은 관리자만 볼 수 있어요.", ["/board", "게시판으로"]);
  $("gate").hidden = true;
  $("adm").hidden = false;
  $("meMail").textContent = user.email || "";
  loadReports();
});

// ---------- 신고 관리 ----------
async function loadReports() {
  const note = $("reportNote");
  note.textContent = ""; note.className = "note";
  try {
    const snap = await getDocs(query(collection(db, "posts"), where("reportCount", ">=", 1), orderBy("reportCount", "desc"), limit(100)));
    state.posts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    state.posts = [];
    note.textContent = messageOf(error) || "목록을 불러오지 못했어요.";
    note.className = "note err";
  }
  await loadCommentReports();
  renderReports();
}

// 답변 신고: reports에서 모아 대상 답변을 하나씩 읽는다(최대 50개).
async function loadCommentReports() {
  state.comments = [];
  try {
    const snap = await getDocs(query(collection(db, "reports"), where("type", "==", "comment"), limit(300)));
    const groups = new Map();
    for (const d of snap.docs) {
      const r = d.data();
      if (!groups.has(r.targetId)) groups.set(r.targetId, { id: r.targetId, postId: r.postId });
    }
    for (const g of [...groups.values()].slice(0, 50)) {
      try {
        const c = await getDoc(doc(db, "posts", g.postId, "comments", g.id));
        if (c.exists()) state.comments.push({ id: g.id, postId: g.postId, ...c.data() });
      } catch { /* 읽지 못한 답변은 건너뛴다 */ }
    }
    state.comments.sort((x, y) => (y.reportCount || 0) - (x.reportCount || 0));
  } catch { state.comments = []; }
}

function renderCommentReports() {
  const rows = $("cReportRows");
  rows.replaceChildren();
  $("cSecTitle").textContent = `답변 신고 ${state.comments.length}건`;
  $("cReportEmpty").hidden = state.comments.length > 0;
  for (const c of state.comments) {
    const isHidden = c.hidden === true;
    rows.append(h("tr", {},
      h("td", { class: "t" }, h("span", {}, String(c.body || "").slice(0, 120)), h("small", {}, `작성 ${stamp(c.createdAt)}${isHidden ? ` · 가려짐 ${stamp(c.hiddenAt)}` : ""}`)),
      h("td", { class: "n" }, `${c.reportCount || 0}건`),
      h("td", { class: "st" + (isHidden ? " hid" : "") }, isHidden ? "가려짐" : "접수"),
      h("td", { class: "acts" },
        h("button", { type: "button", disabled: !isHidden, onclick: () => restoreComment(c) }, "복구"),
        h("button", { type: "button", class: "del", onclick: () => removeComment(c) }, "삭제"),
        h("button", { type: "button", class: "del", onclick: () => removeAccount(c) }, "계정 삭제"))));
  }
}

async function restoreComment(c) {
  if (!(await confirmDialog("이 답변을 다시 보이게 할까요?", "신고 수는 0으로 돌아갑니다.", "복구"))) return;
  const note = $("reportNote");
  try {
    await updateDoc(doc(db, "posts", c.postId, "comments", c.id), { hidden: false, reportCount: 0 });
    await log("restore", { id: c.id, title: String(c.body || "").slice(0, 40) }, "comment");
    note.textContent = "답변을 복구했어요."; note.className = "note";
    await loadReports();
  } catch (error) {
    note.textContent = messageOf(error) || "복구하지 못했어요."; note.className = "note err";
  }
}

async function removeComment(c) {
  if (!(await confirmDialog("이 답변을 삭제할까요?", "삭제한 답변은 되돌릴 수 없어요. 처리 기록은 남습니다.", "삭제"))) return;
  const note = $("reportNote");
  try {
    await log("delete", { id: c.id, title: String(c.body || "").slice(0, 40) }, "comment");
    await deleteDoc(doc(db, "posts", c.postId, "comments", c.id));
    note.textContent = "답변을 삭제했어요."; note.className = "note";
    await loadReports();
  } catch (error) {
    note.textContent = messageOf(error) || "삭제하지 못했어요."; note.className = "note err";
  }
}

function renderReports() {
  renderCommentReports();
  const posts = state.posts;
  const hidden = posts.filter((p) => p.hidden === true).length + state.comments.filter((c) => c.hidden === true).length;
  const waiting = posts.length - hidden;
  const total = posts.reduce((n, p) => n + (p.reportCount || 0), 0);

  const sum = $("sum");
  sum.replaceChildren(
    h("div", {}, h("dt", {}, "신고가 들어온 글"), h("dd", {}, String(posts.length))),
    h("div", {}, h("dt", {}, "가려진 글"), h("dd", { class: hidden ? "red" : "" }, String(hidden))),
    h("div", {}, h("dt", {}, "가려지기 전(1~2건)"), h("dd", {}, String(waiting))),
    h("div", {}, h("dt", {}, "신고 합계"), h("dd", {}, String(total))));

  const badge = $("badge");
  badge.hidden = hidden === 0;
  badge.textContent = String(hidden);

  $("secTitle").textContent = `신고 내역 ${posts.length}건`;
  $("reportEmpty").hidden = posts.length > 0;
  const rows = $("reportRows");
  rows.replaceChildren();
  for (const p of posts) {
    const isHidden = p.hidden === true;
    const opened = state.open === p.id;
    rows.append(h("tr", { class: opened ? "open" : "" },
      h("td", { class: "t" },
        h("button", { type: "button", "aria-expanded": String(opened), onclick: () => { state.open = opened ? null : p.id; renderReports(); } }, p.title || "(제목 없음)"),
        h("small", {}, `${p.category} · 작성 ${stamp(p.createdAt)}${isHidden ? ` · 가려짐 ${stamp(p.hiddenAt)}` : ""}`)),
      h("td", { class: "n" }, `${p.reportCount || 0}건`),
      h("td", { class: "st" + (isHidden ? " hid" : "") }, isHidden ? "가려짐" : "접수"),
      h("td", { class: "acts" },
        h("button", { type: "button", disabled: !isHidden, onclick: () => restore(p) }, "복구"),
        h("button", { type: "button", class: "del", onclick: () => remove(p) }, "삭제"),
        h("button", { type: "button", class: "del", onclick: () => removeAccount(p) }, "계정 삭제"))));
    if (opened) {
      rows.append(h("tr", { class: "body" }, h("td", { colspan: "4" }, h("p", {}, p.body || ""))));
    }
  }
}

async function log(action, post, targetType = "post") {
  await addDoc(collection(db, "moderationLog"), {
    adminUid: state.user.uid, action, targetType, targetId: post.id, title: post.title || "", createdAt: serverTimestamp()
  });
}

async function restore(p) {
  if (!(await confirmDialog("이 글을 다시 보이게 할까요?", "신고 수는 0으로 돌아갑니다. 이미 신고한 교사는 같은 글을 다시 신고할 수 없어요.", "복구"))) return;
  const note = $("reportNote");
  try {
    await updateDoc(doc(db, "posts", p.id), { hidden: false, reportCount: 0 });
    await log("restore", p);
    note.textContent = "글을 복구했어요."; note.className = "note";
    state.open = null;
    await loadReports();
  } catch (error) {
    note.textContent = messageOf(error) || "복구하지 못했어요."; note.className = "note err";
  }
}

async function remove(p) {
  if (!(await confirmDialog("이 글을 삭제할까요?", "삭제한 글은 되돌릴 수 없어요. 처리 기록은 남습니다.", "삭제"))) return;
  const note = $("reportNote");
  try {
    await log("delete", p);
    await deleteDoc(doc(db, "posts", p.id));
    note.textContent = "글을 삭제했어요."; note.className = "note";
    state.open = null;
    await loadReports();
  } catch (error) {
    note.textContent = messageOf(error) || "삭제하지 못했어요."; note.className = "note err";
  }
}

// ---------- 관리 기록 ----------
async function loadLog() {
  const rows = $("logRows");
  rows.replaceChildren();
  let items = [];
  try {
    const snap = await getDocs(query(collection(db, "moderationLog"), orderBy("createdAt", "desc"), limit(100)));
    items = snap.docs.map((d) => d.data());
  } catch (error) {
    $("logEmpty").hidden = false;
    $("logEmpty").textContent = messageOf(error) || "기록을 불러오지 못했어요.";
    return;
  }
  $("logEmpty").textContent = "아직 기록이 없어요.";
  $("logEmpty").hidden = items.length > 0;
  for (const it of items) {
    rows.append(h("tr", {},
      h("td", { class: "n" }, stamp(it.createdAt)),
      h("td", { class: "st" + (String(it.action).endsWith("delete") ? " hid" : "") }, ACTION_LABEL[it.action] || it.action),
      h("td", { class: "t" }, it.title || it.targetId)));
  }
}

async function removeAccount(p) {
  if (!(await confirmDialog("작성자 계정을 삭제할까요?", "이 글을 쓴 교사의 계정과 모든 글·답변·인증 기록이 지워지고, 되돌릴 수 없어요. 같은 구글 계정으로는 다시 가입할 수 없어요.", "계정 삭제"))) return;
  const note = $("reportNote");
  try {
    await adminDeleteAccount({ uid: p.authorUid });
    note.textContent = "작성자 계정을 삭제했어요."; note.className = "note";
    state.open = null;
    await loadReports();
  } catch (error) {
    note.textContent = messageOf(error) || "계정을 삭제하지 못했어요."; note.className = "note err";
  }
}

// ---------- 공지 관리 ----------
async function loadNotices() {
  try {
    const snap = await getDocs(query(collection(db, "notices"), orderBy("createdAt", "desc"), limit(100)));
    state.notices = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    state.notices = [];
    nsay(messageOf(error) || "공지를 불러오지 못했어요.", true);
  }
  renderNotices();
}

function nsay(text, bad) { $("nNote").textContent = text; $("nNote").className = "note" + (bad ? " err" : ""); }

function resetNoticeForm() {
  state.editing = null;
  $("nTitle").value = ""; $("nBody").value = ""; $("nPin").checked = false;
  $("nSave").textContent = "공지 올리기"; $("nCancel").hidden = true;
  $("nCount").textContent = "0 / 3000";
}

function renderNotices() {
  const items = state.notices;
  $("nSec").textContent = `올린 공지 ${items.length}건`;
  $("noticeEmpty").hidden = items.length > 0;
  const rows = $("noticeRows");
  rows.replaceChildren();
  for (const n of items) {
    rows.append(h("tr", {},
      h("td", { class: "t" }, h("span", { class: "tt" }, n.title), h("small", {}, stamp(n.createdAt))),
      h("td", { class: "st" + (n.pinned ? " hid" : "") }, n.pinned ? "고정" : "-"),
      h("td", { class: "acts" },
        h("button", { type: "button", onclick: () => {
          state.editing = n;
          $("nTitle").value = n.title; $("nBody").value = n.body; $("nPin").checked = n.pinned === true;
          $("nSave").textContent = "수정 저장"; $("nCancel").hidden = false;
          $("nCount").textContent = `${n.body.length} / 3000`;
          $("nTitle").focus(); nsay("");
        } }, "수정"),
        h("button", { type: "button", class: "del", onclick: () => removeNotice(n) }, "삭제"))));
  }
}

async function saveNotice() {
  const title = $("nTitle").value.trim(), body = $("nBody").value.trim();
  if (!title || !body) return nsay("제목과 내용을 모두 적어 주세요.", true);
  $("nSave").disabled = true;
  try {
    if (state.editing) {
      await updateDoc(doc(db, "notices", state.editing.id), { title, body, pinned: $("nPin").checked, createdAt: state.editing.createdAt });
      await log("notice-update", { id: state.editing.id, title }, "notice");
      nsay("공지를 고쳤어요.");
    } else {
      const ref = await addDoc(collection(db, "notices"), { title, body, pinned: $("nPin").checked, createdAt: serverTimestamp() });
      await log("notice-create", { id: ref.id, title }, "notice");
      nsay("공지를 올렸어요.");
    }
    resetNoticeForm();
    await loadNotices();
  } catch (error) {
    nsay(messageOf(error) || "저장하지 못했어요.", true);
  } finally {
    $("nSave").disabled = false;
  }
}

async function removeNotice(n) {
  if (!(await confirmDialog("이 공지를 삭제할까요?", "삭제한 공지는 되돌릴 수 없어요. 처리 기록은 남습니다.", "삭제"))) return;
  try {
    await log("notice-delete", n, "notice");
    await deleteDoc(doc(db, "notices", n.id));
    if (state.editing?.id === n.id) resetNoticeForm();
    nsay("공지를 삭제했어요.");
    await loadNotices();
  } catch (error) {
    nsay(messageOf(error) || "삭제하지 못했어요.", true);
  }
}

$("nSave").addEventListener("click", saveNotice);
$("nCancel").addEventListener("click", () => { resetNoticeForm(); nsay(""); });
$("nBody").addEventListener("input", () => { $("nCount").textContent = `${$("nBody").value.length} / 3000`; });
resetNoticeForm();

// ---------- 회원 관리 ----------
const MEMBER_STATUS = { active: "유효", expiring: "곧 만료", expired: "만료", none: "인증 기록 없음" };

function dateOf(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

function msay(text, bad) { $("memberNote").textContent = text; $("memberNote").className = "note" + (bad ? " err" : ""); }

async function loadMembers() {
  msay("");
  try {
    const { data } = await adminListMembers();
    state.members = data.members || [];
    state.memberTotal = data.total || 0;
  } catch (error) {
    msay(messageOf(error) || "회원 목록을 불러오지 못했어요.", true);
    return;
  }
  renderMembers();
}

function renderMembers() {
  const all = state.members;
  const count = (s) => all.filter((m) => m.status === s).length;
  $("mSum").replaceChildren(
    h("div", {}, h("dt", {}, "전체 회원"), h("dd", {}, String(state.memberTotal))),
    h("div", {}, h("dt", {}, "곧 만료"), h("dd", { class: count("expiring") ? "red" : "" }, String(count("expiring")))),
    h("div", {}, h("dt", {}, "만료"), h("dd", {}, String(count("expired")))),
    h("div", {}, h("dt", {}, "인증 기록 없음"), h("dd", {}, String(count("none")))));

  const q = $("mSearch").value.trim().toLowerCase();
  const filter = $("mFilter").value;
  const shown = all.filter((m) => (!filter || m.status === filter) && (!q || m.nickname.toLowerCase().includes(q)));
  $("memberEmpty").hidden = shown.length > 0;
  const rows = $("memberRows");
  rows.replaceChildren();
  for (const m of shown) {
    const hasRecord = m.status !== "none";
    rows.append(h("tr", {},
      h("td", { class: "t" }, h("b", {}, m.nickname || "(닉네임 없음)"), h("small", {}, `가입 ${dateOf(m.createdAt) || "-"}`)),
      h("td", { class: "n" }, hasRecord ? `${m.emailDomain || "-"} · ${dateOf(m.expiresAt)}까지` : "-"),
      h("td", { class: "st" + (m.status === "expired" ? " hid" : m.status === "expiring" ? " warn" : "") }, MEMBER_STATUS[m.status] || m.status),
      h("td", { class: "acts" },
        h("button", { type: "button", disabled: !hasRecord, onclick: () => setVerification(m, "extend") }, "1년 연장"),
        h("button", { type: "button", class: "del", disabled: !hasRecord || m.status === "expired", onclick: () => setVerification(m, "revoke") }, "인증 해제"),
        h("button", { type: "button", class: "del", onclick: () => deleteMember(m) }, "계정 삭제"))));
  }
}

async function setVerification(m, action) {
  const extend = action === "extend";
  if (!(await confirmDialog(extend ? "교사 인증을 연장할까요?" : "교사 인증을 해제할까요?",
    extend ? "오늘부터 1년으로 다시 잡아요." : "이 회원은 다시 인증하기 전까지 게시판과 생기부 도우미를 쓸 수 없어요. 글과 답변은 그대로 남아요.",
    extend ? "연장" : "해제"))) return;
  try {
    await adminSetVerification({ uid: m.uid, action });
    msay(extend ? "인증을 1년 연장했어요." : "인증을 해제했어요. 이미 로그인한 기기는 최대 1시간 안에 반영돼요.");
    await loadMembers();
  } catch (error) {
    msay(messageOf(error) || "처리하지 못했어요.", true);
  }
}

async function deleteMember(m) {
  if (!(await confirmDialog("회원 계정을 삭제할까요?", "이 회원의 계정과 모든 글·답변·인증 기록이 지워지고, 되돌릴 수 없어요. 같은 구글 계정으로는 다시 가입할 수 없어요.", "삭제"))) return;
  try {
    await adminDeleteAccount({ uid: m.uid });
    msay("계정을 삭제했어요.");
    await loadMembers();
  } catch (error) {
    msay(messageOf(error) || "계정을 삭제하지 못했어요.", true);
  }
}

$("mSearch").addEventListener("input", renderMembers);
$("mFilter").addEventListener("change", renderMembers);

function show(view) {
  for (const [name, id, btn] of [["reports", "vReports", "mReports"], ["notices", "vNotices", "mNotices"], ["members", "vMembers", "mMembers"], ["log", "vLog", "mLog"]]) {
    $(id).hidden = name !== view;
    $(btn).setAttribute("aria-current", String(name === view));
  }
  if (view === "reports") loadReports();
  else if (view === "notices") loadNotices();
  else if (view === "members") loadMembers();
  else loadLog();
}
$("mReports").addEventListener("click", () => show("reports"));
$("mNotices").addEventListener("click", () => show("notices"));
$("mMembers").addEventListener("click", () => show("members"));
$("mLog").addEventListener("click", () => show("log"));
