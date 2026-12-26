---------------------------- MODULE Checkout ----------------------------
EXTENDS Naturals
CONSTANT Mode
\* One invoice. Checkout retries reuse its reservation. Stripe either pays
\* or expires an open session. A browser return alone supplies no evidence.
VARIABLES phase, audits, simulated
vars == <<phase, audits, simulated>>
Init == /\ phase = "due" /\ audits = 0 /\ simulated = FALSE
Advance(from, to) ==
    /\ phase = from /\ phase' = to /\ ~simulated
    /\ UNCHANGED <<audits, simulated>>
Simulate ==
    /\ ~simulated /\ (phase = "due" \/ Mode = "noFence")
    /\ simulated' = TRUE /\ audits' = audits + 1 /\ UNCHANGED phase
\* A signed completion and an authenticated provider read may race or repeat.
Confirm ==
    /\ phase = "paidAtStripe" \/ (Mode = "trustReturn" /\ phase = "open")
       \/ (Mode = "noReplayGuard" /\ phase = "settled")
    /\ phase' = IF phase = "open" THEN "falseReceipt" ELSE "settled"
    /\ audits' = audits + 1 /\ UNCHANGED simulated
Next == Advance("due","reserved") \/ Advance("reserved","open")
        \/ Advance("open","paidAtStripe") \/ Advance("open","due")
        \/ Simulate \/ Confirm \/ UNCHANGED vars

OneReceipt == audits <= 1
Exclusive == simulated => phase = "due"
Verified == phase # "falseReceipt"
=============================================================================
