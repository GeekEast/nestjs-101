---------------------------- MODULE Breaker ----------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Mode
Callers == {"a", "b"}
Threshold == 3
VARIABLES failures, cooling, active, probes, admittedWhileCooling
vars == <<failures, cooling, active, probes, admittedWhileCooling>>
Init ==
    /\ failures = 0 /\ cooling = FALSE /\ active = {} /\ probes = {}
    /\ admittedWhileCooling = FALSE

Start(c) ==
    /\ c \notin active
    /\ (~cooling \/ Mode = "noCooldown")
    /\ (probes = {} \/ Mode = "noProbeLock")
    /\ active' = active \cup {c}
    /\ probes' = IF failures >= Threshold THEN probes \cup {c} ELSE probes
    /\ admittedWhileCooling' = cooling
    /\ UNCHANGED <<failures, cooling>>

\* Saturate at the threshold. A late success from a normal call cannot
\* close an already open breaker.
Finish(c, ok) ==
    /\ c \in active
    /\ active' = active \ {c}
    /\ probes' = probes \ {c}
    /\ LET probe == c \in probes
           reset == ok /\ (probe \/ failures < Threshold)
           trip == ~ok /\ (probe \/ failures = Threshold - 1)
       IN /\ failures' = IF reset THEN 0 ELSE
                IF ~ok /\ failures < Threshold THEN failures + 1 ELSE failures
          /\ cooling' = IF reset THEN FALSE ELSE cooling \/ trip
    /\ UNCHANGED admittedWhileCooling

Expire ==
    /\ cooling /\ cooling' = FALSE
    /\ UNCHANGED <<failures, active, probes, admittedWhileCooling>>
Next == \/ Expire
        \/ \E c \in Callers : Start(c) \/ Finish(c, TRUE) \/ Finish(c, FALSE)
SingleProbe == Cardinality(probes) <= 1
RespectCooldown == ~admittedWhileCooling
========================================================================
