#!/usr/bin/env bash
# End-to-end test of app, database, monitoring and alerts on a throwaway kind cluster.
#   docker build -t rythm:e2e . && kind create cluster --name e2e
#   scripts/e2e_platform.sh e2e
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

cluster="${1:?usage: e2e_platform.sh <kind-cluster-name>}"
context="kind-${cluster}"
kube=(kubectl --context "$context")
forwards=()

stop_forwards() {
  for pid in "${forwards[@]:-}"; do [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true; done
  forwards=()
}
trap stop_forwards EXIT

forward() {
  "${kube[@]}" port-forward "$1" "$2" >/dev/null &
  forwards+=($!)
}

kind load docker-image rythm:e2e --name "$cluster"
scripts/create_secrets.sh "$context"

# Run the image built from this checkout instead of the published one.
manifests="$(mktemp -d)"
cp k8s/*.yaml "$manifests/"
sed -E 's|image: ghcr.io/.*|image: rythm:e2e|' k8s/deployment.yaml > "$manifests/deployment.yaml"
"${kube[@]}" apply -f "$manifests"
"${kube[@]}" apply -k .
for target in statefulset/rythm-db deployment/rythm deployment/prometheus deployment/alertmanager deployment/grafana; do
  "${kube[@]}" rollout status "$target" --timeout=300s
done

forward service/rythm 18080:80
python3 scripts/check_platform.py save
stop_forwards

# Habits must outlive every app Pod.
"${kube[@]}" rollout restart deployment/rythm
"${kube[@]}" rollout status deployment/rythm --timeout=180s
forward service/rythm 18080:80
forward service/prometheus 19090:9090
forward service/grafana 13000:3000
forward service/alertmanager 19093:9093
python3 scripts/check_platform.py verify

# The NetworkPolicy must keep other Pods away from the database.
"${kube[@]}" run intruder --image=rythm:e2e --restart=Never --command -- node -e \
  'const s = require("net").connect({ host: "rythm-db", port: 5432 });
   s.setTimeout(5000, () => process.exit(0));
   s.on("error", () => process.exit(0));
   s.on("connect", () => process.exit(1));'
"${kube[@]}" wait pod/intruder --for=jsonpath='{.status.phase}'=Succeeded --timeout=60s
"${kube[@]}" delete pod intruder

# Take the app down and wait for the alert to reach Alertmanager.
"${kube[@]}" scale deployment/rythm --replicas=0
python3 scripts/check_platform.py alert
"${kube[@]}" scale deployment/rythm --replicas=2
