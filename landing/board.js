// 교사 익명 게시판 화면. 글은 posts, 답변은 posts/{id}/comments에 저장한다.
// 작성자는 화면에 드러내지 않고, 글마다 "익명 교사 N"으로만 보여 준다(authorUid와 글 id로 계산).
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, startAfter, updateDoc, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { db, messageOf, readVerification, reportContent, watchAuth } from "./account.js";

const PAGE = 30;
const EDIT_MS = 24 * 60 * 60 * 1000;
const $ = (id) => document.getElementById(id);

const state = { user: null, admin: false, cat: "", mine: false, posts: [], last: null, selected: null, busy: false, q: "", notices: [], expiresAt: null };

// 사용자가 쓴 글은 textContent로만 넣는다(innerHTML 사용 금지).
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

function anon(uid, postId) {
  let n = 0;
  for (const ch of uid + postId) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return `익명 교사 ${(n % 97) + 1}`;
}

// 삭제처럼 되돌릴 수 없는 동작 앞에서 묻는 확인창. 확인하면 true, 취소·Esc·바깥 클릭이면 false.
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

function when(ts) {
  const d = ts?.toDate?.();
  if (!d) return "";
  const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  const pad = (v) => String(v).padStart(2, "0");
  if (diff === 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (diff === 1) return "어제";
  return `${d.getMonth() + 1}.${d.getDate()}`;
}

function gate(title, body, link) {
  $("app").hidden = true;
  const box = $("gate");
  box.hidden = false;
  box.replaceChildren(h("h2", {}, title), h("p", {}, body), link ? h("a", { class: "go", href: link[0] }, link[1]) : null);
}

watchAuth(async (user) => {
  state.user = user;
  $("navMine").hidden = !user;
  $("navOut").hidden = !user;
  if (!user) {
    return gate("로그인이 필요해요", "교사 게시판은 로그인한 교사만 볼 수 있어요.", ["/login", "로그인하기"]);
  }
  // 관리자는 교사 인증 없이도 게시판을 볼 수 있다(규칙의 isBoardAdmin과 같은 기준).
  try { state.admin = (await user.getIdTokenResult()).claims.admin === true; } catch { state.admin = false; }
  let record = null;
  try { record = await readVerification(user.uid); } catch { record = null; }
  const verified = record?.valid === true;
  if (!verified && !state.admin) {
    if (record) {
      return gate("교사 인증이 끝났어요", "다시 인증하면 이어서 볼 수 있어요. 글과 답변은 그대로 남아 있어요.", ["/signup?renew=1", "다시 인증하기"]);
    }
    return gate("교사 인증이 필요해요", "교육청 메일로 인증하면 게시판을 볼 수 있어요. 인증은 1년 동안 유지됩니다.", ["/signup", "교사 인증하기"]);
  }
  state.expiresAt = verified ? record.expiresAt : null;
  $("writeBtn").hidden = !verified; // 인증 없는 관리자는 읽기만(글쓰기 규칙은 교사 인증이 필요)
  $("navAdmin").hidden = !state.admin;
  $("navBell").hidden = false;
  $("gate").hidden = true;
  $("app").hidden = false;
  showPlaceholder();
  showRenew();
  load(true);
  loadNoticeList().then(() => { renderBell(); renderRows(); });
});

// ---------- 목록 ----------
async function load(reset) {
  if (state.cat === "공지" && !state.mine) {
    state.posts = [];
    await loadNoticeList();
    $("more").hidden = true;
    renderRows();
    renderBell();
    return;
  }
  if (state.busy) return;
  state.busy = true;
  if (reset) { state.posts = []; state.last = null; }
  const parts = [collection(db, "posts")];
  if (state.mine) {
    parts.push(where("authorUid", "==", state.user.uid));
  } else {
    parts.push(where("hidden", "==", false));
    if (state.cat) parts.push(where("category", "==", state.cat));
  }
  parts.push(orderBy("createdAt", "desc"));
  if (state.last) parts.push(startAfter(state.last));
  parts.push(limit(PAGE));
  try {
    const snap = await getDocs(query(...parts));
    snap.docs.forEach((d) => state.posts.push({ id: d.id, ...d.data() }));
    state.last = snap.docs.at(-1) || state.last;
    $("more").hidden = snap.size < PAGE;
    renderRows();
  } catch (error) {
    $("rows").replaceChildren();
    $("more").hidden = true;
    $("empty").hidden = false;
    $("empty").textContent = messageOf(error) || "글을 불러오지 못했어요.";
  } finally {
    state.busy = false;
  }
}

function renderRows() {
  const rows = $("rows");
  rows.replaceChildren();
  const needle = state.q.trim().toLowerCase();
  const noticeTab = state.cat === "공지" && !state.mine;
  const asNotice = (n) => ({ ...n, notice: true, category: "공지" });
  const base = noticeTab ? state.notices.map(asNotice) : state.posts;
  const found = needle
    ? base.filter((p) => p.hidden !== true && `${p.title} ${p.body}`.toLowerCase().includes(needle))
    : base;
  const pinned = !noticeTab && !state.mine && state.cat === "" && !needle
    ? state.notices.filter((n) => n.pinned === true).slice(0, 2).map(asNotice)
    : [];
  const shown = [...pinned, ...found];
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = needle
    ? "불러온 글 중에 찾는 글이 없어요. 더 보기를 눌러 이어서 찾아 보세요."
    : noticeTab ? "아직 공지가 없어요."
    : state.mine ? "내가 쓴 글이 아직 없어요." : "아직 글이 없어요. 첫 글을 남겨 보세요.";
  for (const p of shown) {
    const hid = p.hidden === true;
    const snip = hid ? "" : String(p.body || "").replace(/\s+/g, " ").slice(0, 90);
    rows.append(h("button", {
      type: "button", class: "row" + (hid ? " hid" : ""), "aria-current": String(state.selected?.id === p.id),
      onclick: () => (p.notice ? openNotice(p) : openPost(p.id))
    },
      h("span", { class: "cat" + (p.category === "질문" || p.notice ? " q" : "") }, p.category),
      h("span", { class: "title" }, hid ? (p.authorUid === state.user?.uid ? `가려짐 · ${p.title}` : "신고 누적으로 가려진 글입니다") : p.title),
      snip ? h("span", { class: "snip" }, snip) : null,
      h("span", { class: "meta" }, `${p.notice ? "운영자" : anon(p.authorUid, p.id)} · ${when(p.createdAt)}${p.commentCount > 0 ? ` · ${p.category === "질문" ? "답변" : "댓글"} ${p.commentCount}` : ""}`)));
  }
}

function setView(view) { $("cols").dataset.view = view; }

function showPlaceholder() {
  setView("list");
  $("pane").replaceChildren(h("p", { class: "hint" }, "글을 고르면 여기에 보여요."));
}

// ---------- 상세 ----------
async function openPost(id) {
  const pane = $("pane");
  setView("detail");
  pane.replaceChildren(backButton(), h("p", { class: "hint" }, "불러오는 중이에요."));
  let post;
  try {
    const snap = await getDoc(doc(db, "posts", id));
    if (!snap.exists()) throw new Error("없는 글");
    post = { id, ...snap.data() };
  } catch {
    pane.replaceChildren(backButton(), h("p", { class: "note err" }, "글을 불러오지 못했어요."));
    return;
  }
  state.selected = post;
  renderRows();
  renderDetail(post);
}

function backButton() {
  return h("button", { type: "button", class: "back", onclick: () => { state.selected = null; renderRows(); showPlaceholder(); } }, "← 목록");
}

async function renderDetail(post) {
  const pane = $("pane");
  const mineOwn = post.authorUid === state.user.uid;
  const editable = mineOwn && post.createdAt && Date.now() < post.createdAt.toMillis() + EDIT_MS;
  const note = h("p", { class: "note", role: "status" });
  const say = (text, bad) => { note.textContent = text; note.className = "note" + (bad ? " err" : ""); };

  const acts = h("div", { class: "acts" });
  if (editable) acts.append(h("button", { type: "button", onclick: () => renderForm(post) }, "수정"));
  if (mineOwn || state.admin) acts.append(deleteButton(post, say));
  if (!mineOwn) acts.append(h("button", { type: "button", onclick: () => report(post, say) }, "신고"));
  acts.append(h("span", {}, `신고 ${post.reportCount ?? 0}건 · 3건이면 자동으로 가려짐`));

  const replies = h("div", { class: "replies" });
  pane.replaceChildren(
    backButton(),
    h("h2", {}, post.title),
    post.hidden === true ? h("p", { class: "note err" }, "신고가 쌓여 다른 교사에게는 보이지 않아요. 운영자가 검토합니다.") : null,
    h("p", { class: "meta" }, `${post.category} · ${anon(post.authorUid, post.id)}${mineOwn ? " (나)" : ""} · ${when(post.createdAt)}`),
    h("p", { class: "text" }, post.body),
    acts, note, replies);
  await loadReplies(post, replies);
}

function deleteButton(post, say) {
  const btn = h("button", { type: "button" }, "삭제");
  btn.addEventListener("click", async () => {
    if (!(await confirmDialog("이 글을 삭제할까요?", "삭제한 글과 달린 답변은 되돌릴 수 없어요.", "삭제"))) return;
    try {
      await deleteDoc(doc(db, "posts", post.id));
      state.selected = null;
      showPlaceholder();
      load(true);
    } catch (error) {
      say(messageOf(error) || "삭제하지 못했어요.", true);
    }
  });
  return btn;
}

async function report(post, say) {
  try {
    const { data } = await reportContent({ type: "post", id: post.id });
    if (data?.duplicate) return say("이미 신고한 글이에요.");
    say(data?.hidden ? "신고가 쌓여 글이 가려졌어요." : "신고했어요. 3명이 신고하면 글이 가려져요.");
  } catch (error) {
    say(messageOf(error) || "신고하지 못했어요.", true);
  }
}

async function loadReplies(post, box) {
  let items = [];
  try {
    const snap = await getDocs(query(collection(db, "posts", post.id, "comments"), where("hidden", "==", false), orderBy("createdAt", "asc")));
    items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    box.replaceChildren(h("p", { class: "note err" }, messageOf(error) || "답변을 불러오지 못했어요."));
    return;
  }
  const word = post.category === "질문" ? "답변" : "댓글";
  box.replaceChildren(h("span", { class: "count" }, `${word} ${items.length}`));
  for (const c of items) {
    const own = c.authorUid === state.user.uid;
    const label = c.authorUid === post.authorUid ? "글쓴이" : anon(c.authorUid, post.id);
    const by = h("div", { class: "by" }, h("span", {}, `${label}${own ? " (나)" : ""} · ${when(c.createdAt)}`));
    if (!own) {
      const rbtn = h("button", { type: "button" }, "신고");
      rbtn.addEventListener("click", async () => {
        rbtn.disabled = true;
        try {
          const { data } = await reportContent({ type: "comment", id: c.id, postId: post.id });
          rbtn.textContent = data?.duplicate ? "이미 신고함" : "신고함";
        } catch (error) {
          rbtn.disabled = false;
          rbtn.textContent = "신고 실패";
        }
      });
      by.append(rbtn);
    }
    if (own || state.admin) {
      by.append(h("button", { type: "button", onclick: async () => {
        if (!(await confirmDialog(`${word}을 삭제할까요?`, "삭제한 내용은 되돌릴 수 없어요.", "삭제"))) return;
        try { await deleteDoc(doc(db, "posts", post.id, "comments", c.id)); await loadReplies(post, box); } catch { /* 실패하면 그대로 둔다 */ }
      } }, "삭제"));
    }
    box.append(h("div", { class: "reply" }, by, h("p", {}, c.body)));
  }
  const input = h("textarea", { "aria-label": `${word} 입력`, placeholder: `${word}을 입력하세요`, maxlength: "500" });
  const send = h("button", { type: "button", class: "btn" }, "등록");
  send.addEventListener("click", async () => {
    const body = input.value.trim();
    if (!body) return;
    send.disabled = true;
    try {
      await addDoc(collection(db, "posts", post.id, "comments"), { authorUid: state.user.uid, body, hidden: false, reportCount: 0, createdAt: serverTimestamp() });
      await loadReplies(post, box);
    } catch (error) {
      send.disabled = false;
      box.append(h("p", { class: "note err" }, messageOf(error) || "등록하지 못했어요."));
    }
  });
  box.append(h("div", { class: "compose" }, input, send));
}

// ---------- 글쓰기·수정 ----------
function renderForm(post) {
  const editing = Boolean(post);
  let cat = post?.category || "자유";
  setView("write");
  const title = h("input", { type: "text", id: "fTitle", maxlength: "80", value: post?.title || "", autocomplete: "off" });
  const body = h("textarea", { id: "fBody", maxlength: "2000" });
  body.value = post?.body || "";
  const count = h("p", { class: "count" }, "");
  const note = h("p", { class: "note", role: "status" });
  const upd = () => { count.textContent = `${body.value.length} / 2000`; };
  body.addEventListener("input", upd); upd();

  const catBtns = ["질문", "자유"].map((c) => h("button", { type: "button", "aria-pressed": String(c === cat), onclick: () => {
    cat = c; catBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === cat)));
  } }, c));

  const save = h("button", { type: "button", class: "btn" }, editing ? "저장" : "올리기");
  save.addEventListener("click", async () => {
    const t = title.value.trim(), b = body.value.trim();
    if (!t || !b) { note.textContent = "제목과 내용을 모두 적어 주세요."; note.className = "note err"; return; }
    save.disabled = true;
    try {
      if (editing) {
        await updateDoc(doc(db, "posts", post.id), { category: cat, title: t, body: b });
        await load(true);
        openPost(post.id);
      } else {
        const ref = await addDoc(collection(db, "posts"), {
          authorUid: state.user.uid, category: cat, title: t, body: b, hidden: false, reportCount: 0, createdAt: serverTimestamp()
        });
        await load(true);
        openPost(ref.id);
      }
    } catch (error) {
      save.disabled = false;
      note.textContent = messageOf(error) || "저장하지 못했어요.";
      note.className = "note err";
    }
  });
  const cancel = h("button", { type: "button", class: "btn ghost", onclick: () => (editing ? openPost(post.id) : (showPlaceholder())) }, "취소");

  $("pane").replaceChildren(
    backButton(),
    h("h2", {}, editing ? "글 고치기" : "글쓰기"),
    h("div", { class: "form" },
      h("div", {}, h("label", {}, "구분"), h("div", { class: "cats" }, catBtns)),
      h("div", {}, h("label", { for: "fTitle" }, "제목"), title),
      h("div", {}, h("label", { for: "fBody" }, "내용"), body, count),
      h("p", { class: "note" }, "작성자는 드러나지 않아요. 올린 뒤 24시간 안에만 고칠 수 있어요."),
      note,
      h("div", { class: "row2" }, save, cancel)));
  title.focus();
}

