# Setting up the lab controller VM

This guide explains a small helper server, the **lab controller VM**, that switches Nexora on when the AWS lab starts and off when it ends. It also walks through the setup script line by line.

---

## 1. The problem: servers appearing and disappearing, and money leaking

### What we saw
- In **EC2 → Instances**, new servers kept appearing and old ones were marked *Terminated*, even when nobody was using the app.
- The bill kept growing (about $20) with zero traffic.

### Why it happens
The Auto Scaling Group (ASG) has one job: **"always keep at least `min` healthy servers running."** It has no idea that we're in a lab.

1. The **lab session ends**, and AWS Academy stops every server.
2. The ASG notices that its servers are no longer healthy. From its point of view, they've crashed.
3. It **terminates** them and **launches new ones** to get back to `min`.
4. The next time the lab stops or starts, the same thing happens again. The result is a trail of terminated servers and fresh replacements.

Meanwhile the **database, load balancer and Redis are billed every hour** they exist, whether or not anyone visits the site. Nobody was "turning the lights off".

### Doing it by hand
We wrote [pause.sh](pause.sh) and [resume.sh](resume.sh). They work, but you have to remember to run them every time, and refresh your laptop's AWS credentials first. People forget.

---

## 2. The solution: a tiny "light switch" server

We create one very small, cheap server (`t3.nano`, about $0.12/day while running) called **`nexora-lab-controller`**. It doesn't run the app; it only flips switches.

```
Lab STARTS → controller boots       → runs nexora-start.sh
              1. start the database, wait until it's ready
              2. start the scheduler server
              3. ASG: min 1, desired 1  (one app server comes up)

Lab ENDS   → controller shuts down  → runs nexora-pause.sh first
              1. ASG: min 0, desired 0  (app servers removed, no replacements)
              2. stop the scheduler server
              3. stop the database
```

Why this fixes the problem:
- With **min 0 while the lab is off**, the ASG has nothing to "repair", so there are no random replacement servers.
- The database and servers are **stopped whenever you're not in the lab**, so you only pay for disk space and the load balancer.
- It's automatic, so you don't have to remember anything.

The choices behind this (min 0 → 1, start everything, pause on shutdown) are recorded in [../decisions.md](../decisions.md).

### What it needs
| Need | Why |
|---|---|
| `LabInstanceProfile` | Gives the VM permission to start/stop the database, servers and ASG without any password or key stored on it |
| A public IP | To reach the AWS APIs over the internet |
| No inbound rules | Nobody needs to connect *to* it; it only makes outgoing calls |
| Amazon Linux 2023 | It comes with the `aws` command already installed |

---

## 3. What is `systemctl`?

On Linux, **systemd** is the manager that starts and stops everything on the machine (web servers, logging, networking). It runs first at boot and last at shutdown.

**`systemctl`** is the command you use to talk to systemd: "start this", "stop this", "start this on every boot".

systemd manages **services**. A service is described by a small text file, a **unit file**, that says:
- what to run when starting (`ExecStart`);
- what to run when stopping (`ExecStop`);
- when it should start (for example after the network is up).

So we wrap our two scripts in a service:
- **at boot**, systemd starts the service, which runs `nexora-start.sh`;
- **at shutdown**, systemd stops the service, which runs `nexora-pause.sh`.

Useful commands if you ever connect to the VM:

| Command | What it does |
|---|---|
| `systemctl status nexora-lab` | Is it running? Did it fail? |
| `journalctl -u nexora-lab` | Show everything the scripts printed (the log) |
| `sudo systemctl restart nexora-lab` | Run pause, then start, right now |
| `sudo systemctl disable nexora-lab` | Stop it from running at boot |

---

## 4. The script, line by line

The file is [lab-controller-userdata.sh](lab-controller-userdata.sh). You paste it into **User data** when creating the VM. **User data** is a script AWS runs **once**, on the very first boot. Its job is to *install* the two scripts and the service; after that, systemd runs them on every boot and shutdown.

