FROM eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70
WORKDIR /model
ADD --checksum=sha256:649f217632db06cd5ae2f6e4fc82a0ea0872e6471f7b6b59fe19a3e02db5abdf https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar /model/tla2tools.jar
COPY billing/Checkout.tla scheduling/Scheduling.tla scheduling/Reschedule.tla scheduling/Receipts.tla delivery/Delivery.tla delivery/Authorization.tla delivery/Lease.tla delivery/Handover.tla delivery/Reminders.tla waiting/Waiting.tla breaker/Breaker.tla preview/Release.tla check.sh ./
ENTRYPOINT ["sh", "check.sh"]
