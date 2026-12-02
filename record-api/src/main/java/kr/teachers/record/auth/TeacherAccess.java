package kr.teachers.record.auth;

/** 로그인 토큰의 teacherUntil(교사 인증 만료 시각, ms)로 교사 여부를 판단한다. 관리자(admin 클레임)는 인증 없이 통과한다. */
public final class TeacherAccess {

    public enum Decision { OK, NOT_TEACHER, EXPIRED }

    private TeacherAccess() {
    }

    public static Decision judge(Number teacherUntilMs, boolean admin, long nowMs) {
        if (admin) {
            return Decision.OK;
        }
        return judge(teacherUntilMs, nowMs);
    }

    public static Decision judge(Number teacherUntilMs, long nowMs) {
        if (teacherUntilMs == null) {
            return Decision.NOT_TEACHER;
        }
        return teacherUntilMs.longValue() > nowMs ? Decision.OK : Decision.EXPIRED;
    }
}
