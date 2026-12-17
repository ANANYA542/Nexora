#!/usr/bin/env bash
# Pause Nexora on AWS to stop most charges. Undo with ./resume.sh
set -u
AWS=${AWS:-aws}
REGION=us-east-1

echo "1/3 Scaling the Auto Scaling Group to 0 servers..."
$AWS autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg \
  --min-size 0 --desired-capacity 0 --region $REGION

echo "2/3 Stopping the scheduler server..."
SCHED=$($AWS ec2 describe-instances --region $REGION \
  --filters Name=tag:Name,Values=nexora-scheduler Name=instance-state-name,Values=running \
  --query 'Reservations[].Instances[].InstanceId' --output text)
[ -n "$SCHED" ] && $AWS ec2 stop-instances --instance-ids $SCHED --region $REGION >/dev/null \
  && echo "   stopped $SCHED" || echo "   already stopped"

echo "3/3 Stopping the database..."
$AWS rds stop-db-instance --db-instance-identifier nexora-db --region $REGION >/dev/null \
  && echo "   stopping nexora-db" || echo "   already stopped (or still stopping)"

echo
echo "Paused. Still charging (can't be paused): load balancer, Redis, S3 files (pennies)."
echo "Note: AWS restarts a stopped database by itself after 7 days."
