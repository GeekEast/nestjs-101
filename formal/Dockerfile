FROM eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70
WORKDIR /model
ADD --checksum=sha256:b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7 https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar /model/tla2tools.jar
COPY scheduling/Scheduling.tla scheduling/Reschedule.tla delivery/Delivery.tla delivery/Lease.tla waiting/Waiting.tla breaker/Breaker.tla check.sh ./
ENTRYPOINT ["sh", "check.sh"]
