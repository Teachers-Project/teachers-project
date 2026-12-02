package kr.teachers.record.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class TeacherAccessTest {

    @Test
    void 클레임이_없으면_교사가_아니다() {
        assertEquals(TeacherAccess.Decision.NOT_TEACHER, TeacherAccess.judge(null, 1000L));
    }

    @Test
    void 만료일이_지났으면_만료다() {
        assertEquals(TeacherAccess.Decision.EXPIRED, TeacherAccess.judge(999L, 1000L));
        assertEquals(TeacherAccess.Decision.EXPIRED, TeacherAccess.judge(1000L, 1000L));
    }

    @Test
    void 관리자는_인증이_없거나_끝나도_통과한다() {
        assertEquals(TeacherAccess.Decision.OK, TeacherAccess.judge(null, true, 1000L));
        assertEquals(TeacherAccess.Decision.OK, TeacherAccess.judge(999L, true, 1000L));
        assertEquals(TeacherAccess.Decision.NOT_TEACHER, TeacherAccess.judge(null, false, 1000L));
    }

    @Test
    void 만료일이_남았으면_통과한다() {
        assertEquals(TeacherAccess.Decision.OK, TeacherAccess.judge(1001L, 1000L));
        assertEquals(TeacherAccess.Decision.OK, TeacherAccess.judge(2000.0, 1000L));
    }
}
