# Nexora deployment runbook (AWS Academy lab)

## What runs where

```
Browser ─HTTPS─► Cloudflare Pages (React app + /api,/uploads proxy functions)
                    └─HTTP─► ALB nexora-alb ─► target group nexora-backend-tg (:5003, /health)
                                                  ├─ nexora-asg servers (1–3, RUN_SCHEDULER=false)
                                                  └─ nexora-scheduler server (RUN_SCHEDULER=true, runs cron jobs)
Every server ─► RDS nexora-db (database "nexora") · ElastiCache Redis · S3 nexora-receipts-211713752
Settings: SSM /nexora/prod/*   Code version: SSM /nexora/deploy/GIT_REF (a git tag)
```

## First-time setup of the Auto Scaling Group

1. Refresh lab credentials in `~/.aws/credentials` (AWS Details → AWS CLI → Show). Test: `aws sts get-caller-identity`.
2. Tag the scheduler server: EC2 → the first server (`i-0d954be3960a44285`) → Tags → `Name = nexora-scheduler`.
3. Commit, tag and push the code: `git tag v2 && git push origin HEAD v2`.
4. `bash infra/setup-asg.sh v2`
5. Wait ~6 min. Target group should show the ASG servers as **healthy**. `curl http://<ALB-DNS>/health`.

## Releasing new code

```bash
git commit -am "..."
bash infra/deploy.sh v3            # add --migrate if there are new SQL migrations
```
New servers start with the new tag; old ones are removed only after new ones are healthy.
If the new servers never become healthy, the refresh rolls back by itself.

## Changing a setting

```bash
aws ssm put-parameter --name /nexora/prod/<NAME> --value "<value>" --type String --overwrite   # SecureString for secrets
# Instance refresh is blocked in AWS Academy: re-read SSM on each running server instead
# New servers read SSM at boot, so terminate running ASG servers one at a time and let the ASG replace them
```
On the scheduler server: edit `/app/server/.env`, then `sudo pm2 restart api --update-env`.

## Frontend on Cloudflare Pages

- Workers & Pages → Create → Pages → Connect to Git → repo `Nexora`
- Root directory `client`, build `npm run build`, output `dist`
- Environment variables: `VITE_API_URL=/api`, `VITE_GOOGLE_CLIENT_ID=<id>`, `BACKEND_URL=http://<ALB-DNS>`
- Then in SSM set `CLIENT_URL`, `RP_ID`, `RP_ORIGIN` to the pages.dev address
  (`CLIENT_URL` accepts a comma-separated list) and `TRUST_PROXY_HOPS=2`, then refresh the ASG.
- Google Cloud Console → OAuth client → Authorized JavaScript origins → add the pages.dev URL.

## What can break, and the fix

| Symptom | Cause | Fix |
|---|---|---|
| Any AWS CLI call: `voc-cancel-cred` / `ExpiredToken` | Lab session ended; old keys revoked | Copy fresh keys from AWS Details into `~/.aws/credentials` (replace, don't append) |
| Lab ended → site down | Academy stops EC2 when the session ends (RDS/Redis may also stop) | Start Lab again; check instances are running. The ASG may replace stopped servers, which is fine |
| Target unhealthy, `user-data.log` ends with `APP DID NOT BECOME HEALTHY` | App crashes at boot | `sudo pm2 logs api --lines 50 --nostream` on that server; read the error |
| `DOMMatrix is not defined` | Node 18 | user-data installs Node 22; make sure the launch template default version is the latest |
| `database "nexora" does not exist` | DB not created on a fresh RDS | `psql "<url>/postgres?sslmode=require" -c 'CREATE DATABASE nexora;'` then migrate |
| `no pg_hba.conf entry ... no encryption` | RDS requires SSL | add `?sslmode=require` to `DATABASE_URL` |
| `ECONNREFUSED` / timeout to RDS or Redis | Security group | RDS SG: 5432 from `nexora-backend-sg`; Redis SG: 6379 from `nexora-backend-sg` |
| `[REDIS] Error` but app works | Redis unreachable or `redis://` vs `rediss://` wrong | App keeps working without rate limits; fix `REDIS_URL` (`rediss://` if in-transit encryption is on) |
| `AccessDenied` for `ssm:GetParameter` in user-data.log | Instance has no role | Launch template must use `LabInstanceProfile` |
| Launch fails: `iam:PassRole ... voc-cancel-cred` | Console session is from an expired lab | Restart lab, open a fresh console tab |
| Target shows `unused` / `Target.NotInUse` | ALB isn't enabled in that server's zone | ALB → Network mapping → add the zone's subnet (setup-asg.sh does this) |
| `ServiceLinkedRoleFailure` on first scaling policy | AWS still creating the Auto Scaling role | Wait a minute and rerun the `put-scaling-policy` command |
| ASG keeps replacing servers in a loop | Boot takes longer than grace period, or app broken | Grace period is 420s; check `user-data.log` on a new server before it is killed |
| `StartInstanceRefresh ... explicit deny in a service control policy` | AWS Academy blocks instance refresh | `deploy.sh` updates servers in place through SSM instead |
| Duplicate weekly / monthly emails | More than one server runs cron | Only the scheduler has `RUN_SCHEDULER=true`; user-data forces `false` on ASG servers |
| No emails at all | Scheduler server stopped or terminated | Start it, or launch a new one from the template and set `RUN_SCHEDULER="true"` in its `.env` |
| Receipt 404 after upload | `S3_BUCKET` missing or role can't write | Check `S3_BUCKET` in SSM and S3 errors in pm2 logs |
| Browser: CORS error | `CLIENT_URL` doesn't match the site exactly | Exact origin, no trailing `/`; comma-separate several |
| Browser: mixed content blocked | HTTPS page calling the HTTP ALB | Use Cloudflare Pages with `VITE_API_URL=/api` (proxy), or put HTTPS on the ALB with a domain |
| Passkeys fail | Site not on HTTPS, or `RP_ID`/`RP_ORIGIN` don't match the site | Use the pages.dev URL in both |
| Everyone hits "Too many requests" together | Rate limiter sees the proxy's IP, not the user's | `TRUST_PROXY_HOPS=1` direct to ALB, `2` behind Cloudflare |
| Frontend still calls old backend | `VITE_API_URL` is baked in at build time | Rebuild and redeploy the frontend |
| `npm run db:migrate` fails on re-run | Migrations aren't tracked; some SQL isn't re-runnable | Run migrations only when a new SQL file is added (`deploy.sh vX --migrate`) |
| Disk fills up | pm2 logs | user-data installs pm2-logrotate (20 MB × 5) |
