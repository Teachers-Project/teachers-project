// 교무실 서랍 계정(Firebase)으로 로그인한다. 생기부 API는 교사 인증이 끝난 계정만 쓸 수 있다.
// Firebase 웹 설정은 공개되어도 되는 값이며, 접근은 서버의 토큰 검증이 제한한다.
// 번들에 넣지 않고 gstatic에서 불러온다(교무실 서랍 landing/account.js와 같은 방식).
// 로컬 개발에서 로그인 없이 쓰려면 .env.development 의 VITE_AUTH_REQUIRED=false 와
// 백엔드의 SAENGGIBU_AUTH_ENABLED=false 를 함께 켠다.

export const authRequired = import.meta.env.VITE_AUTH_REQUIRED !== "false";

const BASE = "https://www.gstatic.com/firebasejs/11.6.0/";
const firebaseConfig = {
  apiKey: "AIzaSyDVP3mGi-3ZQy3zYiNkqOf9y-n8l7GbSz4",
  authDomain: "goldenbellteacher.firebaseapp.com",
  projectId: "goldenbellteacher",
  storageBucket: "goldenbellteacher.firebasestorage.app",
  messagingSenderId: "973341505718",
  appId: "1:973341505718:web:952c777fffa9a4f0418e17",
};

let sdk = null;
async function load() {
  if (!sdk) {
    sdk = (async () => {
      const [appMod, authMod, fnMod] = await Promise.all([
        import(/* @vite-ignore */ BASE + "firebase-app.js"),
        import(/* @vite-ignore */ BASE + "firebase-auth.js"),
        import(/* @vite-ignore */ BASE + "firebase-functions.js"),
      ]);
      const app = appMod.initializeApp(firebaseConfig);
      return { authMod, fnMod, auth: authMod.getAuth(app), functions: fnMod.getFunctions(app, "asia-northeast3") };
    })();
  }
  return sdk;
}

let currentUser = null;

export async function watchAuth(callback) {
  const { authMod, auth } = await load();
  return authMod.onAuthStateChanged(auth, (user) => {
    currentUser = user;
    callback(user);
  });
}

export async function signIn() {
  const { authMod, auth } = await load();
  await authMod.signInWithPopup(auth, new authMod.GoogleAuthProvider());
}

export async function signOutUser() {
  const { authMod, auth } = await load();
  await authMod.signOut(auth);
}

// 토큰에 교사 인증 만료일(teacherUntil)이 있는지 확인한다. 없으면 서버에서 심은 뒤 토큰을 새로 받는다.
// 관리자(admin 클레임)는 교사 인증 없이 쓸 수 있다(서버의 판단과 같은 기준).
// 돌려주는 값: "ok" 교사 인증 유효 또는 관리자 / "none" 교사 인증이 없거나 끝남.
export async function ensureTeacher(user) {
  const valid = (result) => result.claims.admin === true || Number(result.claims.teacherUntil) > Date.now();
  if (valid(await user.getIdTokenResult())) return "ok";
  const { fnMod, functions } = await load();
  const { data } = await fnMod.httpsCallable(functions, "syncTeacherClaim")();
  if (!data?.valid) return "none";
  return valid(await user.getIdTokenResult(true)) ? "ok" : "none";
}

// API 요청에 붙일 헤더. 로그인하지 않았거나 인증이 필요 없는 개발 모드면 비어 있다.
export async function authHeaders() {
  if (!authRequired || !currentUser) return {};
  return { Authorization: `Bearer ${await currentUser.getIdToken()}` };
}
