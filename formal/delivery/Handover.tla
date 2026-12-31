----------------------- MODULE Handover -----------------------
EXTENDS Naturals
CONSTANT Mode
VARIABLES phase, valid, active, changed, review, leaked, seen, confirmed
vars == <<phase, valid, active, changed, review, leaked, seen, confirmed>>
Init == /\ phase = "offered" /\ valid = TRUE /\ active = TRUE /\ changed = FALSE
        /\ review = "receipt" /\ leaked = FALSE /\ seen = FALSE /\ confirmed = FALSE

\* One offer, one substitute, one patient request and one review.
Accept == /\ phase = "offered" /\ valid /\ active /\ ~changed
          /\ phase' = "accepted"
          /\ UNCHANGED <<valid,active,changed,review,leaked,seen,confirmed>>
End == /\ valid /\ valid' = FALSE
       /\ UNCHANGED <<phase,active,changed,review,leaked,seen,confirmed>>
Suspend == /\ active /\ active' = FALSE /\ changed' = TRUE
           /\ UNCHANGED <<phase,valid,review,leaked,seen,confirmed>>
Restore == /\ ~active /\ active' = TRUE
           /\ UNCHANGED <<phase,valid,changed,review,leaked,seen,confirmed>>
Allowed == phase = "accepted" /\ valid /\ active /\ ~changed /\ review # "closed"
Access == /\ phase = "accepted" /\ active /\ valid /\ review # "closed"
          /\ (~changed \/ Mode = "ignoreRevision")
          /\ leaked' = (leaked \/ ~Allowed)
          /\ UNCHANGED <<phase,valid,active,changed,review,seen,confirmed>>
Progress == /\ review # "closed"
            /\ review' \in CASE review = "receipt" -> {"discussion","confirmed"}
                              [] review = "discussion" -> {"contacted"}
                              [] OTHER -> {"closed"}
            /\ confirmed' = (confirmed \/ review' \in {"confirmed","contacted"})
            /\ UNCHANGED <<phase,valid,active,changed,leaked,seen>>
Read == /\ review = "receipt" /\ ~seen /\ seen' = TRUE
        /\ review' = IF Mode = "readCloses" THEN "closed" ELSE review
        /\ UNCHANGED <<phase,valid,active,changed,leaked,confirmed>>
Next == Accept \/ End \/ Suspend \/ Restore \/ Access \/ Progress \/ Read
NoResurrection == ~leaked
NoReadAsReceipt == ~(seen /\ review = "closed" /\ ~confirmed)
==================================================================
