package kr.teachers.record.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpMethod;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 생기부 API 요청을 지킨다. 로그인(Firebase) 토큰을 검증하고, 교사 인증이 유효한지 확인한 뒤,
 * 다듬기·맞춤법 검사는 하루 호출 횟수를 센다. 로컬 개발에서는 saenggibu.auth.enabled=false 로 끌 수 있다.
 */
@Component
public class TeacherAuthFilter extends OncePerRequestFilter {

    public static final String UID = "teacherUid";
    private static final String PREFIX = "/api/saenggibu/";

    private final JwtDecoder decoder;
    private final DailyLimiter limiter;
    private final boolean enabled;
    private final int polishLimit;
    private final int spellcheckLimit;

    public TeacherAuthFilter(
            JwtDecoder decoder,
            DailyLimiter limiter,
            @Value("${saenggibu.auth.enabled:true}") boolean enabled,
            @Value("${saenggibu.limit.polish-per-day:30}") int polishLimit,
            @Value("${saenggibu.limit.spellcheck-per-day:60}") int spellcheckLimit) {
        this.decoder = decoder;
        this.limiter = limiter;
        this.enabled = enabled;
        this.polishLimit = polishLimit;
        this.spellcheckLimit = spellcheckLimit;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith(PREFIX) || HttpMethod.OPTIONS.matches(request.getMethod());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String uid = "dev";
        if (enabled) {
            Jwt jwt = readToken(request);
            if (jwt == null) {
                reject(response, 401, "로그인이 필요합니다.");
                return;
            }
            Object until = jwt.getClaim("teacherUntil");
            boolean admin = Boolean.TRUE.equals(jwt.getClaim("admin"));
            TeacherAccess.Decision decision = TeacherAccess.judge(
                    until instanceof Number ? (Number) until : null, admin, System.currentTimeMillis());
            if (decision == TeacherAccess.Decision.NOT_TEACHER) {
                reject(response, 403, "교사 인증이 필요합니다. teacher.me.kr에서 인증해 주세요.");
                return;
            }
            if (decision == TeacherAccess.Decision.EXPIRED) {
                reject(response, 403, "교사 인증 기간이 끝났습니다. teacher.me.kr에서 다시 인증해 주세요.");
                return;
            }
            uid = jwt.getSubject();
        }
        request.setAttribute(UID, uid);

        String path = request.getRequestURI();
        int limit = path.endsWith("/polish") ? polishLimit : path.endsWith("/spellcheck") ? spellcheckLimit : 0;
        if (limit > 0) {
            String kind = path.endsWith("/polish") ? "polish" : "spellcheck";
            int left = limiter.tryAcquire(kind + ":" + uid, limit);
            if (left < 0) {
                reject(response, 429, "오늘 사용할 수 있는 횟수(" + limit + "회)를 모두 썼습니다. 내일 다시 이용해 주세요.");
                return;
            }
            response.setHeader("X-Remaining", String.valueOf(left));
        }
        chain.doFilter(request, response);
    }

    private Jwt readToken(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header == null || !header.startsWith("Bearer ")) {
            return null;
        }
        try {
            return decoder.decode(header.substring(7).trim());
        } catch (RuntimeException e) {
            return null;
        }
    }

    private void reject(HttpServletResponse response, int status, String message) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write("{\"error\":\"" + message + "\"}");
    }
}
