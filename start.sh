#!/bin/bash

# 确保脚本发生错误时停止
set -e

echo "🚀 [INIT] 正在检查环境与依赖..."

# 检查 Node 版本 (Node 24)
NODE_VERSION=$(node -v)
if [[ $NODE_VERSION != v24* ]]; then
  echo "⚠️  警告: 您当前使用的 Node 版本是 $NODE_VERSION，建议切换到 Node 24 (nvm use 24)。"
fi

# 初始化后端配置 (如果 .env 不存在)
BACKEND_ENV="apps/backend/.env"
if [ ! -f "$BACKEND_ENV" ]; then
  echo "📝 [ENV] 正在生成后端配置文件..."
  cp apps/backend/.env.example "$BACKEND_ENV"
  echo "⚠️  注意: 默认已生成 .env，请记得稍后修改为真实的 OpenAI Key。"
fi

# 检查并安装根目录依赖
if [ ! -d "node_modules" ]; then
  echo "📦 [INSTALL] 正在安装所有工作区依赖..."
  npm install
fi

echo "✨ [READY] 准备就绪，正在并行启动前后端..."
echo "👉 前端地址: http://localhost:3000"
echo "👉 后端地址: http://localhost:3001"
echo "------------------------------------------------"

# 并行启动
npm run dev
