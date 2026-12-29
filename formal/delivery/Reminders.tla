----------------------- MODULE Reminders -----------------------
EXTENDS Naturals
CONSTANT Mode
VARIABLES version, cancelled, pending, effects, stale
vars == <<version, cancelled, pending, effects, stale>>

Init == /\ version = 1 /\ cancelled = FALSE /\ pending = 0
        /\ effects = [v \in 1..2 |-> 0] /\ stale = FALSE

\* A new fact may commit between reading a timer and claiming the effect.
Move == /\ version = 1 /\ ~cancelled /\ version' = 2
        /\ UNCHANGED <<cancelled, pending, effects, stale>>
Cancel == /\ ~cancelled /\ cancelled' = TRUE
          /\ UNCHANGED <<version, pending, effects, stale>>
\* Retries and replay can select an old version more than once.
Wake(v) == /\ pending = 0 /\ v <= version /\ pending' = v
           /\ UNCHANGED <<version, cancelled, effects, stale>>
Crash == /\ pending # 0 /\ pending' = 0
         /\ UNCHANGED <<version, cancelled, effects, stale>>
Eligible == pending = version /\ ~cancelled
Claim == /\ pending # 0
         /\ (Eligible \/ Mode = "stale")
         /\ (effects[pending] = 0 \/ Mode = "duplicate")
         /\ effects' = [effects EXCEPT ![pending] = @ + 1]
         /\ stale' = (stale \/ ~Eligible)
         /\ pending' = 0
         /\ UNCHANGED <<version, cancelled>>
Next == Move \/ Cancel \/ Crash \/ Claim \/ (\E v \in 1..2 : Wake(v))
Current == ~stale
Once == \A v \in 1..2 : effects[v] <= 1
=================================================================
