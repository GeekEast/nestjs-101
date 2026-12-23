------------------------- MODULE Reschedule -------------------------
EXTENDS Naturals, FiniteSets

\* Two tabs each select a different free slot for the same visit.
\* Each tab reads once and may submit once. The lock serializes Commit.
CONSTANT Mode
Tabs == {"A", "B"}
VARIABLES version, reviewed, finished, accepted

Init == /\ version = 1
        /\ reviewed = [t \in Tabs |-> 0]
        /\ finished = {}
        /\ accepted = {}

Review(t) ==
    /\ reviewed[t] = 0
    /\ reviewed' = [reviewed EXCEPT ![t] = version]
    /\ UNCHANGED <<version, finished, accepted>>

Commit(t) ==
    /\ reviewed[t] # 0
    /\ t \notin finished
    /\ finished' = finished \cup {t}
    /\ UNCHANGED reviewed
    /\ IF Mode = "unchecked" \/ reviewed[t] = version
       THEN /\ version' = version + 1
            /\ accepted' = accepted \cup {t}
       ELSE UNCHANGED <<version, accepted>>

Next == \/ \E t \in Tabs : Review(t) \/ Commit(t)
        \/ UNCHANGED <<version, reviewed, finished, accepted>>

\* SCH-006. A fresh review after the first commit may still succeed.
OneMovePerReview == Cardinality(accepted) = Cardinality({reviewed[t] : t \in accepted})
=====================================================================
