#!/bin/sh
set -eu

check() {
  cat > "$1.cfg"
  status=0
  java -Xmx256m -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC \
    -workers 1 -cleanup -config "$1.cfg" "$1.tla" > trace.log 2>&1 || status=$?
  # Match both the TLC outcome and the property. Never accept a tool error.
  case "$2" in
    safe) cat trace.log; return "$status" ;;
    EventuallyDrained)
      expected=13
      message="Temporal property $2 was violated"
      ;;
    *)
      expected=12
      message="Invariant $2 is violated"
      ;;
  esac
  if [ "$status" -ne "$expected" ] || ! grep -Fq "$message" trace.log; then
    cat trace.log
    exit 1
  fi
  echo "Expected counterexample found for $2"
  sed -n '/^State 1:/,/states generated/p' trace.log
}

scheduling() {
  echo "Scheduling SlotIndex=$1 PatientIndex=$2 PublicationFK=$3"
  check Scheduling "$4" <<EOF
INIT Init
NEXT Next
CONSTANTS SlotIndex = $1
          PatientIndex = $2
          PublicationFK = $3
INVARIANTS UniqueSlot UniquePatient ActivePublished
EOF
}

delivery() {
  echo "Delivery Mode=$1"
  check Delivery "$2" <<EOF
SPECIFICATION Spec
CONSTANT Mode = "$1"
INVARIANTS NoLostEvent AtMostOneEffect
$3
EOF
}

protocol() {
  echo "$1 Mode=$2"
  check "$1" "$4" <<EOF
INIT Init
NEXT Next
CONSTANT Mode = "$2"
INVARIANTS $3
EOF
}

target="${1:-all}"
case "$target" in
  billing|scheduling|delivery|notifications|waiting|breaker|preview|promotion|all) ;;
  *) echo "Expected billing, scheduling, delivery, notifications, waiting, breaker, preview, promotion or all" >&2; exit 2 ;;
esac
if [ "$target" = all ] || [ "$target" = promotion ]; then
  rules='CurrentBuild CurrentParent FreshEvidence SingleEffect SameObservation WithinLifetime'
  protocol Promotion normal "$rules" safe
  protocol Promotion oldBuild "$rules" CurrentBuild
  protocol Promotion oldParent "$rules" CurrentParent
  protocol Promotion oldEvidence "$rules" FreshEvidence
  protocol Promotion replay "$rules" SingleEffect
  protocol Promotion oldSlot "$rules" SameObservation
  protocol Promotion expired "$rules" WithinLifetime
fi
if [ "$target" = all ] || [ "$target" = billing ]; then
  protocol Checkout normal 'OneReceipt Exclusive Verified' safe
  protocol Checkout noFence Exclusive Exclusive
  protocol Checkout trustReturn Verified Verified
  protocol Checkout noReplayGuard OneReceipt OneReceipt
fi
if [ "$target" = all ] || [ "$target" = scheduling ]; then
  protocol Receipts atomic 'OneEffect Consistent' safe
  protocol Receipts split OneEffect OneEffect
  scheduling TRUE TRUE TRUE safe
  protocol Reschedule guarded OneMovePerReview safe
  protocol Waitlist guarded 'OnlyCurrent OneWinner' safe
  protocol Waitlist stale OnlyCurrent OnlyCurrent
  protocol Waitlist race OneWinner OneWinner
  protocol Reschedule unchecked OneMovePerReview OneMovePerReview
  scheduling TRUE TRUE FALSE ActivePublished
  scheduling FALSE TRUE TRUE UniqueSlot
  scheduling TRUE FALSE TRUE UniquePatient
fi
if [ "$target" = all ] || [ "$target" = delivery ]; then
  protocol Authorization normal 'NoResurrection NoSilentLoss' safe
  protocol Authorization noFence NoResurrection NoResurrection
  protocol Authorization clearAll NoSilentLoss NoSilentLoss
  protocol Lease normal 'Fenced OneEffect' safe
  protocol Lease noFence 'Fenced OneEffect' Fenced
  protocol Lease noInbox 'Fenced OneEffect' OneEffect
  delivery normal safe 'PROPERTY Recovery'
  delivery earlySent NoLostEvent ''
  delivery earlyAck NoLostEvent ''
  delivery noInbox AtMostOneEffect ''
  delivery normal EventuallyDrained 'PROPERTY EventuallyDrained'
fi
if [ "$target" = all ] || [ "$target" = waiting ]; then
  rules='OneVisitPerTicket OnlyAssignedRemoved'
  protocol Waiting normal "$rules" safe
  protocol Waiting noTicketKey "$rules" OneVisitPerTicket
  protocol Waiting popHead "$rules" OnlyAssignedRemoved
fi
if [ "$target" = all ] || [ "$target" = breaker ]; then
  rules='SingleProbe RespectCooldown'
  protocol Breaker normal "$rules" safe
  protocol Breaker noProbeLock "$rules" SingleProbe
  protocol Breaker noCooldown "$rules" RespectCooldown
fi
if [ "$target" = all ] || [ "$target" = preview ]; then
  rules='NoRollback Truthful OthersKept Clean Republished'
  protocol Release normal "$rules" safe
  protocol Release noHeadCheck "$rules" NoRollback
  protocol Release checkFirst "$rules" NoRollback
  protocol Release noCompareAndSwap "$rules" OthersKept
  protocol Release reuseAny "$rules" Truthful
  protocol Release noVerify "$rules" Clean
  protocol Release skipSame "$rules" Republished
fi
if [ "$target" = all ] || [ "$target" = notifications ]; then
  protocol Handover normal 'NoResurrection NoReadAsReceipt' safe
  protocol Handover ignoreRevision NoResurrection NoResurrection
  protocol Handover readCloses NoReadAsReceipt NoReadAsReceipt
  protocol Reminders normal 'Current Once' safe
  protocol Reminders stale Current Current
  protocol Reminders duplicate Once Once
fi