### Header
```bash
#!/bin/bash
```
"Run this file with bash", the standard Linux shell.

```bash
# User data for ... / # It installs a service ...
```
Lines starting with `#` are comments for humans; they're ignored.

### Part A: create the start script
```bash
cat > /usr/local/bin/nexora-start.sh <<'S'
```
"Write everything that follows, up to a line that just says `S`, into the file `/usr/local/bin/nexora-start.sh`."
- `cat >` writes text into a file.
- `<<'S' ... S` is a **heredoc**, a block of text with an end marker. The quotes around `S` mean "copy the text exactly; don't fill in `$R` or `$ID` now". They should be filled in later, when the script runs.

```bash
#!/bin/bash
```
The first line of the *new* file: it's a bash script too.

```bash
R=us-east-1
```
Saves the region in a variable called `R`, so each command can say `--region $R`.

```bash
aws rds start-db-instance --db-instance-identifier nexora-db --region $R || true
```
Starts the database `nexora-db`. If it's already running, AWS returns an error. `|| true` means "if this fails, that's fine, carry on".

```bash
aws rds wait db-instance-available --db-instance-identifier nexora-db --region $R
```
**Waits** (checking every 30 seconds) until the database says *Available*. The app servers can't work without the database, so we don't continue until it's ready.

```bash
ID=$(aws ec2 describe-instances --region $R --filters Name=tag:Name,Values=nexora-scheduler Name=instance-state-name,Values=stopped --query 'Reservations[].Instances[].InstanceId' --output text)
```
"Find the server whose **Name** is `nexora-scheduler` and that is currently **stopped**, and put its ID into `ID`."
- `$( ... )` runs a command and captures what it prints.
- `--filters` narrows the search to that name and state.
- `--query ... --output text` prints only the ID, for example `i-0d954be3960a44285`.

We look it up by name instead of hard-coding the ID, so it still works if the server is ever recreated.

```bash
[ -n "$ID" ] && aws ec2 start-instances --instance-ids $ID --region $R
```
`[ -n "$ID" ]` means "is `ID` non-empty?". `&&` means "only if so, then...". So: if a stopped scheduler was found, start it. If it was already running, do nothing.

```bash
aws autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg --min-size 1 --desired-capacity 1 --max-size 3 --region $R
```
Tells the ASG: keep **at least 1** server (`min`), run **1 now** (`desired`), and never more than **3** (`max`). The ASG then launches one app server, which installs itself from the launch template and joins the load balancer. The CPU scaling rule can still add up to 3 if traffic grows.

```bash
echo "nexora started $(date)"
```
Prints a line with the time, so you can see in the log when it ran.

```bash
S
```
End marker: the start script file is finished.

### Part B: create the pause script
```bash
cat > /usr/local/bin/nexora-pause.sh <<'S'
#!/bin/bash
R=us-east-1
```
Same pattern: create `nexora-pause.sh` and set the region.

```bash
aws autoscaling update-auto-scaling-group --auto-scaling-group-name nexora-asg --min-size 0 --desired-capacity 0 --region $R
```
ASG: min 0, desired 0. It removes the app servers and, because min is 0, **won't launch replacements**. This is the line that stops the "random new servers" problem. It runs first so the ASG doesn't panic when the database goes away.

```bash
ID=$(aws ec2 describe-instances ... Values=running ...)
[ -n "$ID" ] && aws ec2 stop-instances --instance-ids $ID --region $R
```
Find the scheduler if it's **running**, and stop it. *Stop* is not *terminate*: the disk and setup are kept, and it can be started again.

```bash
aws rds stop-db-instance --db-instance-identifier nexora-db --region $R || true
```
Stops the database. The data stays on its disk. `|| true` covers the case where it's already stopped.

> AWS automatically starts a stopped database again after **7 days**. Starting the lab handles that; if you're away longer, run [pause.sh](pause.sh).

```bash
echo "nexora paused $(date)"
S
```
Log line, then the end of the pause script.