// ---------- 공지 ----------
async function loadNoticeList() {
  try {
    const snap = await getDocs(query(collection(db, "notices"), orderBy("createdAt", "desc"), limit(30)));
    state.notices = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch {
    state.notices = [];
  }
}

function openNotice(n) {
  state.selected = n;
  markRead(n.id);
  renderRows();
  renderBell();
  setView("detail");
  $("pane").replaceChildren(
    backButton(),
    h("h2", {}, n.title),
    h("p", { class: "meta" }, `공지 · 운영자 · ${when(n.createdAt)}`),
    h("p", { class: "text" }, n.body));
}

function selectTab(cat) {
  state.cat = cat;
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === cat)));
  state.mine = false;
  $("navAll").className = "on"; $("navMine").className = "";
}

// 읽음 표시는 이 브라우저에만 저장한다. 저장이 안 되면 읽지 않음으로 계속 보인다.
const seenKey = () => `board.seen.${state.user?.uid}`;
function readSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(seenKey()) || "[]")); } catch { return new Set(); }
}
function markRead(id) {
  try {
    const seen = readSeen(); seen.add(id);
    localStorage.setItem(seenKey(), JSON.stringify([...seen].slice(-100)));
  } catch { /* 저장하지 못해도 화면은 그대로 동작한다 */ }
}

