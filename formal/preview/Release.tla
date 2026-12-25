---------------------------- MODULE Release ----------------------------
EXTENDS Naturals
CONSTANT Mode
Runs == {"a", "b"}
Last == 2
None == [head |-> 0, print |-> 0, built |-> 0]

\* `inputs[h]` names the image inputs at head h. A push keeps or changes them.
\* A record holds its head, the fingerprint it claims and, for the check only,
\* the inputs its image was really built from.
VARIABLES head, open, inputs, record, others, made, highest, rolled, due,
          pc, at, base, image, fresh, seen, cleaner, cleanerFresh
vars == <<head, open, inputs, record, others, made, highest, rolled, due,
          pc, at, base, image, fresh, seen, cleaner, cleanerFresh>>
pr == <<head, open, inputs>>
branch == <<record, others, highest, rolled>>
run == <<pc, at, base, image, fresh, seen>>

Init ==
    /\ head = 1 /\ open = TRUE /\ inputs = [h \in 1..Last |-> 1]
    /\ record = None /\ others = 0 /\ made = 0 /\ highest = 0
    /\ rolled = FALSE /\ due = FALSE
    /\ pc = [r \in Runs |-> "idle"] /\ at = [r \in Runs |-> 0]
    /\ base = [r \in Runs |-> None] /\ image = [r \in Runs |-> 0]
    /\ fresh = [r \in Runs |-> FALSE] /\ seen = [r \in Runs |-> 0]
    /\ cleaner = "idle" /\ cleanerFresh = FALSE

Eligible(r) == open /\ head = at[r]
\* Any push to the branch ends every earlier read of its tip.
Moved == /\ fresh' = [r \in Runs |-> FALSE] /\ cleanerFresh' = FALSE

Advance ==
    /\ head < Last /\ head' = head + 1
    /\ \E same \in BOOLEAN :
          inputs' = [inputs EXCEPT ![head + 1] =
                        IF same THEN inputs[head] ELSE head + 1]
    /\ UNCHANGED <<open, branch, made, due, run, cleaner, cleanerFresh>>
Close ==
    /\ open /\ open' = FALSE /\ due' = TRUE
    /\ UNCHANGED <<head, inputs, branch, made, run, cleaner, cleanerFresh>>
Reopen ==
    /\ ~open /\ open' = TRUE
    /\ UNCHANGED <<head, inputs, branch, made, due, run, cleaner, cleanerFresh>>
\* Another pull request writes its own record to the same branch.
Other ==
    /\ made = 0 /\ made' = 1 /\ others' = others + 1 /\ Moved
    /\ UNCHANGED <<pr, record, highest, rolled, due, pc, at, base, image,
                   seen, cleaner>>

\* A publication starts for the head of that moment and reads the record.
Start(r) ==
    /\ pc[r] = "idle" /\ open
    /\ pc' = [pc EXCEPT ![r] = "started"]
    /\ at' = [at EXCEPT ![r] = head] /\ base' = [base EXCEPT ![r] = record]
    /\ UNCHANGED <<pr, branch, made, due, image, fresh, seen,
                   cleaner, cleanerFresh>>
\* Reuse the recorded image only for an equal fingerprint. Otherwise build.
Build(r) ==
    /\ pc[r] = "started"
    /\ LET reuse == /\ base[r] # None
                    /\ (Mode = "reuseAny" \/ base[r].print = inputs[at[r]])
       IN image' = [image EXCEPT ![r] =
                       IF reuse THEN base[r].built ELSE inputs[at[r]]]
    /\ pc' = [pc EXCEPT ![r] = "built"]
    /\ UNCHANGED <<pr, branch, made, due, at, base, fresh, seen,
                   cleaner, cleanerFresh>>
\* A failed publication writes nothing.
Fail(r) ==
    /\ pc[r] \in {"started", "built", "read", "checked", "ready"}
    /\ pc' = [pc EXCEPT ![r] = "idle"]
    /\ UNCHANGED <<pr, branch, made, due, at, base, image, fresh,
                   seen, cleaner, cleanerFresh>>
