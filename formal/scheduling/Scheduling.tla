-------------------------- MODULE Scheduling --------------------------
EXTENDS FiniteSets

\* Three independent requests in one clinic at one UTC instant.
\* A and B compete for a slot. A and C are for the same patient.
CONSTANTS SlotIndex, PatientIndex, PublicationFK
Requests == {"A", "B", "C"}
Slot(r) == IF r = "C" THEN "s2" ELSE "s1"
Patient(r) == IF r = "B" THEN "p2" ELSE "p1"

VARIABLES phase, published
Init == /\ phase = [r \in Requests |-> "new"]
        /\ published = TRUE
Open(r) == Slot(r) # "s1" \/ published
Active == {r \in Requests : phase[r] = "booked"}
SlotFree(r) == \A a \in Active : Slot(a) # Slot(r)
PatientFree(r) == \A a \in Active : Patient(a) # Patient(r)

\* An optimistic read is a hint. Another replica may commit before us.
Check(r) ==
    /\ phase[r] = "new"
    /\ Open(r) /\ SlotFree(r) /\ PatientFree(r)
    /\ UNCHANGED published
    /\ phase' = [phase EXCEPT ![r] = "ready"]

\* Linearization point of the SQL transaction. The indexes arbitrate
\* against committed rows even when our earlier read was stale.
Commit(r) ==
    /\ phase[r] = "ready"
    /\ UNCHANGED published
    /\ LET ok == (~PublicationFK \/ Open(r)) /\ (~SlotIndex \/ SlotFree(r)) /\ (~PatientIndex \/ PatientFree(r))
       IN phase' = [phase EXCEPT ![r] = IF ok THEN "booked" ELSE "conflict"]

Cancel(r) ==
    /\ phase[r] = "booked"
    /\ UNCHANGED published
    /\ phase' = [phase EXCEPT ![r] = "cancelled"]

Withdraw ==
    /\ published
    /\ ~PublicationFK \/ (\A r \in Active : Slot(r) # "s1")
    /\ published' = FALSE
    /\ UNCHANGED phase

Next == \/ \E r \in Requests : Check(r) \/ Commit(r) \/ Cancel(r)
        \/ Withdraw
        \/ UNCHANGED <<phase, published>>

\* SCH-005. A previously read slot cannot be booked after withdrawal.
ActivePublished == \A r \in Active : Open(r)

\* SCH-001 and SCH-002, specified independently of the admission checks.
UniqueSlot == Cardinality({Slot(r) : r \in Active}) = Cardinality(Active)
UniquePatient == Cardinality({Patient(r) : r \in Active}) = Cardinality(Active)
=======================================================================
