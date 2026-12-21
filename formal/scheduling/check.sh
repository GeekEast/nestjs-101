#!/bin/sh
set -eu

check() {
  echo "SlotIndex=$1 PatientIndex=$2"
  cat > Scheduling.cfg <<EOF
INIT Init
NEXT Next
CONSTANTS SlotIndex = $1
          PatientIndex = $2
INVARIANTS UniqueSlot UniquePatient
EOF
  status=0
  java -Xmx256m -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC \
    -workers 1 -cleanup -config Scheduling.cfg Scheduling.tla > trace.log 2>&1 || status=$?
  if [ "$3" = safe ]; then
    cat trace.log
    test "$status" -eq 0
  else
    # TLC exit 12 means an invariant was violated. A tool error must fail CI.
    if [ "$status" -ne 12 ] || ! grep -Fq "Invariant $3 is violated" trace.log; then
      cat trace.log
      exit 1
    fi
    echo "Expected counterexample found for $3"
    grep -E '^(State |phase = )' trace.log
  fi
}

check TRUE TRUE safe
check FALSE TRUE UniqueSlot
check TRUE FALSE UniquePatient
