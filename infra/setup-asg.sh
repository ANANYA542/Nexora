#!/bin/bash
# One-time: create the launch template version, tune the target group, create the ASG.
# Usage: bash infra/setup-asg.sh <git-tag>     e.g. bash infra/setup-asg.sh v2
set -euo pipefail
REGION=us-east-1
TAG=${1:?usage: setup-asg.sh <git-tag>}
LT_ID=lt-0e0ae74eec3ecc80f
TG_ARN=arn:aws:elasticloadbalancing:us-east-1:533267435985:targetgroup/nexora-backend-tg/953ab92434e358bf
ASG=nexora-asg
# default-VPC subnets in 1a,1b,1c,1d (1e skipped: often has no t3 capacity)
SUBNETS=subnet-0d25faa77bca889b5,subnet-018c98e15189a5ecf,subnet-00b6cf6917e3101f4,subnet-0525f8e2b2b434976
cd "$(dirname "$0")"

echo "== code version -> SSM"
aws ssm put-parameter --region $REGION --name /nexora/deploy/GIT_REF --value "$TAG" --type String --overwrite >/dev/null

echo "== new launch template version with infra/user-data.sh"
UD=$(base64 < user-data.sh | tr -d '\n')
VER=$(aws ec2 create-launch-template-version --region $REGION --launch-template-id $LT_ID \
  --source-version '$Latest' --launch-template-data "{\"UserData\":\"$UD\",\"IamInstanceProfile\":{\"Name\":\"LabInstanceProfile\"}}" \
  --query LaunchTemplateVersion.VersionNumber --output text)
aws ec2 modify-launch-template --region $REGION --launch-template-id $LT_ID --default-version "$VER" >/dev/null
echo "   version $VER is now default"

echo "== target group: faster health checks, 30s drain"
aws elbv2 modify-target-group --region $REGION --target-group-arn $TG_ARN \
  --health-check-path /health --health-check-interval-seconds 15 \
  --healthy-threshold-count 2 --unhealthy-threshold-count 3 >/dev/null
aws elbv2 modify-target-group-attributes --region $REGION --target-group-arn $TG_ARN \
  --attributes Key=deregistration_delay.timeout_seconds,Value=30 >/dev/null

echo "== ALB must serve every zone the ASG launches into (else targets show 'unused')"
ALB_ARN=$(aws elbv2 describe-load-balancers --region $REGION --names nexora-alb --query 'LoadBalancers[0].LoadBalancerArn' --output text)
aws elbv2 set-subnets --region $REGION --load-balancer-arn "$ALB_ARN" --subnets ${SUBNETS//,/ } >/dev/null

echo "== auto scaling group"
if aws autoscaling describe-auto-scaling-groups --region $REGION --auto-scaling-group-names $ASG \
     --query 'length(AutoScalingGroups)' --output text | grep -q '^1$'; then
  echo "   $ASG already exists, skipping create"
else
  aws autoscaling create-auto-scaling-group --region $REGION --auto-scaling-group-name $ASG \
    --launch-template "LaunchTemplateId=$LT_ID,Version=\$Default" \
    --min-size 1 --max-size 3 --desired-capacity 2 \
    --vpc-zone-identifier "$SUBNETS" --target-group-arns $TG_ARN \
    --health-check-type ELB --health-check-grace-period 420 \
    --tags Key=Name,Value=nexora-api,PropagateAtLaunch=true
fi

echo "== scaling policy: keep average CPU near 50%"
aws autoscaling put-scaling-policy --region $REGION --auto-scaling-group-name $ASG \
  --policy-name cpu50 --policy-type TargetTrackingScaling \
  --target-tracking-configuration '{"PredefinedMetricSpecification":{"PredefinedMetricType":"ASGAverageCPUUtilization"},"TargetValue":50}' >/dev/null

echo "Done. Watch: EC2 -> Target Groups -> nexora-backend-tg -> Targets (about 5 min)"
