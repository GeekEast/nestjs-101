----------------------------- MODULE Lease ------------------------------
EXTENDS Naturals
CONSTANT Mode
VARIABLES token, accepted, marker, effects, deleted
vars == <<token, accepted, marker, effects, deleted>>
Init == /\ token = 1 /\ accepted = {} /\ marker = 0
        /\ effects = 0 /\ deleted = FALSE

\* An expired claim may be replaced even while the first send is in flight.
Reclaim == /\ token = 1 /\ marker = 0 /\ token' = 2
           /\ UNCHANGED <<accepted, marker, effects, deleted>>
Send(t) == /\ t <= token /\ t \notin accepted
           /\ accepted' = accepted \cup {t}
           /\ UNCHANGED <<token, marker, effects, deleted>>
Confirm(t) == /\ t \in accepted /\ marker = 0
              /\ (Mode = "noFence" \/ t = token)
              /\ marker' = t
              /\ UNCHANGED <<token, accepted, effects, deleted>>
\* Duplicate receives before deletion include a crash after SQL commit.
Project == /\ accepted # {} /\ ~deleted /\ effects < 2
           /\ effects' = IF Mode = "noInbox" THEN effects + 1 ELSE 1
           /\ UNCHANGED <<token, accepted, marker, deleted>>
Delete == /\ effects > 0 /\ deleted' = TRUE
          /\ UNCHANGED <<token, accepted, marker, effects>>
Next == \/ Reclaim \/ Project \/ Delete
        \/ \E t \in 1..2 : Send(t) \/ Confirm(t)
        \/ UNCHANGED vars
Fenced == marker = 0 \/ (marker = token /\ marker \in accepted)
OneEffect == effects <= 1
========================================================================
