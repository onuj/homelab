# Monitoring

> Last verified: 2026-04-27.

## Current State

No monitoring stack is deployed. Helm values exist at `infrastructure/monitoring/prom-stack-values.yaml` but the chart has not been installed.

**Verify absence:**
```bash
kubectl get ns monitoring        # Expected: Error from server (NotFound)
helm list -A | grep prometheus   # Expected: empty
```

`metrics-server` is also not installed, so `kubectl top` does not work.

**Verify metrics-server absence:**
```bash
kubectl top nodes
# Expected: error: Metrics API not available
```

## Planned: kube-prometheus-stack

Will be deployed via the `kube-prometheus-stack` Helm chart, which bundles Prometheus, Grafana, Alertmanager, kube-state-metrics, and node-exporter.

| Component | URL | Storage | Notes |
|-----------|-----|---------|-------|
| Grafana | https://grafana.example.com | 10 GB PV | Admin password is in Helm values — must be changed before install |
| Prometheus | https://prometheus.example.com | 50 GB PV, 30-day retention | 500m–2000m CPU, 2–4 GB RAM tuned for ARM64 |
| Alertmanager | https://alertmanager.example.com | 10 GB PV | |

Total persistent storage: 70 GB effective; with 3× Longhorn replication that's ~210 GB raw.

## Prerequisites

| Prereq | How to verify |
|--------|---------------|
| Storage class capable of dynamic PV creation with sufficient capacity | `kubectl get storageclass` — `local-path` works for single-node tests but Longhorn is recommended for replicated PVs |
| Ingress annotations in values reference `nginx`, not `traefik` | `grep -i ingress infrastructure/monitoring/prom-stack-values.yaml` |
| Issuer annotations reference `letsencrypt-prod`, not `letsencrypt-cloudflare` | `grep cluster-issuer infrastructure/monitoring/prom-stack-values.yaml` |
| Grafana admin password changed from default | `grep -A2 adminPassword infrastructure/monitoring/prom-stack-values.yaml` |
| metrics-server installed (so `kubectl top` works in dashboards) | `kubectl top nodes` returns data |

## Install command

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install kube-prometheus-stack \
  prometheus-community/kube-prometheus-stack \
  -f infrastructure/monitoring/prom-stack-values.yaml \
  -n monitoring --create-namespace
```

## Resource impact

At request level (not limits), the stack consumes roughly:
- **CPU:** 500m request — ~3% of cluster (16 cores total)
- **RAM:** 2 GB request — ~6% of cluster (~32 GB total)
- **Disk:** 70 GB effective / ~210 GB raw with 3× replication — 22% of total raw cluster storage

Watch resource usage during initial sync — Prometheus is the heaviest workload on the cluster.

## Validate after install

```bash
kubectl get pods -n monitoring
kubectl get ingress -n monitoring
kubectl get pvc -n monitoring
kubectl get certificate -n monitoring
# Browse to https://grafana.example.com
# Log in with the admin password from values; change it immediately if not already done
```
