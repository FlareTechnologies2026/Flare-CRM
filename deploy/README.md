# Flare CRM on AWS: runbook

Legend: **[once, by hand]** is done one time when the server is set up. **[automatic]** is done by the pipeline on every deploy.

## Architecture in 10 lines
1. One EC2 instance (Ubuntu Server 26.04 LTS, x86_64, region `ap-southeast-2`) runs Docker Compose with two containers.
2. `caddy` listens on ports 80 and 443, gets and renews the HTTPS certificate by itself, and forwards to `app`.
3. `app` is one Node process (`backend/server.js`, port 5002, not published to the host). It serves the API under `/api` and the React app under `/admin`.
4. The database stays on MongoDB Atlas (`MONGODB_URI`). Files are stored in MongoDB, so the server holds no data of its own except Caddy's certificates (a Docker volume).
5. Images are built by GitHub Actions, tagged with the git commit SHA, and stored in Amazon ECR.
6. Nobody logs in with SSH. Deploys and shell access go through AWS Systems Manager (SSM).
7. Runtime secrets live in SSM Parameter Store under `/flare-crm/<env>/` (SecureString). They are written to `/opt/flare-crm/.env` (root only) at deploy time and are never in GitHub, the image or this repo.
8. Recurring jobs are GitHub Actions workflows (`.github/workflows/cron-*.yml` and friends). They call the app's `/api/cron/...` endpoints or talk to Atlas directly. They do not run on the server. Two jobs are exceptions and run inside the app: scheduled broadcasts, every minute (`backend/services/broadcastScheduler.js`; set `BROADCAST_SCHEDULER=off` to stop it), and the nightly Trello sync, 23:45 IST (`backend/services/trello/scheduler.js`; runs while `TRELLO_SYNC_ENABLED=true`).
9. `trust proxy` is set to exactly one hop, which matches Caddy being the only proxy. Do not add another proxy or load balancer in front without changing that.
10. `deploy/` is copied into the image, so the compose file, Caddyfile and deploy script always arrive through the pipeline (see "No hand-edited config").

## How a deploy happens [automatic]
Workflow: `.github/workflows/deploy.yml`. It is **manual only**: a merge to `main` runs CI but never deploys. A person starts it with Actions, Deploy, Run workflow, on branch `main`.

1. `test`: backend tests (in-memory MongoDB, no secrets) and the frontend build.
2. `build-and-push`: builds the image and pushes it to ECR as `<registry>/<ECR_REPOSITORY>:<commit SHA>`. Uses the **build** IAM user (can only push to that one repository).
3. `deploy`: runs in the GitHub environment `aws-production` (which holds the deploy keys), then uses the **deploy** IAM user (can only run SSM commands on that one instance) to run `/usr/local/bin/flare-crm-deploy <tag>` on the server. The job fails if the command fails, and prints its output.
4. On the server, that bootstrap script pulls the image, extracts `/app/deploy` from it into `/opt/flare-crm/release/` and runs `deploy.sh` with bash, which: writes `/opt/flare-crm/.env` from SSM; logs in to ECR and pulls; records the running tag in `/opt/flare-crm/.previous_tag`; runs `docker compose up -d --force-recreate`; waits up to 90 s for the app's health check (`/api/health`), then waits a further 60 s and checks the container is still running, still healthy and has not restarted (the stability check, so a deploy takes at least about 2.5 minutes); **if either check fails it restarts the previous tag and exits non-zero**; then removes old images but keeps the newest 5.

Notes:
- **Deploys are manual.** Start one with Actions, Deploy, Run workflow, branch `main`. The manual click is the approval step. If the repository's plan later supports required reviewers on environments, add them to `aws-production` as a second gate.
- `/api/health` only proves the process is up. The stability check in `deploy.sh` is what catches a wrong database URI: the app exits about 30 s after start when it cannot reach MongoDB, and the check sees the restart.

## Roll back
A merge to `main` only runs CI; a deploy is always started by hand. A rollback is the same workflow: Actions, Deploy, Run workflow, branch `main`, with `image_tag` set to an older commit SHA. That skips tests and the build and redeploys that image (it must still exist in ECR). Find tags in the ECR console or in the Actions history. A rollback also re-reads the SSM parameters, so it uses the current settings, not the settings of that time.

