-------------------------- MODULE Receipts --------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Mode
VARIABLES committed, receipt, replies
vars == <<committed, receipt, replies>>
Clients == {1,2}

Init == /\ committed = {}
        /\ receipt = 0
        /\ replies = {}

\* Two replicas process the same key. Ignore network responses until a reply
\* arrives. With split commits, a crash can lose the first receipt.
Write(c) == /\ c \notin committed
            /\ receipt = 0
            /\ committed' = committed \cup {c}
            /\ receipt' = IF Mode = "split" THEN 0 ELSE c
            /\ UNCHANGED replies
Remember(c) == /\ Mode = "split"
               /\ c \in committed
               /\ receipt = 0
               /\ receipt' = c
               /\ UNCHANGED <<committed,replies>>
Return == /\ receipt # 0
          /\ replies' = replies \cup {receipt}
          /\ UNCHANGED <<committed, receipt>>
Next == \/ \E c \in Clients : Write(c) \/ Remember(c)
        \/ Return
        \/ UNCHANGED vars

OneEffect == Cardinality(committed) <= 1
Consistent == replies \subseteq committed /\ Cardinality(replies) <= 1
====================================================================
