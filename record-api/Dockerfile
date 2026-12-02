# 생기부 API 컨테이너 (Cloud Run 배포용). 소스를 Maven으로 빌드한 뒤 실행 이미지에는 jar만 담는다.
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -q -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/record-api-*.jar app.jar
# Cloud Run은 8080 포트로 요청을 보낸다(application.yml 의 server.port 와 같다).
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
