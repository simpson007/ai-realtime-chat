#!/usr/bin/env bash

set -euo pipefail

ENV_FILE="${1:-.env.production}"

if ! command -v docker >/dev/null 2>&1; then
  echo "未检测到 docker，请先安装 Docker。"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "未检测到 docker compose，请先安装 Docker Compose。"
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "未找到环境文件: $ENV_FILE"
  echo "可先执行: cp .env.production.example .env.production"
  exit 1
fi

set -a
source "$ENV_FILE"
set +a

if [[ -z "${CORS_ORIGIN:-}" ]]; then
  echo "CORS_ORIGIN 不能为空，例如 https://chat.example.com"
  exit 1
fi

if [[ -z "${ADMIN_TOKEN:-}" || "${ADMIN_TOKEN}" == "replace-with-a-long-random-token" ]]; then
  echo "ADMIN_TOKEN 未设置为安全值，请先修改 $ENV_FILE"
  exit 1
fi

echo "开始构建并启动生产容器..."
docker compose -p ai-chat-stack --env-file "$ENV_FILE" up -d --build --remove-orphans

echo
echo "当前容器状态："
docker compose -p ai-chat-stack --env-file "$ENV_FILE" ps

echo
echo "部署完成。"
echo "站点入口: http://$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'your-server'):${HTTP_PORT:-80}"
echo "健康检查: http://$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'your-server'):${HTTP_PORT:-80}/healthz"
