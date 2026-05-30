# Monitoring

> Last updated: 2026-05-30.

## Stack

`kube-prometheus-stack` Helm chart (v86.1.0) deployed via ArgoCD. Bundles:

| Component | Pod shape | Storage | Exposure |
|-----------|-----------|---------|----------|
| Prometheus | 1× StatefulSet | 20 Gi local-path PVC, 15-day retention | `prometheus.example.com`, LAN-only (192.0.2.0/24) |
| Grafana | 1× Deployment | 5 Gi local-path PVC | `grafana.example.com`, public (admin auth) |
| Alertmanager | 1× StatefulSet | 5 Gi local-path PVC | `alertmanager.example.com`, LAN-only |
| kube-state-metrics | 1× Deployment | — | scraped in-cluster |
| node-exporter | DaemonSet (4 pods) | — | scraped in-cluster |
| Prometheus Operator | 1× Deployment | — | manages CRs |

All ingresses use `ingressClassName: nginx` and `cert-manager.io/cluster-issuer: letsencrypt-prod` (DNS-01 via Cloudflare → wildcard-eligible cert per host).

## GitOps layout

```
apps/monitoring.yaml                                  # ArgoCD Application (multi-source)
infrastructure/monitoring/
  prom-stack-values.yaml                              # Helm values, referenced via $values
  manifests/grafana-admin-sealed.yaml                 # SealedSecret → Secret "grafana-admin"
```

The Application has three sources:

1. **Helm chart** — `prometheus-community/kube-prometheus-stack` 86.1.0
2. **Git `ref: values`** — exposes this repo as `$values` so the chart can read `prom-stack-values.yaml`
3. **Git `path`** — `infrastructure/monitoring/manifests/` applies the SealedSecret alongside the chart

## Prerequisites (already met)

| Prereq | Verify |
|--------|--------|
| `letsencrypt-prod` ClusterIssuer ready | `kubectl get clusterissuer letsencrypt-prod` |
| `nginx` IngressClass exists | `kubectl get ingressclass nginx` |
| `local-path` StorageClass is default | `kubectl get sc` |
| sealed-secrets-controller running | `kubectl -n kube-system get deploy sealed-secrets-controller` |
| Grafana admin password sealed | `kubectl describe sealedsecret -n monitoring grafana-admin` (after sync) |

## Deploy

The Application is picked up by the `root` ArgoCD app the moment `apps/monitoring.yaml` lands on `main`.

```bash
git add apps/monitoring.yaml \
        infrastructure/monitoring/prom-stack-values.yaml \
        infrastructure/monitoring/manifests/grafana-admin-sealed.yaml \
        docs/monitoring.md
git commit -m "Deploy kube-prometheus-stack via ArgoCD"
git push
```

ArgoCD's `root` app watches `apps/` and will instantiate `monitoring` on next refresh (≤3 min, or force with `argocd app sync root`). Then `monitoring` syncs the chart + values + SealedSecret.

DNS for the three hostnames must resolve to the ingress LB IP (see `INGRESS_IP` in `.env.local`). With wildcard `*.example.com` already in Cloudflare, no new DNS records are needed.

## Validate after sync

```bash
kubectl get pods -n monitoring
kubectl get pvc -n monitoring
kubectl get ingress -n monitoring
kubectl get certificate -n monitoring          # READY=True on all three
kubectl get sealedsecret,secret -n monitoring grafana-admin
```

Web checks:
- https://grafana.example.com — log in `admin` / value of `GRAFANA_ADMIN_PASSWORD` in `.env.local`. First-login flow no longer forces a password change because the credentials come from a Secret.
- https://prometheus.example.com/targets (LAN only) — every job UP except the disabled control-plane jobs.
- https://alertmanager.example.com (LAN only) — empty alert list initially.

## Why these choices

- **`kubeEtcd` / `kubeControllerManager` / `kubeScheduler` / `kubeProxy` disabled** — kubeadm on Raspberry Pi binds these metrics endpoints to `127.0.0.1`. The chart's ServiceMonitors can't reach them, so enabling produces permanent "target down" alerts. Re-enable by patching `/etc/kubernetes/manifests/*.yaml` on the control plane to expose `--bind-address=0.0.0.0`, then re-enable the section.
- **LAN whitelist on Prometheus/Alertmanager** — neither ships built-in auth. Same pattern as `apps/blog/ingress.yaml`.
- **`local-path` storage** — already the default StorageClass and adequate for a single-replica stack. PVCs become node-pinned (Prometheus loses data if its node is reimaged). Migrate to Longhorn later for replication.
- **SealedSecret for Grafana admin** — same pattern used for `cloudflare-api-token-secret`. Plaintext password lives only in `.env.local`.
- **15-day retention / 20 GiB PVC** — comfortable headroom for homelab volume. Adjust `retention` and `storageSpec` together if you grow it.
- **node-exporter as DaemonSet** — one pod per CM4, exposes CPU/mem/disk/net/load/temperature. Imports the community dashboard "Node Exporter Full" (gnetId 1860) at first boot.

## Adding metrics for your own apps

Drop a `ServiceMonitor` in the app's namespace — Prometheus discovers it automatically because the chart is configured with `serviceMonitorSelectorNilUsesHelmValues: false`. No labels required.

```yaml
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: hello
  namespace: default
spec:
  selector:
    matchLabels:
      app: hello
  endpoints:
    - port: http
      path: /metrics
      interval: 30s
```

## Resource impact (requests)

| Workload | CPU req | Memory req |
|----------|---------|------------|
| Prometheus | 500m | 1 GiB |
| Grafana | 100m | 256 MiB |
| Alertmanager | 50m | 64 MiB |
| Prometheus Operator | 50m | 128 MiB |
| kube-state-metrics | 20m | 64 MiB |
| node-exporter × 4 | 80m | 128 MiB |
| **Total** | **~800m** | **~1.6 GiB** |

Cluster has 16 CPUs / ~31 GiB allocatable → ~5% CPU, ~5% RAM at request level.
