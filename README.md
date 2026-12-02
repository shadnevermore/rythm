# Rythm

## What it does

Rythm — небольшое веб-приложение для отслеживания ежедневных привычек. Можно
добавлять привычки, отмечать их выполненными, фильтровать список и следить за
прогрессом. Данные хранятся локально в браузере.

Сервис также предоставляет `GET /healthz` для проверки состояния.

## Requirements

- Node.js 18 или новее
- Bash

Install the locked Node dependencies after cloning: `npm ci`.

## Run

Запустить сервис на порту `8080`:

./scripts/run.sh

Порт можно изменить через переменную окружения `PORT`:

PORT=9000 ./scripts/run.sh

После запуска открыть <http://localhost:8080>.

## Testing

Запустить все HTTP-тесты:

./scripts/test.sh

## Runtime configuration

`PORT` sets the listening port (default: `8080`). `LOG_LEVEL=info` emits a JSON
object per completed request with method, normalized route, status and duration
in seconds; `LOG_LEVEL=silent` disables request logs. Raw unknown paths, query
strings, headers and secret values are never logged.

`API_KEY` enables `GET /admin/status`, which requires an `Authorization: Bearer`
header containing that value. Without a configured key the endpoint returns 503;
missing or incorrect authorization returns 401. `/healthz` remains public.

## M4: Kubernetes

The three YAML files directly in `k8s/` deploy two replicas, a Service and a
ConfigMap. `PORT` and `LOG_LEVEL` come from `rythm-config`; `API_KEY` comes from
the separately created Secret `app-secret`. No secret values are committed.

For the manual M4 exercise, before handing control to Argo CD:

```bash
kubectl create secret generic app-secret --from-literal=API_KEY="$(openssl rand -hex 16)"
kubectl apply --dry-run=server -f k8s/
kubectl apply -f k8s/
kubectl rollout status deployment/rythm --timeout=180s
kubectl port-forward service/rythm 8080:80
```

In another terminal, `curl -i localhost:8080/healthz` should return HTTP 200 and
`{"status":"ok"}`.

Readiness checks `/healthz` every 5 seconds, removing an unresponsive Pod from
traffic after three failures. Liveness checks it every 10 seconds and restarts
the container after three failures. The other replica keeps serving requests.
Each Pod requests 50m CPU / 64Mi memory and is limited to 250m CPU / 192Mi memory.
Containers run as UID/GID 1000 with a read-only root filesystem and writable `/tmp`.

For the manual M4 exercise, apply ConfigMap changes and restart the Deployment:

```bash
kubectl apply -f k8s/configmap.yaml
kubectl rollout restart deployment/rythm
```

Changing `PORT` also requires matching `containerPort` in the Deployment. The
Service and probes use the named `http` port and follow that change.

### Official M4 checks

Download the marker outside the repository, then run static checks:

```bash
curl -fsSLo /tmp/mark_m4.py https://raw.githubusercontent.com/inf345/inf345-week9-lab/main/mark_m4.py
python3 /tmp/mark_m4.py --path .
```

The marker requires PyYAML (`pyyaml==6.0.3`). The `Kubernetes` pull-request workflow
runs the full marker on a disposable Intel kind cluster, including freezing a
Pod and trying a random `PORT`. This works even when the developer uses an
Apple Silicon Mac and the published image is AMD64-only. For a local ARM64
cluster, build the manifest's source commit for ARM64 and load that image into
kind first, as in Week 8. Local loading does not publish an ARM64 image to GHCR.

## M5: GitOps with Argo CD

`argocd/application.yaml` tells Argo CD to deploy `k8s/` from this repository's
`main` branch into the `default` namespace. Automated sync applies Git changes;
`selfHeal: true` repairs manual changes and recreates deleted resources;
`prune: true` removes managed resources that are no longer declared in Git.
`app-secret` is created separately and is never tracked or pruned by this Application.

CI builds, tests, scans and publishes images. Argo CD pulls the manifests from
GitHub and deploys them. CI has no credentials for the application cluster.
The M4 and M5 workflows create disposable clusters only to test the manifests.

### Hand over to Argo CD

Use an AMD64 cluster for the published image (for example a Codespace). Install
the course-pinned Argo CD core version once; on macOS `shasum` is available too:

```bash
kubectl create namespace argocd
curl -fsSLo /tmp/rythm-argocd-core.yaml https://raw.githubusercontent.com/argoproj/argo-cd/v3.5.3/manifests/core-install.yaml
echo "1a87025d8eb2eae621653fd312fb9ca51df1b4b3b6992a030e3a9ef38e45c448  /tmp/rythm-argocd-core.yaml" | shasum -a 256 -c -
# Continue only when the checksum prints OK.
kubectl apply -n argocd --server-side --force-conflicts -f /tmp/rythm-argocd-core.yaml
kubectl -n argocd wait --for=condition=Ready pods --all --timeout=600s
```

If `app-secret` does not already exist, create it without committing its value:

```bash
kubectl create secret generic app-secret --from-literal=API_KEY="$(openssl rand -hex 16)"
```

