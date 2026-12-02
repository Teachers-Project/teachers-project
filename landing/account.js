// 교무실 서랍 계정. 구글 로그인과 교사 인증(교육청 메일 + 6자리 번호)을 한곳에서 다룬다.
// Firebase 웹 설정은 공개되어도 되는 값이며, 접근은 Firestore 규칙과 서버 함수가 제한한다.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { connectFirestoreEmulator, doc, getDoc, getFirestore } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-functions.js";

const firebaseConfig = {
    apiKey: "AIzaSyDVP3mGi-3ZQy3zYiNkqOf9y-n8l7GbSz4",
    authDomain: "goldenbellteacher.firebaseapp.com",
    projectId: "goldenbellteacher",
    storageBucket: "goldenbellteacher.firebasestorage.app",
    messagingSenderId: "973341505718",
    appId: "1:973341505718:web:952c777fffa9a4f0418e17"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
export const db = getFirestore(app);
const functions = getFunctions(app, "asia-northeast3");

// 내 PC에서 테스트할 때만 에뮬레이터에 연결한다(localhost). 배포된 사이트는 영향이 없다.
if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

// 서버(functions/lib/domains.js)와 같은 목록. 입력 단계에서 바로 알려 주려고 두고, 최종 판단은 서버가 한다.
export const TEACHER_DOMAINS = ["sen.go.kr","pen.go.kr","dge.go.kr","ice.go.kr","gen.go.kr","dje.go.kr","use.go.kr","sje.go.kr","goe.go.kr","kwe.go.kr","gwe.go.kr","cbe.go.kr","cne.go.kr","jbe.go.kr","jbedu.kr","jne.go.kr","jge.go.kr","gbe.kr","gne.go.kr","jje.go.kr","korea.kr"];

export function isTeacherMail(value) {
    const mail = String(value || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
        return false;
    }
    return TEACHER_DOMAINS.includes(mail.slice(mail.lastIndexOf("@") + 1));
}

export function watchAuth(callback) {
    return onAuthStateChanged(auth, callback);
}

export function signInWithGoogle() {
    return signInWithPopup(auth, new GoogleAuthProvider());
}

export function logout() {
    return signOut(auth);
}

// 교사 인증 기록을 읽는다. 없거나 만료되면 valid가 false다.
export async function readVerification(uid) {
    const snapshot = await getDoc(doc(db, "teacherVerifications", uid));
    if (!snapshot.exists()) {
        return null;
    }
    const data = snapshot.data();
    const expiresAt = data.expiresAt?.toDate?.() || null;
    return { domain: data.emailDomain || "", expiresAt, valid: expiresAt !== null && expiresAt.getTime() > Date.now() };
}

export const requestCode = httpsCallable(functions, "sendTeacherCode");
export const confirmCode = httpsCallable(functions, "verifyTeacherCode");
export const reportContent = httpsCallable(functions, "reportContent");
export const deleteMyAccount = httpsCallable(functions, "deleteMyAccount");
export const adminDeleteAccount = httpsCallable(functions, "adminDeleteAccount");
export const adminListMembers = httpsCallable(functions, "adminListMembers");
export const adminSetVerification = httpsCallable(functions, "adminSetVerification");

// 서버가 한국어로 보낸 안내는 그대로 보여 주고, 그 밖의 오류는 일반 문구로 바꾼다.
export function messageOf(error) {
    if (error?.code === "auth/popup-closed-by-user" || error?.code === "auth/cancelled-popup-request") {
        return "";
    }
    if (error?.code === "auth/popup-blocked") {
        return "팝업이 막혔어요. 브라우저에서 팝업을 허용한 뒤 다시 눌러 주세요.";
    }
    if (String(error?.code || "").startsWith("functions/") && error.message && !/^(internal|unauthenticated)$/i.test(error.message)) {
        return error.message;
    }
    return "잠시 뒤에 다시 시도해 주세요.";
}
