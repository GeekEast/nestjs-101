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
  echo "Scheduling SlotIndex=$1 PatientIndex=$2"
  check Scheduling "$3" <<EOF
INIT Init
NEXT Next
CONSTANTS SlotIndex = $1
          PatientIndex = $2
INVARIANTS UniqueSlot UniquePatient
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

case "${1:-all}" in
  scheduling|delivery|all) ;;
  *) echo "Expected scheduling, delivery or all" >&2; exit 2 ;;
esac
if [ "${1:-all}" != delivery ]; then
  scheduling TRUE TRUE safe
  scheduling FALSE TRUE UniqueSlot
  scheduling TRUE FALSE UniquePatient
fi
if [ "${1:-all}" != scheduling ]; then
  delivery normal safe 'PROPERTY Recovery'
  delivery earlySent NoLostEvent ''
  delivery earlyAck NoLostEvent ''
  delivery noInbox AtMostOneEffect ''
  delivery normal EventuallyDrained 'PROPERTY EventuallyDrained'
fi
