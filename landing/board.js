// 교사 익명 게시판 화면. 글은 posts, 답변은 posts/{id}/comments에 저장한다.
// 작성자는 화면에 드러내지 않고, 글마다 "익명 교사 N"으로만 보여 준다(authorUid와 글 id로 계산).
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, startAfter, updateDoc, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { db, messageOf, readVerification, reportContent, watchAuth } from "./account.js";

const PAGE = 30;
const EDIT_MS = 24 * 60 * 60 * 1000;
const $ = (id) => document.getElementById(id);

const state = { user: null, admin: false, cat: "", mine: false, posts: [], last: null, selected: null, busy: false, q: "" };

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
  let verified = false;
  try { verified = (await readVerification(user.uid))?.valid === true; } catch { verified = false; }
  if (!verified) {
    return gate("교사 인증이 필요해요", "교육청 메일로 인증하면 게시판을 볼 수 있어요. 인증은 1년 동안 유지됩니다.", ["/signup", "교사 인증하기"]);
  }
  try { state.admin = (await user.getIdTokenResult()).claims.admin === true; } catch { state.admin = false; }
  $("navAdmin").hidden = !state.admin;
  $("gate").hidden = true;
  $("app").hidden = false;
  showPlaceholder();
  load(true);
});

// ---------- 목록 ----------
async function load(reset) {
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
  const shown = needle
    ? state.posts.filter((p) => p.hidden !== true && `${p.title} ${p.body}`.toLowerCase().includes(needle))
    : state.posts;
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = needle
    ? "불러온 글 중에 찾는 글이 없어요. 더 보기를 눌러 이어서 찾아 보세요."
    : state.mine ? "내가 쓴 글이 아직 없어요." : "아직 글이 없어요. 첫 글을 남겨 보세요.";
  for (const p of shown) {
    const hid = p.hidden === true;
    const snip = hid ? "" : String(p.body || "").replace(/\s+/g, " ").slice(0, 90);
    rows.append(h("button", {
      type: "button", class: "row" + (hid ? " hid" : ""), "aria-current": String(state.selected?.id === p.id),
      onclick: () => openPost(p.id)
    },
      h("span", { class: "cat" + (p.category === "질문" ? " q" : "") }, p.category),
      h("span", { class: "title" }, hid ? "신고 누적으로 가려진 글입니다" : p.title),
      snip ? h("span", { class: "snip" }, snip) : null,
      h("span", { class: "meta" }, `${anon(p.authorUid, p.id)} · ${when(p.createdAt)}`)));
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
    h("h2", {}, post.hidden === true ? "신고 누적으로 가려진 글입니다" : post.title),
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
    const snap = await getDocs(query(collection(db, "posts", post.id, "comments"), orderBy("createdAt", "asc")));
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
      await addDoc(collection(db, "posts", post.id, "comments"), { authorUid: state.user.uid, body, createdAt: serverTimestamp() });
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
