----------------------------- MODULE Promotion -----------------------------
EXTENDS Naturals
CONSTANT Mode
\* One dependent portal, three builds, one peer merge and one API replacement.
\* Signals can be replayed after restarts. Only Git records a durable effect.
VARIABLES newest, peer, api, ready, ticket, active, stale, repeated, unsafe, drift
vars == <<newest, peer, api, ready, ticket, active, stale, repeated, unsafe, drift>>

Init == /\ newest = 1 /\ peer = 0 /\ api = 1 /\ ready = FALSE
        /\ ticket = [build |-> 0, parent |-> 0, pin |-> 0]
        /\ active = 0 /\ stale = FALSE /\ repeated = FALSE
        /\ unsafe = FALSE /\ drift = FALSE

NewBuild == /\ newest < 3 /\ newest' = newest + 1
            /\ UNCHANGED <<peer, api, ready, ticket, active, stale, repeated, unsafe, drift>>
PeerMerge == /\ peer = 0 /\ peer' = 1
             /\ UNCHANGED <<newest, api, ready, ticket, active, stale, repeated, unsafe, drift>>
ReplaceAPI == /\ api = 1 /\ api' = 2 /\ ready' = FALSE
              /\ UNCHANGED <<newest, peer, ticket, active, stale, repeated, unsafe, drift>>
Observe == /\ ready' = ~ready
           /\ UNCHANGED <<newest, peer, api, ticket, active, stale, repeated, unsafe, drift>>
Check == /\ ready /\ newest > active
         /\ ticket' = [build |-> newest, parent |-> peer, pin |-> api]
         /\ UNCHANGED <<newest, peer, api, ready, active, stale, repeated, unsafe, drift>>

\* A lost response leaves the ticket available. The next attempt reads Git.
Commit == /\ ticket.build > 0
          /\ (Mode = "oldBuild" \/ ticket.build = newest)
          /\ (Mode = "oldParent" \/ ticket.parent = peer)
          /\ (Mode = "oldEvidence" \/ (ready /\ ticket.pin = api))
          /\ (Mode = "replay" \/ ticket.build > active)
          /\ stale' = (ticket.build # newest)
          /\ drift' = (ticket.parent # peer)
          /\ repeated' = (ticket.build <= active)
          /\ unsafe' = (~ready \/ ticket.pin # api)
          /\ active' = ticket.build
          /\ UNCHANGED <<newest, peer, api, ready, ticket>>

Next == NewBuild \/ PeerMerge \/ ReplaceAPI \/ Observe \/ Check \/ Commit
CurrentBuild == ~stale
CurrentParent == ~drift
FreshEvidence == ~unsafe
SingleEffect == ~repeated
=============================================================================
