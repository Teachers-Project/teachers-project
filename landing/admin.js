// 관리자 화면. 신고된 글 보기, 복구, 삭제, 관리 기록. admin 클레임이 있는 계정만 들어온다.
// 규칙(firestore.rules)이 최종 판단을 하며, 이 화면은 관리자가 아니면 아무것도 보여 주지 않는다.
import {
  addDoc, collection, deleteDoc, doc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { db, messageOf, watchAuth } from "./account.js";

const $ = (id) => document.getElementById(id);
const state = { user: null, posts: [], open: null };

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
  renderReports();
}

function renderReports() {
  const posts = state.posts;
  const hidden = posts.filter((p) => p.hidden === true).length;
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
        h("button", { type: "button", class: "del", onclick: () => remove(p) }, "삭제"))));
    if (opened) {
      rows.append(h("tr", { class: "body" }, h("td", { colspan: "4" }, h("p", {}, p.body || ""))));
    }
  }
}

async function log(action, post) {
  await addDoc(collection(db, "moderationLog"), {
    adminUid: state.user.uid, action, targetType: "post", targetId: post.id, title: post.title || "", createdAt: serverTimestamp()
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
      h("td", { class: "st" + (it.action === "delete" ? " hid" : "") }, it.action === "delete" ? "삭제" : "복구"),
      h("td", { class: "t" }, it.title || it.targetId)));
  }
}

function show(view) {
  const reports = view === "reports";
  $("vReports").hidden = !reports;
  $("vLog").hidden = reports;
  $("mReports").setAttribute("aria-current", String(reports));
  $("mLog").setAttribute("aria-current", String(!reports));
  if (reports) loadReports(); else loadLog();
}
$("mReports").addEventListener("click", () => show("reports"));
$("mLog").addEventListener("click", () => show("log"));
