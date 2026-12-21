#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================="
echo "  抖音直播伴侣助手 · Mac 本地伴侣启动器"
echo "=========================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js 20+（推荐 https://nodejs.org 或 brew install node）"
  read -r -p "按回车键退出..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] 首次运行，正在安装服务端依赖..."
  npm install
fi

if [ ! -d "web/node_modules" ]; then
  echo "[2/3] 首次运行，正在安装控制台前端依赖..."
  npm --prefix web install
fi

if [ ! -f "dist/server/index.js" ] || [ ! -f "web/dist/index.html" ]; then
  echo "[3/3] 正在构建本地控制台与服务端..."
  npm run build
fi

PORT="${PORT:-18765}"
URL="http://127.0.0.1:${PORT}"

echo "正在启动本地伴侣服务：${URL}"
echo "提示：关闭此终端窗口将停止后台语音播报服务。"

(sleep 1.5 && open "${URL}" >/dev/null 2>&1 || true) &
npm start
