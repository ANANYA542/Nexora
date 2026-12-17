#!/usr/bin/env bash
# Turn Nexora back on after ./pause.sh
set -u
AWS=${AWS:-aws}
REGION=us-east-1

echo "1/3 Starting the database (takes ~5 min)..."
$AWS rds start-db-instance --db-instance-identifier nexora-db --region $REGION >/dev/null 2>&1
$AWS rds wait db-instance-available --db-instance-identifier nexora-db --region $REGION
echo "   database ready"

echo "2/3 Starting the scheduler server..."
SCHED=$($AWS ec2 describe-instances --region $REGION \
  --filters Name=tag:Name,Values=nexora-scheduler Name=instance-state-name,Values=stopped \
  --query 'Reservations[].Instances[].InstanceId' --output text)
[ -n "$SCHED" ] && $AWS ec2 start-instances --instance-ids $SCHED --region $REGION >/dev/null \
  && echo "   started $SCHED" || echo "   already running"

echo "3/3 Bringing back the Auto Scaling Group (1 min, 2 desired, 3 max)..."
$AWS autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg \
  --min-size 1 --desired-capacity 2 --max-size 3 --region $REGION

echo
echo "Done. Servers need ~5-7 minutes to install and pass health checks."
echo "Check: curl http://nexora-alb-2142622278.us-east-1.elb.amazonaws.com/health"
