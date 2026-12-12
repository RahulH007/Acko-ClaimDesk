#!/usr/bin/env bash
# Start the ClaimDesk backend, customer app and ops app together on macOS/Linux.
# Usage: ./start.sh
set -e
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python_bin="$root/backend/venv/bin/python"
if [ ! -x "$python_bin" ]; then
  python_bin="python3"
fi

(cd "$root/backend" && "$python_bin" -m uvicorn main:app --port 8000 --reload) &
(cd "$root/customer" && npm run dev) &
(cd "$root/ops" && npm run dev) &

echo "Backend :8000, customer :3000 and ops :3001 are starting."
wait
