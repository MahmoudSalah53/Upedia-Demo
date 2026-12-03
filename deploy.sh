#!/bin/bash
set -e

APP_DIR="/home/ubuntu/projects/upedia-frontend"

cd "$APP_DIR"

echo "⏳ Pulling latest code..."
/usr/bin/git restore .
/usr/bin/git pull origin main

echo "⏳ Installing dependencies..."
/usr/bin/pnpm install
/usr/bin/pnpm run build

echo "⏳ Restarting service..."
sudo /usr/bin/systemctl restart upedia-frontend

echo "✅ Deployment complete"