// ---------- 인증 만료 안내 ----------
function daysLeft() {
  if (!state.expiresAt) return Infinity;
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((day(state.expiresAt) - day(new Date())) / 86400000);
}
const todayKey = () => new Date().toDateString();
const hideKey = () => `board.renewHide.${state.user?.uid}`;

function showRenew() {
  const left = daysLeft();
  const box = $("renew");
  if (left > 14) { box.hidden = true; return; }
  const urgent = left <= 3;
  let hiddenToday = false;
  try { hiddenToday = localStorage.getItem(hideKey()) === todayKey(); } catch { hiddenToday = false; }
  if (!urgent && hiddenToday) { box.hidden = true; return; }
  const date = state.expiresAt.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
  $("renewMsg").textContent = left <= 0
    ? "교사 인증이 오늘 끝나요. 끝나면 게시판을 볼 수 없어요."
    : `교사 인증이 ${left}일 뒤(${date})에 끝나요. 끝나면 게시판을 볼 수 없어요.`;
  box.classList.toggle("urgent", urgent);
  $("renewX").hidden = urgent;
  box.hidden = false;
}
$("renewX").addEventListener("click", () => {
  try { localStorage.setItem(hideKey(), todayKey()); } catch { /* 저장하지 못하면 계속 보인다 */ }
  $("renew").hidden = true;
});

