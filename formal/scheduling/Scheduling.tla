-------------------------- MODULE Scheduling --------------------------
EXTENDS FiniteSets

\* Three independent requests in one clinic at one UTC instant.
\* A and B compete for a slot. A and C are for the same patient.
CONSTANTS SlotIndex, PatientIndex
Requests == {"A", "B", "C"}
Slot(r) == IF r = "C" THEN "s2" ELSE "s1"
Patient(r) == IF r = "B" THEN "p2" ELSE "p1"

VARIABLE phase
Init == phase = [r \in Requests |-> "new"]
Active == {r \in Requests : phase[r] = "booked"}
SlotFree(r) == \A a \in Active : Slot(a) # Slot(r)
PatientFree(r) == \A a \in Active : Patient(a) # Patient(r)

\* An optimistic read is a hint. Another replica may commit before us.
Check(r) ==
    /\ phase[r] = "new"
    /\ SlotFree(r) /\ PatientFree(r)
    /\ phase' = [phase EXCEPT ![r] = "ready"]

\* Linearization point of the SQL transaction. The indexes arbitrate
\* against committed rows even when our earlier read was stale.
Commit(r) ==
    /\ phase[r] = "ready"
    /\ LET ok == (~SlotIndex \/ SlotFree(r)) /\ (~PatientIndex \/ PatientFree(r))
       IN phase' = [phase EXCEPT ![r] = IF ok THEN "booked" ELSE "conflict"]

Cancel(r) ==
    /\ phase[r] = "booked"
    /\ phase' = [phase EXCEPT ![r] = "cancelled"]

Next == \/ \E r \in Requests : Check(r) \/ Commit(r) \/ Cancel(r)
        \/ /\ \A r \in Requests : phase[r] \in {"conflict", "cancelled"}
           /\ UNCHANGED phase

\* SCH-001 and SCH-002, specified independently of the admission checks.
UniqueSlot == Cardinality({Slot(r) : r \in Active}) = Cardinality(Active)
UniquePatient == Cardinality({Patient(r) : r \in Active}) = Cardinality(Active)
=======================================================================
