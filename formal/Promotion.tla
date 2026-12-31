----------------------------- MODULE Promotion -----------------------------
EXTENDS Naturals
CONSTANT Mode
\* One dependent portal, three builds, one peer merge and one API replacement.
\* Signals can be replayed after restarts. Only Git records a durable effect.
\* Model a bounded SSM slot separately from actual cluster health. An observer
\* can replace it, including ready-to-ready. Expiry needs no observer.
VARIABLES version, expired, changed, timedOut
evidence == <<version, expired, changed, timedOut>>
VARIABLES newest, peer, api, ready, ticket, active, stale, repeated, unsafe, drift
vars == <<newest, peer, api, ready, ticket, active, stale, repeated, unsafe, drift, evidence>>

Init == /\ version = 0 /\ expired = FALSE /\ changed = FALSE /\ timedOut = FALSE
        /\ newest = 1 /\ peer = 0 /\ api = 1 /\ ready = FALSE
        /\ ticket = [build |-> 0, parent |-> 0, pin |-> 0, slot |-> 0]
        /\ active = 0 /\ stale = FALSE /\ repeated = FALSE
        /\ unsafe = FALSE /\ drift = FALSE

NewBuild == /\ newest < 3 /\ newest' = newest + 1
            /\ UNCHANGED <<peer, api, ready, ticket, active, stale, repeated, unsafe, drift, evidence>>
PeerMerge == /\ peer = 0 /\ peer' = 1
             /\ UNCHANGED <<newest, api, ready, ticket, active, stale, repeated, unsafe, drift, evidence>>
ReplaceAPI == /\ api = 1 /\ api' = 2 /\ ready' = FALSE
              /\ UNCHANGED <<newest, peer, ticket, active, stale, repeated, unsafe, drift, evidence>>
Observe == /\ version < 3 /\ version' = version + 1 /\ expired' = FALSE
           /\ ready' \in BOOLEAN
           /\ UNCHANGED <<newest, peer, api, ticket, active, stale, repeated, unsafe, drift, changed, timedOut>>
Expire == /\ ready /\ ~expired /\ expired' = TRUE
          /\ UNCHANGED <<newest, peer, api, ready, ticket, active, stale, repeated, unsafe, drift, version, changed, timedOut>>
Check == /\ ready /\ ~expired /\ newest > active
         /\ ticket' = [build |-> newest, parent |-> peer, pin |-> api, slot |-> version]
         /\ UNCHANGED <<newest, peer, api, ready, active, stale, repeated, unsafe, drift, evidence>>

\* A lost response leaves the ticket available. The next attempt reads Git.
Commit == /\ ticket.build > 0
          /\ (Mode = "oldBuild" \/ ticket.build = newest)
          /\ (Mode = "oldParent" \/ ticket.parent = peer)
          /\ (Mode = "oldEvidence" \/ (ready /\ ticket.pin = api))
          /\ (Mode = "replay" \/ ticket.build > active)
          /\ (Mode = "oldSlot" \/ ticket.slot = version)
          /\ (Mode = "expired" \/ ~expired)
          /\ changed' = (ticket.slot # version)
          /\ timedOut' = expired
          /\ stale' = (ticket.build # newest)
          /\ drift' = (ticket.parent # peer)
          /\ repeated' = (ticket.build <= active)
          /\ unsafe' = (~ready \/ ticket.pin # api)
          /\ active' = ticket.build
          /\ UNCHANGED <<newest, peer, api, ready, ticket, version, expired>>

\* The publisher can keep polling after the last bounded observation.
Poll == /\ version = 3 /\ UNCHANGED vars
Next == NewBuild \/ PeerMerge \/ ReplaceAPI \/ Observe \/ Expire \/ Check \/ Commit \/ Poll
CurrentBuild == ~stale
CurrentParent == ~drift
FreshEvidence == ~unsafe
SingleEffect == ~repeated
SameObservation == ~changed
WithinLifetime == ~timedOut
=============================================================================
