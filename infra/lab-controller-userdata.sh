#!/bin/bash
# User data for the "nexora-lab-controller" VM. Paste into Advanced details -> User data.
# It installs a service that STARTS Nexora on every boot and PAUSES it on every shutdown.
cat > /usr/local/bin/nexora-start.sh <<'S'
#!/bin/bash
R=us-east-1
aws rds start-db-instance --db-instance-identifier nexora-db --region $R || true
aws rds wait db-instance-available --db-instance-identifier nexora-db --region $R
ID=$(aws ec2 describe-instances --region $R --filters Name=tag:Name,Values=nexora-scheduler Name=instance-state-name,Values=stopped --query 'Reservations[].Instances[].InstanceId' --output text)
[ -n "$ID" ] && aws ec2 start-instances --instance-ids $ID --region $R
aws autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg --min-size 1 --desired-capacity 1 --max-size 3 --region $R
echo "nexora started $(date)"
S
cat > /usr/local/bin/nexora-pause.sh <<'S'
#!/bin/bash
R=us-east-1
aws autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg --min-size 0 --desired-capacity 0 --region $R
ID=$(aws ec2 describe-instances --region $R --filters Name=tag:Name,Values=nexora-scheduler Name=instance-state-name,Values=running --query 'Reservations[].Instances[].InstanceId' --output text)
[ -n "$ID" ] && aws ec2 stop-instances --instance-ids $ID --region $R
aws rds stop-db-instance --db-instance-identifier nexora-db --region $R || true
echo "nexora paused $(date)"
S
chmod +x /usr/local/bin/nexora-start.sh /usr/local/bin/nexora-pause.sh
cat > /etc/systemd/system/nexora-lab.service <<'S'
[Unit]
Description=Start Nexora on boot, pause it on shutdown
Wants=network-online.target
After=network-online.target
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/bin/nexora-start.sh
ExecStop=/usr/local/bin/nexora-pause.sh
TimeoutStartSec=1200
TimeoutStopSec=120
[Install]
WantedBy=multi-user.target
S
systemctl daemon-reload
systemctl enable --now nexora-lab.service
