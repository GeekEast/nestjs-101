set -eu
cd /tmp
mkdir -p db
if [ ! -f db/main.cvd ] && [ ! -f db/main.cld ]; then
  cp /var/lib/clamav/*.cvd* db/
fi
cat >freshclam.conf <<'CONF'
DatabaseDirectory /tmp/db
DatabaseMirror database.clamav.net
TestDatabases yes
Checks 6
CONF
cat >clamd.conf <<'CONF'
Foreground yes
TCPSocket 13310
TCPAddr 127.0.0.1
DatabaseDirectory /tmp/db
TemporaryDirectory /tmp
MaxThreads 2
MaxQueue 4
StreamMaxLength 1M
MaxScanSize 24M
MaxFileSize 8M
AlertEncrypted yes
AlertExceedsMax yes
AlertBrokenMedia yes
ConcurrentDatabaseReload no
SelfCheck 300
FailIfCvdOlderThan 7
LogTime no
LogClean no
ReadTimeout 10
CommandReadTimeout 5
ScanImage yes
CONF
# Complete the first update before loading definitions. A cached set may still
# be valid during an outage. clamd enforces the age limit on startup.
freshclam --config-file=/tmp/freshclam.conf || true
freshclam --daemon --foreground --pid=/tmp/updater.pid --config-file=/tmp/freshclam.conf &
exec clamd --config-file=/tmp/clamd.conf
