FROM eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70
WORKDIR /model
ADD --checksum=sha256:9b36e67cd0e1200c7c9cb7cb33ee3b23ace9df55d15e90a9a939f04a5a771ea1 https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar /model/tla2tools.jar
COPY billing/Checkout.tla scheduling/Scheduling.tla scheduling/Reschedule.tla delivery/Delivery.tla delivery/Lease.tla waiting/Waiting.tla breaker/Breaker.tla preview/Release.tla check.sh ./
ENTRYPOINT ["sh", "check.sh"]
