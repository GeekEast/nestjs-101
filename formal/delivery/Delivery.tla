----------------------------- MODULE Delivery -----------------------------
EXTENDS Naturals

\* Two valid, committed facts. Their SQL outbox rows are initially pending.
\* One relay, one durable queue and one prefetch-1 consumer. The three
\* non-normal modes deliberately break one production guarantee at a time.
CONSTANT Mode
Events == {"A", "B"}
Idle == [id |-> "-", stage |-> "idle"]
Offline == [id |-> "-", stage |-> "offline"]

VARIABLES sent, relay, retries, ready, worker, writes
vars == <<sent, relay, retries, ready, worker, writes>>
Init ==
    /\ sent = {}
    /\ relay = Idle
    /\ retries = 1
    /\ ready = [e \in Events |-> 0]
    /\ worker = Idle
    /\ writes = [e \in Events |-> 0]

SelectRow(e) ==
    /\ relay = Idle /\ e \notin sent
    /\ relay' = [id |-> e, stage |-> "sending"]
    /\ sent' = IF Mode = "earlySent" THEN sent \cup {e} ELSE sent
    /\ UNCHANGED <<retries, ready, worker, writes>>

\* A routed publication may be delivered before the publisher gets a confirm.
Accept ==
    /\ relay.stage = "sending"
    /\ ready' = [ready EXCEPT ![relay.id] = @ + 1]
    /\ relay' = [relay EXCEPT !.stage = "accepted"]
    /\ UNCHANGED <<sent, retries, worker, writes>>

Confirm ==
    /\ relay.stage = "accepted"
    /\ relay' = [relay EXCEPT !.stage = "confirmed"]
    /\ UNCHANGED <<sent, retries, ready, worker, writes>>

MarkSent ==
    /\ relay.stage = "confirmed"
    /\ sent' = sent \cup {relay.id}
    /\ relay' = Idle
    /\ UNCHANGED <<retries, ready, worker, writes>>

\* Before acceptance this also models a failed/unroutable publish. After
\* acceptance the broker retains its copy and a retry can publish another.
RelayCrash ==
    /\ relay # Idle /\ retries > 0
    /\ retries' = retries - 1
    /\ relay' = Idle
    /\ UNCHANGED <<sent, ready, worker, writes>>

Receive(e) ==
    /\ worker = Idle /\ ready[e] > 0
    /\ ready' = [ready EXCEPT ![e] = @ - 1]
    /\ worker' = [id |-> e, stage |-> "received"]
    /\ UNCHANGED <<sent, relay, retries, writes>>

EarlyAck ==
    /\ Mode = "earlyAck" /\ worker.stage = "received"
    /\ worker' = [worker EXCEPT !.stage = "acked"]
    /\ UNCHANGED <<sent, relay, retries, ready, writes>>

\* Mongo _id = eventId. One atomic document contains the inbox receipt,
\* activity and simulated notification. Count effects, not handler calls.
Project ==
    /\ worker.stage = IF Mode = "earlyAck" THEN "acked" ELSE "received"
    /\ writes' = [writes EXCEPT ![worker.id] = IF Mode = "noInbox" THEN @ + 1 ELSE 1]
    /\ worker' = IF Mode = "earlyAck" THEN Idle ELSE [worker EXCEPT !.stage = "stored"]
    /\ UNCHANGED <<sent, relay, retries, ready>>

Ack ==
    /\ worker.stage = "stored"
    /\ worker' = Idle
    /\ UNCHANGED <<sent, relay, retries, ready, writes>>

\* A lost ACK has the same effect as a crash in "stored". Unacknowledged
\* deliveries return to the queue. The Mongo document survives either way.
WorkerCrash ==
    /\ worker.stage \in {"received", "stored", "acked"}
    /\ ready' = IF worker.stage = "acked" THEN ready
                ELSE [ready EXCEPT ![worker.id] = @ + 1]
    /\ worker' = Offline
    /\ UNCHANGED <<sent, relay, retries, writes>>

Restart ==
    /\ worker = Offline
    /\ worker' = Idle
    /\ UNCHANGED <<sent, relay, retries, ready, writes>>

Drained ==
    /\ sent = Events /\ relay = Idle /\ worker = Idle
    /\ \A e \in Events : ready[e] = 0

Advance == \/ \E e \in Events : SelectRow(e) \/ Receive(e)
           \/ Accept \/ Confirm \/ MarkSent \/ EarlyAck \/ Project \/ Ack \/ Restart
Next == Advance \/ RelayCrash \/ WorkerCrash \/ (Drained /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Advance)

\* An unfinished event must still have a path to processing. A premature
\* ACK or sent marker loses that path if the volatile owner crashes.
NoLostEvent ==
    \A e \in Events :
        e \notin sent \/ relay.id = e \/ ready[e] > 0 \/ worker.id = e \/ writes[e] > 0
AtMostOneEffect == \A e \in Events : writes[e] <= 1
Complete == Drained /\ (\A e \in Events : writes[e] = 1)

\* Safety holds across unlimited worker failures. Progress additionally
\* assumes eventual recovery and fair execution of enabled work.
EventuallyDrained == <>[]Complete
Recovery == (<>[](worker # Offline)) => EventuallyDrained
=============================================================================