With the latest `main` checked out, remove the manually deployed M4 objects,
then apply only the Application. This leaves the separately created Secret intact:

```bash
kubectl delete -f k8s/ --ignore-not-found
kubectl apply -f argocd/application.yaml
kubectl -n argocd get application rythm -w
```

Wait for `Synced` and `Healthy`. To check HTTP, run
`kubectl port-forward service/rythm 8080:80`, then in another terminal run
`curl -i localhost:8080/healthz`.

After handover, change manifests and configuration through commits and pull
requests. Manual `kubectl scale`, Service deletion and `kubectl rollout undo`
are temporary: self-heal restores what Git declares. `Synced` means the cluster
matches Git; `Healthy` means the declared resources are working.

### Deploy a new image

Wait for the source commit's CI build/scan/publish to pass. In a new branch,
change only `image:` in `k8s/deployment.yaml` to that commit's full 40-character
SHA. Commit, push, open a pull request and merge it into `main`.
Argo CD detects the change within roughly three minutes. To request a refresh:

```bash
kubectl -n argocd annotate application rythm argocd.argoproj.io/refresh=normal --overwrite
kubectl rollout status deployment/rythm --timeout=180s
kubectl get deployment rythm -o jsonpath='{..image}'
```

## Rollback

Argo CD deploys what is on the `main` branch, from the `k8s` folder.
To roll back, undo the image-bump commit with a new commit. For an image-only
pull request merged with a merge commit, revert the merge against its first parent:

```bash
git switch main
git pull --ff-only
git log --oneline --first-parent -- k8s/deployment.yaml
git revert --no-edit -m 1 <image-bump-merge-sha>
git push origin main
```

If the image change is a regular single commit, use
`git revert --no-edit <image-bump-commit-sha>` without `-m 1`. This also works to
undo an image-only commit inside a larger merged pull request, preserving its
other changes. The original bump and the revert both remain in the audit trail.

Argo CD deploys the previous version within roughly three minutes. Do not use
`kubectl rollout undo`: self-heal would put the version still declared in Git
back. Request an Application refresh with the command above to check sooner.

## Official M5 checks

Download the marker outside the repository and run its static checks:

```bash
curl -fsSLo /tmp/mark_m5.py https://raw.githubusercontent.com/inf345/inf345-week10-lab/main/mark_m5.py
python3 /tmp/mark_m5.py --path .
```

The marker requires PyYAML (`pyyaml==6.0.3`). The `M5 check` workflow runs the
unmodified official marker with `--kind` on a disposable AMD64 cluster with
Argo CD 3.5.3. It checks sync/health, replica self-healing, Service recreation,
pruning, Secret preservation, build/deploy separation and image-bump history.
This is the course's CI option for Apple Silicon laptops.

## Week 11: infrastructure as code (25 points of M6)

Week 11 covers the infrastructure block of M6, not the entire milestone.
`infra/` describes three Docker resources: the public SHA-pinned Rythm image,
the `inf345-net` network and the `inf345-app` container. This is a separate
local-Docker exercise; it does not replace the Argo CD Application or deploy
to the Kubernetes cluster.

The container reads `PORT` from `internal_port`, publishes it on `host_port`,
and uses `restart_policy`. Every variable has a description and a default.
Both the image and container specify `linux/amd64`, so Docker Desktop can
emulate the published image on Apple Silicon too.

### Terraform

Use Terraform 1.10 or newer (CI pins 1.16.4). On macOS with Docker Desktop,
set `DOCKER_HOST` in the terminal so the provider uses the correct socket:

```bash
export DOCKER_HOST="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
cd infra
terraform init
terraform fmt -check -recursive
terraform validate
terraform plan
terraform apply
curl "$(terraform output -raw healthz_url)"
```

The first plan should propose three resources. `image = docker_image.app.image_id`
and `name = docker_network.app.name` create dependency edges: Terraform creates
the image and network before the container. `~> 4.6` allows Docker provider
versions from 4.6 up to, but excluding, 5.0.

`infra/.terraform.lock.hcl` is committed: it pins the provider version and
checksums for reproducibility on macOS ARM64 and Linux AMD64. State files
(`*.tfstate`, `*.tfstate.*`), `.terraform/`, variable files and saved plans are
ignored. State contains real resource IDs and can contain secrets; it must
never enter Git, even in a commit that is later deleted.

After apply, compare the two plans without applying them:

```bash
terraform plan -var restart_policy=unless-stopped
terraform plan -var host_port=9090
```

The restart policy changes in place; a different published port requires
container replacement. To observe drift and repair it:

```bash
docker rm -f inf345-app
terraform plan
terraform apply
curl "$(terraform output -raw healthz_url)"
```

Finally run `terraform destroy`. The container and network are removed;
`keep_locally = true` retains the downloaded image.

The `Terraform` workflow runs format/init/validate/plan and the unmodified
official `check_iac.py` on committed files. A manual **Run workflow** also
applies the configuration on the runner's Docker, checks `/healthz`, previews
both changes, repairs drift, then destroys the resources. State stays on the
disposable runner; no state or plan artifacts are uploaded. This lets you
complete the live exercise without installing Terraform or starting Docker
on your laptop.

