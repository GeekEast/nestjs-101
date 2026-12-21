---------------------------- MODULE Waiting ----------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Mode
Agents == {"doctor1", "doctor2"}
Tickets == {"first", "second"}
VARIABLES pending, visits, seen
vars == <<pending, visits, seen>>
Head == IF "first" \in pending THEN "first" ELSE "second"
Owners(t) == {a \in Agents : <<t,a>> \in visits}

Init == /\ pending = Tickets /\ visits = {}
        /\ seen = [a \in Agents |-> "-"]
Lookup(a) == /\ seen[a] = "-" /\ pending # {}
             /\ seen' = [seen EXCEPT ![a] = Head]
             /\ UNCHANGED <<pending, visits>>

\* DELETE RETURNING and visit insertion share a commit. A conflict rolls back.
Commit(a) ==
    /\ seen[a] # "-"
    /\ LET t == seen[a]
           target == IF Mode = "popHead" THEN Head ELSE t
           win == (target \in pending /\ t \in pending) \/ Mode = "noTicketKey"
       IN /\ visits' = IF win THEN visits \cup {<<t,a>>} ELSE visits
          /\ pending' = IF win \/ Mode = "popHead" THEN pending \ {target} ELSE pending
    /\ seen' = [seen EXCEPT ![a] = "-"]

Next == \/ \E a \in Agents : Lookup(a) \/ Commit(a)
        \/ UNCHANGED vars
OneVisitPerTicket == \A t \in Tickets : Cardinality(Owners(t)) <= 1
OnlyAssignedRemoved == \A t \in Tickets \ pending : Owners(t) # {}
========================================================================