## Read the logs
Open the instance in the AWS console, Connect, Session Manager (or `aws ssm start-session --target <instance id>`), then:
```sh
sudo -i
cd /opt/flare-crm/release
export ECR_IMAGE=x IMAGE_TAG=x SITE_DOMAIN=x   # compose needs these set to read the project; the values do not matter for logs
docker compose logs --tail 200 app
docker compose logs --tail 100 caddy
docker compose ps
```
Containers rotate their own logs (10 MB, 5 files each). Do not print `/opt/flare-crm/.env`.

## Secrets and settings
- Where: SSM Parameter Store, path `/flare-crm/production/<NAME>`, type **SecureString** for anything secret. The last part of the name becomes the environment variable name (so `/flare-crm/production/JWT_SECRET` becomes `JWT_SECRET`). Values must be one line.
- **Rotate a secret:** edit the parameter (new value, same name), then redeploy (Actions, Deploy, Run workflow, `image_tag` = the tag that is running now). The server only reads parameters during a deploy. After rotating `JWT_SECRET` everyone is logged out. `CRON_SECRET` must also be changed in the GitHub repository secret of the same name. `MONGODB_URI` is also a GitHub secret used by three cron workflows, so change it there too.
- **Add an environment variable:** if the app reads a new variable, create the SSM parameter first, then redeploy. No code or workflow change is needed for the variable to reach the container.
- `PORT` and `NODE_ENV` are set by the image. `deploy.sh` refuses to deploy if either is an SSM parameter.

### Parameters the server needs
Required (the app refuses to start in production without the first three; `SITE_DOMAIN` is needed by Caddy and the deploy script):

| Name | Notes |
|---|---|
| `MONGODB_URI` | Atlas connection string. SecureString. |
| `JWT_SECRET` | 32+ random characters, not the `.env.example` placeholder. SecureString. |
| `FRONTEND_URL` | CORS allowlist, comma-separated origins, no paths. Must contain the CRM's own origin **and** the public website's origin (the website posts its contact form to `/api/contact`). |
| `SITE_DOMAIN` | Hostname Caddy serves and gets a certificate for, for example `crm.example.com` (no `https://`). DNS must point to the instance. |

Optional (the feature is off or uses a default without it):

| Name | Notes |
|---|---|
| `CRON_SECRET` | 16+ random characters. Without it the `/api/cron/...` endpoints are disabled (the in-app broadcast and Trello schedulers do not need it). Same value as the GitHub secret. SecureString. |
| `APP_URL` | Public https origin (logo in emails). Defaults to the first `FRONTEND_URL`. |
| `SES_REGION`, `SES_CONFIGURATION_SET` | Email sending through Amazon SES, for example `ap-southeast-2` and `flare-crm-prod`. Email is off unless both are set. |
| `SES_SNS_TOPIC_ARN` | The SNS topic the configuration set publishes delivery events to. The webhook refuses everything else and answers 503 without it. |
| `SES_SEND_RATE` | Emails per second the app sends. Default `5`, clamped to 1 to 50. Keep it at or below the account's SES maximum send rate. |
| `FROM_EMAIL`, `FROM_NAME` | Email sender. |
| `BROADCAST_FROM_EMAIL`, `BROADCAST_FROM_NAME` | Sender for broadcasts only, if different. |
| `JWT_EXPIRE` | Default `7d`. |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | Rate limiter tuning. |
| `ENABLE_BILLING` | `true` brings back quotes and invoices (the frontend must also be built with `VITE_ENABLE_BILLING=true`, which this pipeline does not do). Leave unset. |
| `MCP_ENABLED`, `MCP_JWT_SECRET` | MCP access. `MCP_JWT_SECRET` (32+ chars, different from `JWT_SECRET`) is required when `MCP_ENABLED=true`. SecureString. |
| `MCP_TOKEN_TTL_SEC`, `MCP_READS_PER_MIN`, `MCP_WRITES_PER_MIN`, `MCP_TOKEN_RATE_PER_HOUR` | MCP tuning. |
| `FILE_STORAGE_DRIVER` | Leave unset (files stay in MongoDB). |
| `DONE_CARD_ARCHIVE_DAYS` | Used by the archive cron job (GitHub runner), not the server. Not needed here. |

