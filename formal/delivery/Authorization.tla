-------------------------- MODULE Authorization --------------------------
EXTENDS Naturals
CONSTANT Mode
VARIABLES source, pending, graph, gen, ack, revoked, jobs
vars == <<source, pending, graph, gen, ack, revoked, jobs>>
Workers == {1, 2}
Idle == [phase |-> "idle", rev |-> 0, base |-> 0, checkpoint |-> 0, token |-> 0]
Init == /\ source = 0 /\ pending = {} /\ graph = 0 /\ gen = 0 /\ ack = 0
        /\ revoked = FALSE /\ jobs = [i \in Workers |-> Idle]

\* Two commits, first granting and then revoking. Numbers identify commits
\* in this model only. The implementation acknowledges an exact set of IDs.
Commit == /\ source < 2
          /\ source' = source + 1
          /\ pending' = pending \cup {source'}
          /\ UNCHANGED <<graph, gen, ack, revoked, jobs>>
Read(i) == /\ jobs[i] = Idle /\ (pending # {} \/ gen # ack)
           /\ jobs' = [jobs EXCEPT ![i] = [phase |-> "read", rev |-> source,
                          base |-> gen, checkpoint |-> ack, token |-> 0]]
           /\ UNCHANGED <<source, pending, graph, gen, ack, revoked>>
Write(i) == /\ jobs[i].phase = "read" /\ gen < 3
            /\ (Mode = "noFence" \/ jobs[i].base = gen)
            /\ graph' = jobs[i].rev /\ gen' = gen + 1
            /\ revoked' = (revoked \/ graph' = 2)
            /\ jobs' = [jobs EXCEPT ![i].phase = "written", ![i].token = gen']
            /\ UNCHANGED <<source, pending, ack>>
Confirm(i) == /\ jobs[i].phase = "written" /\ jobs[i].checkpoint = ack
              /\ ack' = jobs[i].token
              /\ pending' = IF Mode = "clearAll" THEN {}
                            ELSE {v \in pending : v > jobs[i].rev}
              /\ jobs' = [jobs EXCEPT ![i] = Idle]
              /\ UNCHANGED <<source, graph, gen, revoked>>
Crash(i) == /\ jobs[i] # Idle
            /\ jobs' = [jobs EXCEPT ![i] = Idle]
            /\ UNCHANGED <<source, pending, graph, gen, ack, revoked>>
Next == \/ Commit
        \/ \E i \in Workers : Read(i) \/ Write(i) \/ Confirm(i) \/ Crash(i)
        \/ UNCHANGED vars
NoResurrection == revoked => graph = 2
NoSilentLoss == (pending = {} /\ gen = ack) => graph = source
==========================================================================