To check the committed infrastructure locally from the repository root:

```bash
curl -fsSLo /tmp/check_iac.py https://raw.githubusercontent.com/inf345/inf345-week11-lab/main/check_iac.py
python3 /tmp/check_iac.py --path . --tool terraform
```

Expected result for this block: `RESULT: 25/25`.

### Ansible (Week 11 practice, not graded in M6)

`ansible/inventory.ini` defines the local `app_servers` group. The playbook
uses the `file` and `copy` modules to create `~/inf345-app/app.env` with the
configured port. A changed configuration notifies the `Restart the app`
handler, which records one simulated restart in `restarts.log`.

```bash
ansible-playbook -i ansible/inventory.ini ansible/site.yml --syntax-check
ansible-playbook -i ansible/inventory.ini ansible/site.yml
ansible-playbook -i ansible/inventory.ini ansible/site.yml
ansible-playbook -i ansible/inventory.ini ansible/site.yml --check --diff -e app_port=9090
```

On a fresh machine the first run changes three things, including the handler;
the second run reports `changed=0` and does not run the handler again. Check
mode previews `PORT=9090` while leaving the file at `PORT=8080`. The `Ansible`
workflow tests syntax, both runs, the single handler invocation and check
mode on an isolated runner.

## Monitoring (Week 12 / M6)

Start the local application, Prometheus and Grafana:

```bash
docker compose -f monitoring/compose.yaml up -d --build
```

- App: http://localhost:8080, metrics: http://localhost:8080/metrics.
- Prometheus: http://localhost:9090. Target health should show job `app` as UP.
- Grafana: http://localhost:3000. Open the provisioned **Rythm - RED** dashboard.

These ports bind to loopback only. Grafana uses anonymous admin access for this
local lab; do not expose this configuration as a public server.

Prometheus scrapes `app:8080/metrics` every five seconds. In its container,
`localhost` would mean Prometheus itself. Grafana's fixed datasource UID is
`prometheus`, matching the reference in `dashboards/rythm.json`.

`prom-client` is pinned in `package-lock.json` and installed with `npm ci` in
the Docker dependency stage. The runtime starts Node directly and excludes
npm and its build-tool dependencies.

Generate traffic to see the panels move:

```bash
for i in $(seq 1 300); do curl -s localhost:8080/healthz > /dev/null; done
for i in $(seq 1 30); do curl -s localhost:8080/nope > /dev/null; done
```

The dashboard is provisioned from Git and has four panels:

| Panel | What it measures |
| --- | --- |
| Requests per second by route | `rate(http_requests_total)` summed by route |
| 5xx error share | 5xx request rate divided by total request rate; zero when no errors occur |
| p95 request latency | `histogram_quantile` over duration buckets, in seconds |
| App up | Prometheus's `up{job="app"}`: 1 means a successful scrape |

`http_requests_total` is a Counter with `method`, `route` and `code` labels.
`http_request_duration_seconds` is a Histogram with `method` and `route` labels.
Both observe completed responses, including errors. Known endpoints use their
fixed route name and every unknown URL becomes `unmatched`; query strings are
excluded. A raw URL label would create unbounded time series. Histogram buckets
preserve the latency distribution so a p95 can be estimated across replicas;
an average alone hides the slow tail.

The Prometheus annotations belong to `spec.template.metadata.annotations` in
the Deployment, because Prometheus discovers Pods. All annotation values,
including the port, are strings. The Kubernetes and Terraform image references
are pinned to the published source commit that introduced metrics.

Recreate Grafana to verify dashboard provisioning survives a fresh container:

```bash
docker compose -f monitoring/compose.yaml up -d --force-recreate grafana
docker compose -f monitoring/compose.yaml down
```

Edits made only in the Grafana UI are temporary: export the Classic dashboard
JSON back to `dashboards/rythm.json` to keep them in Git.

### Full M6 verification

The `M6` workflow uses the unmodified official Week 12 marker and Week 11 IaC
checker. It builds the current Docker image, runs the app without internet,
validates metrics with promtool, sends real traffic, probes label cardinality,
scrapes with Prometheus 3.13.3 and checks the dashboard's actual metric names.
It also runs Terraform init/validate/fmt/plan on committed `infra/`.

To run against a local app, download the markers outside the repository:

```bash
curl -fsSLo /tmp/mark_m6.py https://raw.githubusercontent.com/inf345/inf345-week12-lab/main/mark_m6.py
curl -fsSLo /tmp/check_iac.py https://raw.githubusercontent.com/inf345/inf345-week11-lab/main/check_iac.py
python3 /tmp/mark_m6.py --path . --url http://localhost:8080 --check-iac /tmp/check_iac.py --tool terraform
```

PyYAML is required. The complete live check runs on GitHub's Linux runner via
`.github/workflows/m6.yml`, so no local Docker or Terraform installation is
needed to obtain the official full check. A manual **Run workflow** also starts
the three-container monitoring stack, checks all four queries have data, and
recreates Grafana to verify the dashboard is loaded again from Git.
The M6 deadline is 6 December 2026,
23:59 Almaty; the grading image must be published by the existing CI job.
