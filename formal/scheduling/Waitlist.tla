----------------------------- MODULE Waitlist -----------------------------
EXTENDS Naturals, FiniteSets

\* One cancelled appointment. A delayed browser holds an old invitation.
CONSTANT Mode
People == {"first","next","public"}
VARIABLES owner, invited, booked, invalid
vars == <<owner, invited, booked, invalid>>
Init == /\ owner = "first" /\ invited = {"first"} /\ booked = {} /\ invalid = FALSE

Expire == /\ booked = {} /\ owner # "public"
          /\ owner' = IF owner = "first" THEN "next" ELSE "public"
          /\ invited' = invited \cup {owner'}
          /\ UNCHANGED <<booked,invalid>>

Confirm(p) == /\ p \in invited /\ p \notin booked
              /\ (p = owner \/ Mode = "stale" \/ Mode = "race")
              /\ (booked = {} \/ Mode = "race")
              /\ booked' = booked \cup {p}
              /\ invalid' = (invalid \/ p # owner)
              /\ UNCHANGED <<owner,invited>>

Next == Expire \/ (\E p \in People : Confirm(p)) \/ UNCHANGED vars
OnlyCurrent == ~invalid
OneWinner == Cardinality(booked) <= 1
=============================================================================
