package kr.teachers.record.auth;

import java.time.LocalDate;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * 사용자·기능별 하루 호출 횟수를 센다. 서버 메모리에만 저장하므로 서버가 다시 시작하면 0으로 돌아간다.
 * 서버를 여러 대로 늘리면 대수만큼 허용량이 늘어나므로, 그때는 저장소를 바꿔야 한다.
 */
public class DailyLimiter {

    private final Supplier<LocalDate> today;
    private final ConcurrentHashMap<String, Integer> counts = new ConcurrentHashMap<>();
    private LocalDate day;

    public DailyLimiter(Supplier<LocalDate> today) {
        this.today = today;
        this.day = today.get();
    }

    /** 한 번 쓴다. 성공하면 남은 횟수(0 이상)를, 한도를 넘으면 -1을 돌려준다. */
    public synchronized int tryAcquire(String key, int limit) {
        rollDay();
        int used = counts.getOrDefault(key, 0);
        if (used >= limit) {
            return -1;
        }
        counts.put(key, used + 1);
        return limit - used - 1;
    }

    /** 쓰지 않고 남은 횟수만 본다. */
    public synchronized int remaining(String key, int limit) {
        rollDay();
        return Math.max(0, limit - counts.getOrDefault(key, 0));
    }

    private void rollDay() {
        LocalDate now = today.get();
        if (!now.equals(day)) {
            counts.clear();
            day = now;
        }
    }
}
