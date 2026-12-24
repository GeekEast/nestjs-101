FROM eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70
WORKDIR /model
ADD --checksum=sha256:146093074e502bcb04763af8c32bb70d29f7ce7bc1a0f1107b139725385dcf89 https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar /model/tla2tools.jar
COPY scheduling/Scheduling.tla scheduling/Reschedule.tla delivery/Delivery.tla delivery/Lease.tla waiting/Waiting.tla breaker/Breaker.tla check.sh ./
ENTRYPOINT ["sh", "check.sh"]
