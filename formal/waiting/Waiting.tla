---------------------------- MODULE Waiting ----------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Mode
Agents == {"doctor1", "doctor2"}
Tickets == {"first", "second"}
Idle == [ticket |-> "-", phase |-> "idle"]
VARIABLES pending, visits, agents
vars == <<pending, visits, agents>>
Head == IF "first" \in pending THEN "first" ELSE "second"
Owners(t) == {a \in Agents : <<t,a>> \in visits}

Init ==
    /\ pending = Tickets /\ visits = {}
    /\ agents = [a \in Agents |-> Idle]

\* Both matchers can observe the same front and an empty SQL lookup.
Lookup(a) ==
    /\ agents[a] = Idle /\ pending # {}
    /\ agents' = [agents EXCEPT ![a] =
         [ticket |-> Head, phase |-> IF Owners(Head) = {} THEN "book" ELSE "ack"]]
    /\ UNCHANGED <<pending, visits>>

Commit(a) ==
    /\ agents[a].phase = "book"
    /\ LET t == agents[a].ticket
           win == Owners(t) = {} \/ Mode = "noTicketKey"
       IN /\ visits' = IF win THEN visits \cup {<<t,a>>} ELSE visits
          /\ agents' = [agents EXCEPT ![a] = IF win THEN [ticket |-> t, phase |-> "ack"] ELSE Idle]
    /\ UNCHANGED pending

\* A lost request leaves the SQL visit in place for a later lookup.
Finish(a) ==
    /\ agents[a].phase = "ack"
    /\ agents' = [agents EXCEPT ![a] = Idle]
    /\ LET target == IF Mode = "popHead" THEN Head ELSE agents[a].ticket
       IN pending' \in {pending, pending \ {target}}
    /\ UNCHANGED visits

Next == \/ \E a \in Agents : Lookup(a) \/ Commit(a) \/ Finish(a)
        \/ (pending = {} /\ UNCHANGED vars)
OneVisitPerTicket == \A t \in Tickets : Cardinality(Owners(t)) <= 1
OnlyAssignedRemoved == \A t \in Tickets \ pending : Owners(t) # {}
========================================================================