\* The tip is read before the pull request is checked. `checkFirst` swaps them.
Read(r) ==
    /\ pc[r] = IF Mode = "checkFirst" THEN "checked" ELSE "built"
    /\ pc' = [pc EXCEPT ![r] = IF Mode = "checkFirst" THEN "ready" ELSE "read"]
    /\ fresh' = [fresh EXCEPT ![r] = TRUE] /\ seen' = [seen EXCEPT ![r] = others]
    /\ UNCHANGED <<pr, branch, made, due, at, base, image,
                   cleaner, cleanerFresh>>
Check(r) ==
    /\ pc[r] = IF Mode = "checkFirst" THEN "built" ELSE "read"
    /\ pc' = [pc EXCEPT ![r] =
                 IF Eligible(r) \/ Mode = "noHeadCheck"
                 THEN IF Mode = "checkFirst" THEN "checked" ELSE "ready"
                 ELSE "idle"]
    /\ UNCHANGED <<pr, branch, made, due, at, base, image, fresh,
                   seen, cleaner, cleanerFresh>>
\* The branch accepts a commit only on the tip that was read. A rejected
\* publication reads and checks again.
Push(r) ==
    /\ pc[r] = "ready"
    /\ IF fresh[r] \/ Mode = "noCompareAndSwap"
       THEN /\ record' = [head |-> at[r], print |-> inputs[at[r]],
                          built |-> image[r]]
            /\ others' = IF fresh[r] THEN others ELSE seen[r]
            /\ rolled' = (rolled \/ at[r] < highest)
            /\ highest' = IF at[r] > highest THEN at[r] ELSE highest
            /\ pc' = [pc EXCEPT ![r] = "pushed"] /\ Moved
       ELSE /\ pc' = [pc EXCEPT ![r] = "built"]
            /\ UNCHANGED <<branch, fresh, cleanerFresh>>
    /\ UNCHANGED <<pr, made, due, at, base, image, seen, cleaner>>
\* After its push a publication looks again and asks for a cleanup if the
\* pull request closed meanwhile.
Verify(r) ==
    /\ pc[r] = "pushed" /\ pc' = [pc EXCEPT ![r] = "idle"]
    /\ due' = (due \/ (~open /\ Mode # "noVerify"))
    /\ UNCHANGED <<pr, branch, made, at, base, image, fresh, seen,
                   cleaner, cleanerFresh>>

\* A cleanup follows the same order: read the tip, check, then push.
CleanRead ==
    /\ due /\ cleaner = "idle" /\ due' = FALSE
    /\ cleaner' = "read" /\ cleanerFresh' = TRUE
    /\ UNCHANGED <<pr, branch, made, run>>
CleanCheck ==
    /\ cleaner = "read"
    /\ cleaner' = IF open \/ record = None THEN "idle" ELSE "ready"
    /\ UNCHANGED <<pr, branch, made, due, run, cleanerFresh>>
CleanPush ==
    /\ cleaner = "ready"
    /\ IF cleanerFresh
       THEN /\ record' = None /\ cleaner' = "idle" /\ Moved
            /\ UNCHANGED <<others, highest, rolled, due>>
       ELSE /\ cleaner' = "idle" /\ due' = TRUE
            /\ UNCHANGED <<branch, fresh, cleanerFresh>>
    /\ UNCHANGED <<pr, made, pc, at, base, image, seen>>

Next == \/ Advance \/ Close \/ Reopen \/ Other
        \/ CleanRead \/ CleanCheck \/ CleanPush
        \/ \E r \in Runs : \/ Start(r) \/ Build(r) \/ Fail(r) \/ Read(r)
                           \/ Check(r) \/ Push(r) \/ Verify(r)

\* A record never returns to an older head.
NoRollback == ~rolled
\* The recorded image was built from the inputs of the recorded head.
Truthful == record = None \/ record.built = inputs[record.head]
\* A write never removes the record of another pull request.
OthersKept == others = made
\* Once every publication and cleanup has finished, a closed pull request
\* has no record.
Settled == /\ ~due /\ cleaner = "idle"
           /\ \A r \in Runs : pc[r] \notin {"ready", "pushed"}
Clean == (~open /\ Settled) => record = None
========================================================================
