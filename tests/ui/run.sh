#!/usr/bin/env bash
# 真浏览器验收：起一个临时 dsh web（web profile 里 dsh-cmdk 是指向本仓库的软链），
# 用带 token 的地址跑四条 ui-check 流程（桌面查询、窄屏空态、文件预览桌面/窄屏），跑完关掉服务。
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

dsh --profile web --port 0 --no-open >"$LOG" 2>&1 &
SERVER_PID=$!

URL=""
for _ in $(seq 1 60); do
  URL="$(grep -oE '^dsh web: http://[^ ]+' "$LOG" | head -1 | sed 's/^dsh web: //')"
  [ -n "$URL" ] && break
  sleep 0.5
done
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
for flow in flow flow-narrow flow-preview flow-preview-narrow; do
  cfg="$OUT/$flow.json"
  render "$ROOT/tests/ui/$flow.template.json" "$cfg"
  echo "== $flow =="
  ui-check --config "$cfg" --out "$OUT/$flow" || status=1
done

echo
echo "report: $OUT"
exit "$status"
