#!/usr/bin/env bash
# Keeps exactly one keeper running on this machine, through restarts and reboots. Cron
# calls it every few minutes, for example:
#
#   */5 * * * * /path/to/airbag/keeper/scripts/supervise.sh
#
# While a keeper holds the lock, every call returns at once. When the keeper exits, the
# lock is released and the next call starts a new one, which resumes from the volatility
# estimate it saved. The lock is inherited by the keeper itself, so stopping this script
# alone never lets a second copy start.

set -u
cd "$(dirname "$0")/.." || exit 1
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

log="${KEEPER_LOG:-$HOME/.cache/airbag-keeper.log}"
mkdir -p "$(dirname "$log")"
exec 9>"${KEEPER_LOCK:-$HOME/.cache/airbag-keeper.lock}"
flock -n 9 || exit 0

echo "$(date -u +%FT%TZ) supervise starting the keeper" >> "$log"
npm start >> "$log" 2>&1
echo "$(date -u +%FT%TZ) supervise: the keeper exited with status $?" >> "$log"
