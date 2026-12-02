package kr.teachers.record.auth;

import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 오늘 남은 호출 횟수. 호출 횟수를 쓰지 않는다. */
@RestController
@RequestMapping("/api/saenggibu")
public class UsageController {

    private final DailyLimiter limiter;
    private final int polishLimit;
    private final int spellcheckLimit;

    public UsageController(
            DailyLimiter limiter,
            @Value("${saenggibu.limit.polish-per-day:30}") int polishLimit,
            @Value("${saenggibu.limit.spellcheck-per-day:60}") int spellcheckLimit) {
        this.limiter = limiter;
        this.polishLimit = polishLimit;
        this.spellcheckLimit = spellcheckLimit;
    }

    @GetMapping("/usage")
    public Map<String, Integer> usage(@RequestAttribute(TeacherAuthFilter.UID) String uid) {
        return Map.of(
                "polishLimit", polishLimit,
                "polishLeft", limiter.remaining("polish:" + uid, polishLimit),
                "spellcheckLimit", spellcheckLimit,
                "spellcheckLeft", limiter.remaining("spellcheck:" + uid, spellcheckLimit));
    }
}