### Email (Amazon SES)
- Credentials come from the EC2 instance role through the SDK's default chain. There are no access keys to create or store.
- The instance role needs `ses:SendEmail` and `ses:SendRawEmail` on the domain identity ARN and on the configuration set ARN.
- The app runs in a container, so it reaches the role only if the instance metadata hop limit is 2 (`aws ec2 modify-instance-metadata-options --instance-id <id> --http-put-response-hop-limit 2 --http-endpoint enabled`). With the default of 1, sends fail with a message about credentials.
- Delivery events: the configuration set publishes Delivery, DeliveryDelay, Bounce and Complaint to an SNS topic, with an HTTPS subscription to `https://<SITE_DOMAIN>/api/webhooks/ses`. The app confirms the subscription by itself once `SES_SNS_TOPIC_ARN` is set and deployed.
- Rollback: the old `RESEND_API_KEY` SSM parameter may stay for a few weeks so that a rollback to an older image still sends email. Delete it by hand afterwards.

## GitHub configuration
Repository **variables** (Settings, Secrets and variables, Actions, Variables):

| Name | Example |
|---|---|
| `AWS_REGION` | `ap-southeast-2` |
| `ECR_REPOSITORY` | `flare-crm` |
| `EC2_INSTANCE_ID` | `i-xxxxxxxxxxxxxxxxx` |

Repository **secrets**: `AWS_BUILD_ACCESS_KEY_ID`, `AWS_BUILD_SECRET_ACCESS_KEY` (build IAM user), plus the existing cron secrets (`APP_URL`, `CRON_SECRET`, `MONGODB_URI`).

Environment **`aws-production`** (Settings, Environments, New environment): restrict its deployment branches to `main`, and add the secrets `AWS_DEPLOY_ACCESS_KEY_ID` and `AWS_DEPLOY_SECRET_ACCESS_KEY` (deploy IAM user) here, not as repository secrets. Do not reuse the older `Production` environment. The name `production` in the Parameter Store path (`/flare-crm/production/`) is unrelated to the GitHub environment name.

Access keys should be rotated regularly. OIDC can replace the keys later: change only the "Configure AWS credentials" step of each job.

## One-time server bootstrap [once, by hand]
Do this through Session Manager as root (`sudo -i`). The instance role needs: `AmazonSSMManagedInstanceCore`; ECR pull on the repository (`ecr:GetAuthorizationToken` on `*`, and `ecr:BatchGetImage`, `ecr:GetDownloadUrlForLayer`, `ecr:BatchCheckLayerAvailability` on the repository); `ssm:GetParametersByPath` on `/flare-crm/production/*` (and `kms:Decrypt` if the parameters use a customer-managed key). The security group allows inbound 80 and 443 only (no 22).

1. **Docker Engine and the Compose plugin** from Docker's apt repository (follow Docker's current "Install Docker Engine on Ubuntu" page: add the apt repository, then install `docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin`). Check the repository publishes packages for Ubuntu 26.04 before relying on it. Then `systemctl enable --now docker` and check `docker compose version`.
2. **AWS CLI v2** (Ubuntu does not ship it): install from AWS's official installer (`awscli-exe-linux-x86_64.zip`, then `./aws/install`) and check `aws --version`. Also check `python3` and `curl` exist (they do on Ubuntu Server); `deploy.sh` uses both.
3. `mkdir -p /opt/flare-crm` (owned by root).
4. **Install the bootstrap script** as `/usr/local/bin/flare-crm-deploy`, mode 755: paste the contents of `deploy/bootstrap.sh` (about 25 lines) with `tee`, then `chmod 755`. This is the only hand-installed file. It almost never changes; if it does, update it by hand the same way.
5. Create the SSM parameters (above) and check the DNS record for `SITE_DOMAIN` points to the instance.
6. Leave **`unattended-upgrades` enabled** (the Ubuntu default). It installs security updates automatically. Docker and the containers are not affected by OS patching except when a kernel update asks for a reboot; containers restart by themselves (`restart: unless-stopped`) after a reboot. Reboot in a quiet period when needed.
7. Run the Deploy workflow once to start everything.

## No hand-edited config
`docker-compose.yml`, `Caddyfile`, `deploy.sh` and `env_from_ssm.py` are baked into the image under `/app/deploy` and extracted on the server by the bootstrap script during every deploy, so the server always runs the config that was reviewed and merged. Do not edit files in `/opt/flare-crm/release/`: they are replaced on the next deploy. To change the config, change the repo and deploy.

## Troubleshooting
- Deploy job red with "did not become healthy": read the printed app logs (usually a missing or short secret; the message names the variable). The previous version was restarted automatically if there was one.
- Browser shows a certificate error right after the first deploy: check the DNS record and that ports 80 and 443 are open, then `docker compose logs caddy`.
- "Missing required parameters": create the named SSM parameter and redeploy.
