#!/usr/bin/env bash
# WSL / Linux 本地联调，使用同一工作树的两个锁文件和 SQLite。
set -eo pipefail
cd "$(dirname "$0")/.."
root=$PWD
api_port=${VITE_API_PORT:-18380}
web_port=${WEB_PORT:-18373}
if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
  source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use
  nvm use "$(cat web/.nvmrc)"
fi
node -e "if (+process.versions.node.split('.')[0]<22) throw Error('请先安装 Node 22.21.1')"
if [[ "$1" == "--merchant" ]]; then
  read -r -p '本次商家账号（英文或数字） ' MERCHANT_DEMO_ACCOUNT
  read -r -s -p '本次商家密码（英文或数字） ' MERCHANT_DEMO_PASSWORD
  echo
  [[ "$MERCHANT_DEMO_ACCOUNT" =~ ^[a-zA-Z0-9]+$ && "$MERCHANT_DEMO_PASSWORD" =~ ^[a-zA-Z0-9]+$ ]] || exit 1
fi
(cd web && pnpm install --frozen-lockfile)
cd api
uv sync --locked
.venv/bin/python - "$api_port" "$web_port" <<'PY'
import socket, sys
sockets = []
for port in sys.argv[1:]:
    sock = socket.socket()
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", int(port)))
    sockets.append(sock)
PY
.venv/bin/alembic upgrade head
(
  if [[ "$1" == "--merchant" ]]; then
    export MERCHANT_DEMO_ACCOUNT MERCHANT_DEMO_PASSWORD
  fi
  exec .venv/bin/uvicorn main:app --host 127.0.0.1 --port "$api_port" --no-access-log
) &
api_pid=$!
unset MERCHANT_DEMO_ACCOUNT MERCHANT_DEMO_PASSWORD
cleanup() {
  kill "$api_pid" ${web_pid:+"$web_pid"} 2>/dev/null || true
  wait || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for attempt in {1..60}; do
  kill -0 "$api_pid"
  if curl -fsS "http://127.0.0.1:$api_port/health" >/dev/null 2>&1; then break; fi
  sleep .25
done
curl -fsS "http://127.0.0.1:$api_port/health" >/dev/null
cd "$root/web"
VITE_USE_MOCK=false VITE_API_PORT="$api_port" node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$web_port" --strictPort &
web_pid=$!
wait -n "$api_pid" "$web_pid"
