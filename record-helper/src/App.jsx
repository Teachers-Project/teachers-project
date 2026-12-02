import { useEffect, useMemo, useRef, useState } from "react";
import { SCHOOL_LEVELS, INPUT_MAX, fieldsFor, countChars } from "./rules/limits.js";
import { byteStatus, countBytes } from "./rules/bytes.js";
import { checkSentence } from "./rules/checks.js";
import { polishSentence, checkSpelling, getUsage } from "./api.js";
import { authRequired, ensureTeacher, signIn, signOutUser, watchAuth } from "./auth.js";
import { REVISIONS, REVISION_YEAR, revisionBody } from "./revisions.js";

const DEFAULT_LEVEL = "middle";

// 수정본에서 원문에 없던 어절만 표시합니다 (눈으로 비교하기 쉽게 하는 용도이며 판정에는 쓰지 않습니다).
function changedWords(original, revised) {
  const known = new Set(original.split(/\s+/).filter(Boolean));
  return revised.split(/(\s+)/).map((part, i) =>
    /^\s+$/.test(part) || known.has(part) ? part : <mark key={i}>{part}</mark>,
  );
}

export default function App() {
  const [level, setLevel] = useState(DEFAULT_LEVEL);
  const fields = fieldsFor(level);
  const fieldKeys = Object.keys(fields);
  const [field, setField] = useState(fieldKeys[0]);
  const [original, setOriginal] = useState("");
  const [revised, setRevised] = useState("");
  const [checked, setChecked] = useState(false); // 수정본을 확인했다는 교사의 동의
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [spellBusy, setSpellBusy] = useState(false);
  const [issues, setIssues] = useState(null); // null: 아직 검사 안 함, []: 오류 없음
  const resultRef = useRef(null);
  // 로그인 상태: loading 확인 중 / out 로그인 전 / need 로그인했지만 교사 인증 없음 / ok 사용 가능
  const [auth, setAuth] = useState(authRequired ? "loading" : "ok");
  const [user, setUser] = useState(null);
  const [authMsg, setAuthMsg] = useState("");
  const [usage, setUsage] = useState(null);

  useEffect(() => {
    if (!authRequired) return undefined;
    let alive = true;
    let stop = () => {};
    watchAuth(async (u) => {
      if (!alive) return;
      setUser(u);
      if (!u) { setAuth("out"); setUsage(null); return; }
      setAuth("loading");
      try {
        const result = await ensureTeacher(u);
        if (alive) setAuth(result === "ok" ? "ok" : "need");
      } catch {
        if (alive) { setAuthMsg("로그인 정보를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요."); setAuth("out"); }
      }
    }).then((unsubscribe) => { stop = unsubscribe; }).catch(() => {
      if (alive) { setAuthMsg("로그인 서비스에 연결하지 못했습니다."); setAuth("out"); }
    });
    return () => { alive = false; stop(); };
  }, []);

  function refreshUsage() {
    getUsage().then(setUsage).catch(() => setUsage(null));
  }
  useEffect(() => {
    if (auth === "ok") refreshUsage();
  }, [auth]);

  async function handleSignIn() {
    setAuthMsg("");
    try { await signIn(); } catch { setAuthMsg("로그인하지 못했습니다. 팝업이 막혔는지 확인해 주세요."); }
  }

  // 수정본이 나오면 비교 화면이 보이도록 자동으로 내려갑니다.
  useEffect(() => {
    setChecked(false);
    if (revised && resultRef.current) resultRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [revised]);

  const limit = fields[field] ?? fields[fieldKeys[0]];
  const check = useMemo(() => checkSentence(original, level), [original, level]);
  const bytes = countBytes(original);
  const chars = countChars(original);
  const bs = byteStatus(bytes, limit.maxChars);

  function changeLevel(next) {
    setLevel(next);
    setField(Object.keys(fieldsFor(next))[0]);
    setRevised("");
  }

  async function handlePolish() {
    setStatus("");
    if (check.blocked) {
      setStatus("학생 식별 정보가 감지되어 다듬기를 보내지 않았습니다. 해당 부분을 지운 뒤 다시 시도하세요.");
      return;
    }
    setBusy(true);
    try {
      const { revised: out } = await polishSentence({ text: original, field });
      setRevised(out);
    } catch (e) {
      setStatus(e.message);
    } finally {
      setBusy(false);
      refreshUsage();
    }
  }

  async function handleSpell() {
    setStatus("");
    if (check.blocked) {
      setStatus("학생 식별 정보가 감지되어 검사를 보내지 않았습니다. 해당 부분을 지운 뒤 다시 시도하세요.");
      return;
    }
    setSpellBusy(true);
    try {
      const { issues: found } = await checkSpelling({ text: original, field });
      setIssues(found);
    } catch (e) {
      setStatus(e.message);
    } finally {
      setSpellBusy(false);
      refreshUsage();
    }
  }

  // 교사가 항목을 직접 눌렀을 때만 그 부분을 바꿉니다 (자동 수정 없음).
  function applyIssue(issue) {
    if (!original.includes(issue.original)) {
      setIssues((list) => list.filter((x) => x !== issue));
      return;
    }
    setOriginal(original.replace(issue.original, issue.suggestion));
    setIssues((list) => list.filter((x) => x !== issue));
    setRevised("");
  }

  function changeOriginal(value) {
    setOriginal(value);
    setIssues(null); // 문장이 바뀌면 이전 검사 결과는 맞지 않을 수 있어 지웁니다.
  }

  function useRevised() {
    changeOriginal(revised);
    setRevised("");
    setStatus("수정본을 입력란에 넣었습니다. 저장되지 않았으니 내용을 한 번 더 확인하세요.");
  }

  return (
    <div className="page">
      <div className="topbar">
        <div className="wrap">
          <a className="brand" href="https://teacher.me.kr/">
            <img src="/mark/mark-64.png" alt="" width="28" height="28" />
            <span>교무실 서랍</span>
          </a>
          <nav className="topnav" aria-label="이동">
            <span className="where" aria-current="page">생활기록부 도우미</span>
            <a className="home" href="https://teacher.me.kr/">홈으로</a>
            {user && (
              <span className="who">
                <span className="who-mail">{user.email}</span>
                <button type="button" className="linkbtn" onClick={signOutUser}>로그아웃</button>
              </span>
            )}
          </nav>
        </div>
      </div>

      <div className="wrap layout">
        <aside className="side">
          <div className="eyebrow-row">
            <p className="eyebrow">생활기록부 도우미</p>
            <span className="chip">초안</span>
          </div>
          <h1>생기부 문장 다듬기</h1>
          <p className="lede">
            교사가 직접 쓴 문장의 표현, 어미, 맞춤법을 다듬는 도구입니다. 내용을 새로 만들지 않으며, 학생 이름이나 학번 같은 식별 정보는 입력하지 마세요.
            최종 내용은 교사가 확인해야 하며, 이 화면은 자동으로 저장하지 않습니다.
          </p>
          <ul className="rules">
            <li><b>학생 정보 없이</b><span>식별 정보가 보이면 다듬기를 멈춥니다.</span></li>
            <li><b>다듬기만</b><span>쓰신 문장의 표현만 고칩니다.</span></li>
            <li><b>확인은 교사가</b><span>원문과 비교한 뒤 쓸지 정합니다.</span></li>
          </ul>
          <details className="news">
            <summary>{REVISION_YEAR}학년도 기재요령, 달라진 점</summary>
            <ul>
              {REVISIONS.map((item) => (
                <li key={item.title}>
                  <b>{item.title}</b>
                  <span>{revisionBody(item, level)}</span>
                  <i>{SCHOOL_LEVELS[level]} 기재요령 {item.pages[level]}쪽</i>
                </li>
              ))}
            </ul>
            <p className="news-note">교육부 주요 개정사항 안내와 {REVISION_YEAR}학년도 기재요령을 바탕으로 정리했습니다. 정확한 내용은 원문을 확인하세요.</p>
          </details>
        </aside>

        {auth !== "ok" ? (
          <main className="work">
            <section className="step gate">
              {auth === "loading" && <p>로그인 상태를 확인하고 있습니다.</p>}
              {auth === "out" && (
                <>
                  <h2>교사 인증을 마친 선생님이 쓸 수 있어요</h2>
                  <p>교무실 서랍(teacher.me.kr) 계정으로 로그인한 뒤, 교육청 공직 메일로 교사 인증을 마치면 이용할 수 있습니다.</p>
                  <div className="actions">
                    <button className="btn primary" onClick={handleSignIn}>구글로 로그인</button>
                  </div>
                  {authMsg && <p className="status" role="status">{authMsg}</p>}
                </>
              )}
              {auth === "need" && (
                <>
                  <h2>교사 인증이 필요해요</h2>
                  <p>{user?.email} 계정은 아직 교사 인증이 없거나 인증 기간이 끝났습니다. 교무실 서랍에서 교육청 메일로 인증하면 이곳에서도 바로 쓸 수 있어요.</p>
                  <div className="actions">
                    <a className="btn primary" href="https://teacher.me.kr/signup">교사 인증하러 가기</a>
                    <button className="btn" onClick={() => window.location.reload()}>인증을 마쳤어요</button>
                  </div>
                </>
              )}
            </section>
          </main>
        ) : (
        <main className="work">
          <section className="step">
            <h2><span className="no">01</span>학교급과 영역</h2>
            <div className="seg" role="radiogroup" aria-label="학교급">
              {Object.entries(SCHOOL_LEVELS).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={level === k}
                  className={level === k ? "on" : ""}
                  onClick={() => changeLevel(k)}
                >
                  {v}
                </button>
              ))}
            </div>
            <label className="field">
              <span className="sr">영역</span>
              <select className="select" value={field} onChange={(e) => setField(e.target.value)}>
                {fieldKeys.map((k) => (
                  <option key={k} value={k}>
                    {fields[k].label}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="step">
            <h2><span className="no">02</span>문장 입력</h2>
            <textarea
              className="editor"
              value={original}
              onChange={(e) => changeOriginal(e.target.value)}
              rows={6}
              maxLength={INPUT_MAX}
              placeholder="교사가 직접 쓴 문장을 입력하세요. 예: 수업 시간에 탐구 활동을 주도적으로 함"
            />
            {limit.maxChars !== null && (
              <div className="gauge" aria-hidden="true">
                <i className={bs.over ? "over" : ""} style={{ width: `${bs.ratio * 100}%` }} />
              </div>
            )}
            <div className={`meta${bs.over ? " over" : ""}`} aria-live="polite">
              {bs.maxBytes === null
                ? `${bytes} 바이트 · ${chars}자 · 이 영역은 별도 글자 수 제한이 없습니다`
                : `${bytes} / ${bs.maxBytes} 바이트 (한글 ${limit.maxChars}자) · ${chars}자`}
              {bs.over && ` · ${-bs.remaining}바이트 초과, 기재요령 기준으로 줄여 주세요`}
              {!bs.over && bs.maxBytes !== null && ` · ${bs.remaining}바이트(한글 약 ${Math.floor(bs.remaining / 3)}자) 남음`}
            </div>

            {check.studentWarnings.length > 0 && (
              <Box kind="block" title="학생 식별 정보 감지 (다듬기 차단)">
                {check.studentWarnings.map((w) => (
                  <div key={w}>· {w}</div>
                ))}
              </Box>
            )}

            {check.prohibited.length > 0 && (
              <Box kind="check" title="기재 금지 표현 확인 필요">
                {check.prohibited.map((p) => (
                  <div key={p.reason}>
                    · {p.reason} <span className="src">[{p.source}]</span>
                  </div>
                ))}
              </Box>
            )}
          </section>

          <section className="step">
            <h2><span className="no">03</span>다듬기와 맞춤법</h2>
            <div className="actions">
              <button className="btn primary" onClick={handlePolish} disabled={busy || !original.trim()}>
                {busy ? "다듬는 중..." : "문장 다듬기"}
              </button>
              <button className="btn" onClick={handleSpell} disabled={spellBusy || !original.trim()}>
                {spellBusy ? "검사하는 중..." : "맞춤법 검사"}
              </button>
            </div>
            {usage && (
              <p className="usage">
                오늘 남은 횟수 · 다듬기 {usage.polishLeft}/{usage.polishLimit} · 맞춤법 검사 {usage.spellcheckLeft}/{usage.spellcheckLimit}
              </p>
            )}
            {status && <p className="status" role="status">{status}</p>}
            {issues && (
              <div className="spell" aria-live="polite">
                {issues.length === 0 ? (
                  <p className="spell-ok">맞춤법·띄어쓰기 오류를 찾지 못했습니다.</p>
                ) : (
                  <>
                    <p className="spell-head">고칠 곳 {issues.length}개 · 항목을 눌러 직접 적용하세요</p>
                    <ul>
                      {issues.map((it) => (
                        <li key={it.original + it.suggestion}>
                          <span className="from">{it.original}</span>
                          <span className="arrow" aria-hidden="true">→</span>
                          <span className="to">{it.suggestion}</span>
                          {it.reason && <span className="why">{it.reason}</span>}
                          <button type="button" className="btn small" onClick={() => applyIssue(it)}>적용</button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </section>

          {revised && (
            <section className="step result" ref={resultRef}>
              <h2><span className="no">04</span>원문과 수정본 비교</h2>
              <div className="compare">
                <div>
                  <h3>원문</h3>
                  <div className="card-text">{original}</div>
                </div>
                <div className="after">
                  <h3>수정본 (AI 다듬기)</h3>
                  <div className="card-text">{changedWords(original, revised)}</div>
                </div>
              </div>
              <p className="note">밑줄 친 부분은 원문과 달라진 어절입니다. 2026학년도 기재요령(초·중·고 p.19)은 AI가 만든 자료를 서술형 항목에 그대로 입력하는 것을 금지하며, 윤문 보조로 쓸 때는 입력 전에 교사가 직접 확인해야 합니다.</p>
              <label className="confirm">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                <span>학생의 실제 수행과 다른 내용이나 과장이 없고, 기재요령의 유의사항을 지켰는지 확인했습니다.</span>
              </label>
              <div className="actions">
                <button className="btn primary" onClick={useRevised} disabled={!checked}>수정본 사용</button>
                <button className="btn" onClick={() => setRevised("")}>닫기 (원문 유지)</button>
              </div>
            </section>
          )}
        </main>
        )}
      </div>
    </div>
  );
}

function Box({ kind, title, children }) {
  return (
    <div className={`alert ${kind}`}>
      <strong>{title}</strong>
      <div>{children}</div>
    </div>
  );
}
