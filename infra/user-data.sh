#!/bin/bash
# Boot script for every backend server (launch template user data).
# Log: /var/log/user-data.log
exec > /var/log/user-data.log 2>&1
set -euxo pipefail
export HOME=/root
REGION=us-east-1
REPO=https://github.com/ANANYA542/Nexora.git

retry() { for i in 1 2 3 4 5; do "$@" && return 0; echo "retry $i: $*"; sleep $((i*10)); done; return 1; }

# Node 22 (pdf-parse v2 needs Node >= 20; Amazon Linux's default nodejs is 18)
retry dnf install -y nodejs22 nodejs22-npm git
alternatives --set node /usr/bin/node-22
node -v
retry npm i -g pm2

# Which code version to run: /nexora/deploy/GIT_REF (a git tag), set by infra/deploy.sh
GIT_REF=$(aws ssm get-parameter --region $REGION --name /nexora/deploy/GIT_REF --query Parameter.Value --output text)
retry git clone --depth 1 --branch "$GIT_REF" "$REPO" /app
cd /app/server
retry npm ci --omit=dev

# App settings from SSM -> .env
aws ssm get-parameters-by-path --region $REGION --path /nexora/prod/ --recursive \
  --with-decryption --query 'Parameters[*].[Name,Value]' --output text \
  | while IFS=$'\t' read -r name value; do echo "${name##*/}=\"$value\""; done > .env
chmod 600 .env
# Safety: servers from the Auto Scaling Group must never run the cron jobs
sed -i 's/^RUN_SCHEDULER=.*/RUN_SCHEDULER="false"/' .env

pm2 start server.js --name api --kill-timeout 25000
pm2 install pm2-logrotate || true
pm2 set pm2-logrotate:max_size 20M || true
pm2 set pm2-logrotate:retain 5 || true
env PATH=$PATH pm2 startup systemd -u root --hp /root
pm2 save

# Wait until the app answers, so a broken boot is obvious in the log
for i in $(seq 1 30); do curl -sf localhost:5003/health && exit 0; sleep 2; done
echo "APP DID NOT BECOME HEALTHY"; pm2 logs api --lines 50 --nostream; exit 1
