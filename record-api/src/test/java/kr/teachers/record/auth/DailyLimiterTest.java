package kr.teachers.record.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class DailyLimiterTest {

    @Test
    void 한도까지만_쓸_수_있다() {
        DailyLimiter limiter = new DailyLimiter(() -> LocalDate.of(2026, 12, 2));
        assertEquals(1, limiter.tryAcquire("polish:a", 2));
        assertEquals(0, limiter.tryAcquire("polish:a", 2));
        assertEquals(-1, limiter.tryAcquire("polish:a", 2));
        assertEquals(0, limiter.remaining("polish:a", 2));
    }

    @Test
    void 사용자와_기능마다_따로_센다() {
        DailyLimiter limiter = new DailyLimiter(() -> LocalDate.of(2026, 12, 2));
        limiter.tryAcquire("polish:a", 1);
        assertEquals(-1, limiter.tryAcquire("polish:a", 1));
        assertEquals(0, limiter.tryAcquire("polish:b", 1));
        assertEquals(0, limiter.tryAcquire("spellcheck:a", 1));
    }

    @Test
    void 날짜가_바뀌면_다시_센다() {
        AtomicReference<LocalDate> day = new AtomicReference<>(LocalDate.of(2026, 12, 2));
        DailyLimiter limiter = new DailyLimiter(day::get);
        limiter.tryAcquire("polish:a", 1);
        assertEquals(-1, limiter.tryAcquire("polish:a", 1));
        day.set(LocalDate.of(2026, 12, 3));
        assertEquals(0, limiter.tryAcquire("polish:a", 1));
    }

    @Test
    void 남은_횟수만_볼_때는_횟수를_쓰지_않는다() {
        DailyLimiter limiter = new DailyLimiter(() -> LocalDate.of(2026, 12, 2));
        assertEquals(3, limiter.remaining("polish:a", 3));
        assertEquals(3, limiter.remaining("polish:a", 3));
    }
}