// ---------- 알림 ----------
function bellItems() {
  const items = [];
  const left = daysLeft();
  if (left <= 14) {
    items.push({ sys: true, title: left <= 0 ? "교사 인증이 오늘 끝나요" : `교사 인증이 ${left}일 뒤에 끝나요`, meta: "다시 인증하기" });
  }
  const seen = readSeen();
  const recent = Date.now() - 30 * 86400000;
  for (const n of state.notices.slice(0, 10)) {
    if (!seen.has(n.id) && (n.createdAt?.toMillis?.() ?? 0) > recent) items.push({ notice: n, title: n.title, meta: `공지 · ${when(n.createdAt)}` });
  }
  return items;
}

function renderBell() {
  const items = bellItems();
  const dot = $("bellN");
  dot.hidden = items.length === 0;
  dot.textContent = String(items.length);
  const panel = $("bellPanel");
  panel.replaceChildren(
    h("div", { class: "bh" }, "알림"),
    items.length === 0 ? h("p", { class: "bempty" }, "새 알림이 없어요.") : null,
    ...items.map((it) => h("button", { type: "button", class: "bitem", onclick: () => {
      panel.hidden = true; $("navBell").setAttribute("aria-expanded", "false");
      if (it.sys) { location.href = "/signup?renew=1"; return; }
      selectTab("공지"); state.selected = null; load(true).then(() => openNotice(it.notice));
    } },
      it.sys ? h("span", { class: "lab" }, "인증 만료 예정") : h("span", { class: "lab" }, "새 공지"),
      h("span", { class: "bt" }, it.title),
      h("span", { class: "bm" }, it.meta))));
}

