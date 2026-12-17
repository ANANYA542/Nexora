# Nexora lab automation – decisions (made by Ananya)

1. A small "controller" VM boots when the lab starts and runs the start script once per boot.
2. Auto Scaling Group: min 0 while the lab is off; when the lab starts it goes to 1 (min 1, desired 1). Max stays 3.
3. Everything starts with it: database, scheduler server, app servers (Redis and the load balancer are kept, not deleted).
4. Automatic pause: yes. When the lab ends and the VM shuts down, it scales the ASG to 0, stops the scheduler and stops the database.
5. Ananya creates the VM herself in the console; Claude only provides steps and the script.
