#!/usr/bin/env bash
# 真浏览器验收：起一个临时 dsh web（web profile 里 dsh-cmdk 是指向本仓库的软链），
# 用带 token 的地址跑五条 ui-check 流程（桌面查询、窄屏空态、文件预览桌面/窄屏、使用统计），跑完关掉服务。
#
#   tests/ui/run.sh [输出目录]
#
# 退出码：0 全过；1 有用例失败；2 环境没起来。
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${1:-$ROOT/ui-check-report/$STAMP}"
LOG="$(mktemp "${TMPDIR:-/tmp}/dsh-cmdk-ui.XXXXXX")"
SERVER_PID=""

cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
}
trap cleanup EXIT

# 用 localhost 而不是 127.0.0.1，并且端口固定。dsh web 每次启动都按「主机:端口」发一个
# dsh-auth-* cookie，浏览器 profile 会跨运行保留它们；端口每次都变 → cookie 只增不减，
# 攒够 60 多个之后 Cookie 头越过 Node 的 16 KB 请求头上限，服务端在页面脚本之前直接回
# 431（2026-12-04 就是这么红的，127.0.0.1 下已积 62 个 / 16678 字节）。换一个 cookie 域
# 从干净状态起；端口固定成 CMDK_UI_PORT（默认 39871，被占用才退到随机），同名 cookie
# 每次覆盖，不再累积。
free_port() {
  python3 - "$1" <<'PY'
import socket, sys
want = int(sys.argv[1])
for candidate in (want, 0):
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", candidate))
    except OSError:
        s.close()
        continue
    print(s.getsockname()[1])
    s.close()
    break
PY
}

PORT="$(free_port "${CMDK_UI_PORT:-39871}")"
for _ in $(seq 1 5); do
  dsh --profile web --port "$PORT" --no-open >"$LOG" 2>&1 &
  SERVER_PID=$!
  sleep 6
  grep -q '^dsh web: http://' "$LOG" && break
  kill "$SERVER_PID" 2>/dev/null
  wait "$SERVER_PID" 2>/dev/null
  PORT="$(free_port 0)"
done

URL=""
for _ in $(seq 1 60); do
  URL="$(grep -oE '^dsh web: http://[^ ]+' "$LOG" | head -1 | sed 's/^dsh web: //')"
  [ -n "$URL" ] && break
  sleep 0.5
done
URL="${URL/\/\/127.0.0.1:/\/\/localhost:}"
if [ -z "$URL" ]; then
  echo "ui: dsh web 没有起来，日志：" >&2
  sed -n '1,20p' "$LOG" >&2
  exit 2
fi

mkdir -p "$OUT"
render() {
  CMDK_REPO="$ROOT" python3 - "$1" "$2" "$URL" <<'PY'
import json, secrets, sys
template, target, url = sys.argv[1:4]
from urllib.parse import urlparse
origin = "{0.scheme}://{0.netloc}".format(urlparse(url))
# 空态用例的查询词必须每次都不一样：写死的关键词可能已经存在于某个会话的
# 历史里，反而被内容搜索命中。
nonce = "zz" + secrets.token_hex(8)
flow = json.load(open(template, encoding="utf-8"))
text = json.dumps(flow, ensure_ascii=False, indent=2)
import os
repo = os.environ["CMDK_REPO"]
text = text.replace("{{URL}}", url).replace("{{ORIGIN}}", origin).replace("{{NONCE}}", nonce).replace("{{REPO}}", repo)
json.dump(json.loads(text), open(target, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
PY
}

status=0
for flow in flow flow-narrow flow-preview flow-preview-narrow flow-usage; do
  cfg="$OUT/$flow.json"
  render "$ROOT/tests/ui/$flow.template.json" "$cfg"
  echo "== $flow =="
  ui-check --config "$cfg" --out "$OUT/$flow" || status=1
done

echo
echo "report: $OUT"
exit "$status"