$("navBell").addEventListener("click", (e) => {
  e.stopPropagation();
  const panel = $("bellPanel");
  panel.hidden = !panel.hidden;
  $("navBell").setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) renderBell();
});
document.addEventListener("click", (e) => {
  if (!$("bellPanel").hidden && !$("bellPanel").contains(e.target)) { $("bellPanel").hidden = true; $("navBell").setAttribute("aria-expanded", "false"); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("bellPanel").hidden) { $("bellPanel").hidden = true; $("navBell").setAttribute("aria-expanded", "false"); $("navBell").focus(); }
});

// ---------- 이벤트 ----------
document.querySelectorAll(".tabs button").forEach((btn) => btn.addEventListener("click", () => {
  state.cat = btn.dataset.cat;
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
  state.mine = false;
  $("navAll").className = "on"; $("navMine").className = "";
  state.selected = null; showPlaceholder(); load(true);
}));
$("writeBtn").addEventListener("click", () => renderForm(null));
$("more").addEventListener("click", () => load(false));
$("q").addEventListener("input", (e) => { state.q = e.target.value; renderRows(); });
$("navAll").addEventListener("click", () => {
  state.mine = false; $("navAll").className = "on"; $("navMine").className = "";
  state.selected = null; showPlaceholder(); load(true);
});
$("navMine").addEventListener("click", () => {
  state.mine = true; $("navMine").className = "on"; $("navAll").className = "";
  state.selected = null; showPlaceholder(); load(true);
});
