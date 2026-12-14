#!/bin/bash
# Release new backend code to every server.
# Usage: bash infra/deploy.sh v3 [--migrate]
#   1. tags the current commit and pushes it
#   2. points SSM /nexora/deploy/GIT_REF at the tag
#   3. updates the scheduler server in place (and runs migrations if --migrate)
#   4. rolls the ASG with an instance refresh (old servers stay until new ones are healthy)
set -euo pipefail
REGION=us-east-1
TAG=${1:?usage: deploy.sh <new-tag> [--migrate]}
MIGRATE=${2:-}
ASG=nexora-asg
SCHEDULER_NAME=nexora-scheduler   # Name tag of the scheduler server

[ -z "$(git status --porcelain -- server)" ] || { echo "Commit your server/ changes first."; exit 1; }
git tag "$TAG" && git push origin HEAD "$TAG"

aws ssm put-parameter --region $REGION --name /nexora/deploy/GIT_REF --value "$TAG" --type String --overwrite >/dev/null

SCHED=$(aws ec2 describe-instances --region $REGION \
  --filters "Name=tag:Name,Values=$SCHEDULER_NAME" Name=instance-state-name,Values=running \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)
if [ "$SCHED" != "None" ]; then
  CMDS="cd /app/server && git fetch --depth 1 origin tag $TAG && git checkout -f $TAG && npm ci --omit=dev"
  [ "$MIGRATE" = "--migrate" ] && CMDS="$CMDS && npm run db:migrate"
  CMDS="$CMDS && pm2 restart api --update-env && sleep 5 && curl -sf localhost:5003/health"
  echo "== updating scheduler $SCHED"
  CID=$(aws ssm send-command --region $REGION --instance-ids "$SCHED" --document-name AWS-RunShellScript \
    --parameters "commands=[\"export HOME=/root; $CMDS\"]" --query Command.CommandId --output text) \
    && aws ssm wait command-executed --region $REGION --command-id "$CID" --instance-id "$SCHED" \
    && echo "   scheduler updated" \
    || echo "   !! could not update scheduler via SSM; do it by hand (see DEPLOYMENT.md)"
else
  echo "   !! no running instance tagged Name=$SCHEDULER_NAME; update it by hand"
fi

echo "== rolling the auto scaling group"
aws autoscaling start-instance-refresh --region $REGION --auto-scaling-group-name $ASG \
  --preferences '{"MinHealthyPercentage":100,"MaxHealthyPercentage":200,"InstanceWarmup":420,"AutoRollback":true}'
echo "Watch: EC2 -> Auto Scaling Groups -> $ASG -> Instance refresh"