### Part C: make the scripts runnable
```bash
chmod +x /usr/local/bin/nexora-start.sh /usr/local/bin/nexora-pause.sh
```
`chmod +x` = "allow this file to be run as a program". Linux doesn't run files without this.

### Part D: create the systemd service (unit file)
```bash
cat > /etc/systemd/system/nexora-lab.service <<'S'
```
Writes the service description into the folder where systemd looks for services. The file name makes the service name `nexora-lab`.

```ini
[Unit]
Description=Start Nexora on boot, pause it on shutdown
```
`[Unit]` holds general info. `Description` is the human-readable name shown by `systemctl status`.

```ini
Wants=network-online.target
After=network-online.target
```
"Wait until the network is fully up before starting." Our scripts need the internet to talk to AWS. At shutdown the order reverses: our stop script runs **before** the network goes down.

```ini
[Service]
Type=oneshot
```
`[Service]` says how to run it. `oneshot` means "this is a script that runs and finishes", not a program that stays running forever like a web server.

```ini
RemainAfterExit=yes
```
After the start script finishes, systemd still considers the service **active**. Without this, systemd would treat it as finished, and wouldn't run `ExecStop` at shutdown. This line is what makes the pause step happen.

```ini
ExecStart=/usr/local/bin/nexora-start.sh
ExecStop=/usr/local/bin/nexora-pause.sh
```
What to run when the service starts (boot) and when it stops (shutdown).

```ini
TimeoutStartSec=1200
TimeoutStopSec=120
```
How long systemd waits before giving up: 20 minutes for starting (the database can take a while), 2 minutes for pausing (shutdown shouldn't hang).

```ini
[Install]
WantedBy=multi-user.target
```
"When this service is enabled, start it as part of a normal boot." `multi-user.target` is systemd's name for "the system has finished booting normally".

```bash
S
```
End of the unit file.

### Part E: switch it on
```bash
systemctl daemon-reload
```
Tells systemd to re-read its folder, because we just added a new service file.

```bash
systemctl enable --now nexora-lab.service
```
- `enable` = start it on **every future boot**.
- `--now` = also start it **right now**, on this first boot.

From here on, user data never runs again; systemd takes over.

---

## 5. How to create the VM (console steps)

1. **EC2 → Instances → Launch instances.**
2. **Name:** `nexora-lab-controller`. It must **not** be `nexora-scheduler`, or the pause script would stop itself.
3. **Image:** Amazon Linux 2023.
4. **Instance type:** `t3.nano`.
5. **Key pair:** proceed without a key pair.
6. **Network settings → Edit:** any of your subnets, **Auto-assign public IP: Enable**, and a new security group with **no inbound rules**.
7. **Advanced details:**
   - **IAM instance profile:** `LabInstanceProfile`;
   - **User data:** paste the whole of [lab-controller-userdata.sh](lab-controller-userdata.sh).
8. **Launch instance.**

## 6. Checking that it works

About 6–8 minutes after launch, or after a lab start:
- **RDS → Databases → nexora-db** shows *Available*.
- **EC2 → Instances → nexora-scheduler** shows *Running*.
- **EC2 → Auto Scaling Groups → nexora-asg** shows Min 1 / Desired 1.

If not: select the VM → **Actions → Monitor and troubleshoot → Get system log**, and look for `nexora started` or an error message.

Test one full cycle: end the lab, check that things stopped, start the lab, and check that things came back.

## 7. Known limits

| Limit | What to do |
|---|---|
| If the lab cuts off AWS access before the VM finishes shutting down, the pause step can fail | The lab still stops the servers, and the next start sets everything correctly. If the database is still running after the lab ends, run [pause.sh](pause.sh) from your laptop. |
| Nothing pauses while the lab is *on* | Leaving the session running keeps everything running until the lab timer ends it. |
| The load balancer and Redis can't be stopped | They keep billing (about $1.10/day). Deleting them is a separate decision. |
| A stopped database restarts itself after 7 days | Starting the lab handles it; otherwise run [pause.sh](pause.sh). |
