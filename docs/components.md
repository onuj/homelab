# Installed Components

> Last verified: 2026-05-30. Run the verify commands to confirm — do not assume.

## Inventory at a glance

```bash
# One-liner that lists every component this doc claims is deployed:
kubectl get pods -A
kubectl get svc -A
kubectl get ingress -A
kubectl get applications -n argocd
```

---

## Deployed & Running

### Calico (CNI)
- **Namespace:** kube-system
- **Type:** DaemonSet (one `calico-node` pod per node, plus `calico-kube-controllers`)
- **Pod subnet:** 192.168.0.0/16
- **Verify:**
  ```bash
  kubectl get pods -n kube-system -l k8s-app=calico-node -o wide
  # Expect 4 pods, all Running, one per node.
  ```

### MetalLB (Load Balancer)
- **Namespace:** metallb-system
- **Components:** `controller` (Deployment, 1 replica) + `speaker` (DaemonSet on all 4 nodes)
- **Mode:** Layer 2 (ARP-based)
- **IP pool:** 11 IPs (range in `infrastructure/metallb/metallb-config.yaml`; not duplicated here to avoid leaking real network addresses)
- **Verify pool & advertisement:**
  ```bash
  kubectl get ipaddresspool -n metallb-system
  kubectl get l2advertisement -n metallb-system
  ```

### ingress-nginx (Ingress Controller)
- **Namespace:** ingress-nginx
- **Service type:** LoadBalancer (assigned the **first** IP from the MetalLB pool)
- **NodePorts:** 80 → 31315, 443 → 32663 (only relevant for direct-to-node bypass debugging)
- **Verify:**
  ```bash
  kubectl get svc -n ingress-nginx ingress-nginx-controller
  # Confirm TYPE=LoadBalancer, EXTERNAL-IP=<your-ingress-ip>
  kubectl get pods -n ingress-nginx
  ```

### cert-manager (TLS Automation)
- **Namespace:** cert-manager
- **Components:** `cert-manager`, `cert-manager-cainjector`, `cert-manager-webhook`
- **ClusterIssuer (live):** `letsencrypt-prod` only
- **Verify:**
  ```bash
  kubectl get pods -n cert-manager
  kubectl get clusterissuer
  kubectl get certificate -A
  ```
- **Active certs (per `kubectl get certificate -A` on 2026-05-30):**
  | Namespace | Name | Ready | Issuer used |
  |-----------|------|-------|-------------|
  | argocd | argocd-tls | True | letsencrypt-prod |
  | monitoring | grafana-tls | True | letsencrypt-prod |
  | monitoring | prometheus-tls | True | letsencrypt-prod |
  | monitoring | alertmanager-tls | True | letsencrypt-prod |

### ArgoCD (GitOps)
- **Namespace:** argocd
- **Components:** application-controller, repo-server, server, dex-server, redis, applicationset-controller, notifications-controller
- **Ingress:** argocd.example.com (class: nginx, TLS via cert-manager, no SSL passthrough — terminates at nginx)
- **Auth:** Admin user; initial password lives in Secret `argocd-initial-admin-secret`
- **Repo URL:** `git@github.com:onuj/homelab.git` (branch: `main`) — credentials in SealedSecret `argocd/repo-homelab`
- **App-of-apps root:** `apps/root.yaml` watches `apps/` (excludes `root.yaml` itself)
- **Verify:**
  ```bash
  kubectl get pods -n argocd
  kubectl get applications -n argocd
  ```
- **Initial admin password:**
  ```bash
  kubectl -n argocd get secret argocd-initial-admin-secret \
    -o jsonpath='{.data.password}' | base64 -d; echo
  ```
- **Install command (for re-creation / DR):**
  ```bash
  kubectl create ns argocd
  kubectl apply -n argocd \
    -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml \
    --server-side --force-conflicts
  ```
  `--server-side --force-conflicts` is required because ArgoCD's CRDs exceed the 256 KB last-applied-configuration annotation limit. See [troubleshooting.md](troubleshooting.md#argocd-install-large-crds).

### Sealed Secrets (Secret Encryption)
- **Namespace:** kube-system
- **Controller image:** `docker.io/bitnami/sealed-secrets-controller:0.36.1`
- **CLI:** `kubeseal` v0.36.1 on tpi-node01
- **Sealing keys present (rotated):**
  ```bash
  kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key
  ```
  As of 2026-04-27 there are **two** active sealing keys (the controller rotates and keeps old keys to decrypt old SealedSecrets).
- **Active SealedSecrets in repo:**
  | Namespace | Name | Repo path | In cluster? |
  |-----------|------|-----------|-------------|
  | argocd | repo-homelab | `infrastructure/argocd/repo-homelab-sealed.yaml` | Yes (verify `kubectl get sealedsecret -n argocd`) |
  | cert-manager | cloudflare-api-token-secret | `infrastructure/cert-manager/cloudflare-api-token-sealed.yaml` | Yes — owns the unwrapped `Secret` since 2026-04-27 (commit `814bad5`) |
- **Backup of sealing keys:** `/home/dietpi/backups/sealed-secrets-keys-20260427.yaml` (chmod 600, contains both rotated keys, validated `RSA key ok`). The user must copy this off-cluster (e.g., to the Surface) for it to count as disaster-recovery-grade. See [sealed-secrets.md](sealed-secrets.md#backup-and-rotation).
- Full how-to: [sealed-secrets.md](sealed-secrets.md).

### local-path-provisioner (Storage)
- **Namespace:** local-path-storage
- **Provisioner:** `rancher.io/local-path`
- **StorageClass:** `local-path` (marked as **default**)
- **Volume binding mode:** `WaitForFirstConsumer`
- **Reclaim policy:** `Delete`
- **Volume expansion:** `false`
- **Verify:**
  ```bash
  kubectl get storageclass
  kubectl get pods -n local-path-storage
  kubectl get pvc -A
  ```

### kube-prometheus-stack (Monitoring)
- **Namespace:** monitoring
- **Chart:** `prometheus-community/kube-prometheus-stack` 86.1.0 (deployed 2026-05-30 via ArgoCD multi-source Application `apps/monitoring.yaml`)
- **Release name:** `kps`
- **Components & shape:**
  | Workload | Shape | Storage | Exposure |
  |----------|-------|---------|----------|
  | Prometheus | 1× StatefulSet (`prometheus-kps-prometheus-0`, 3 containers) | 20 Gi local-path PVC, 15-day retention | `prometheus.example.com`, LAN-only |
  | Grafana | 1× Deployment (3 containers — server + dashboard sidecars) | 5 Gi local-path PVC | `grafana.example.com`, public (admin auth) |
  | Alertmanager | 1× StatefulSet (2 containers) | 5 Gi local-path PVC | `alertmanager.example.com`, LAN-only |
  | Prometheus Operator | 1× Deployment | — | manages CRs |
  | kube-state-metrics | 1× Deployment | — | scraped in-cluster |
  | node-exporter | DaemonSet (4 pods — one per CM4, tolerates control-plane taint) | — | scraped in-cluster |
- **Grafana admin credentials:** Secret `grafana-admin` in `monitoring` ns, unsealed from `infrastructure/monitoring/manifests/grafana-admin-sealed.yaml`. Keys: `admin-user`, `admin-password`. Plaintext password also in `.env.local` as `GRAFANA_ADMIN_PASSWORD`.
- **Control-plane scrape jobs disabled:** `kubeEtcd`, `kubeControllerManager`, `kubeScheduler`, `kubeProxy` — kubeadm binds these metrics endpoints to `127.0.0.1` on Pi, so the chart's ServiceMonitors can't reach them. Re-enable by patching `/etc/kubernetes/manifests/*.yaml` to `--bind-address=0.0.0.0`.
- **Discovery:** `serviceMonitorSelectorNilUsesHelmValues: false` (and siblings) — Prometheus discovers every `ServiceMonitor`/`PodMonitor`/`Probe`/`Rule`/`ScrapeConfig` in the cluster regardless of labels.
- **Verify:**
  ```bash
  kubectl get pods,svc,ingress,certificate,pvc -n monitoring
  kubectl get sealedsecret -n monitoring grafana-admin
  kubectl get app monitoring -n argocd       # Synced/Healthy
  ```
- **Dashboards:** chart bundles `Kubernetes / *`, `Node Exporter / *`. The "Node Exporter Full" dashboard (gnetId 1860 rev 37) is auto-imported via `grafana.dashboards.default` in values.

### CoreDNS
- **Namespace:** kube-system
- **Replicas:** 2
- **Verify:**
  ```bash
  kubectl get pods -n kube-system -l k8s-app=kube-dns
  ```

---

## Planned / Not Yet Deployed

### Longhorn (Distributed Storage)
- **Status:** Manifests exist in `infrastructure/longhorn/`. **Not applied.**
- **Verify absence:**
  ```bash
  kubectl get ns longhorn-system
  # Expected: Error from server (NotFound)
  ```
- **Prereq check:** `open-iscsi` is **already installed** on tpi-node01 (`which iscsiadm` → `/usr/bin/iscsiadm`). Confirm on the other three nodes before deploying.

_(monitoring is now deployed — see the kube-prometheus-stack section above)_

---

## Removed components (2026-05-30, commit `5602ef7`)

- **Hello app** (`default` ns) — demo for ingress + cert-manager pipeline. Deployment/Service/Ingress + `hello-tls` Secret manually cleaned up after Application prune.
- **Blog (Ghost)** (`blog` ns) — entire namespace deleted. 5 Gi `ghost-content` PVC on local-path was pruned; data on tpi-node02 is gone.
- Lesson: ArgoCD does **not** cascade-delete an Application's child resources by default. Future Applications should carry `metadata.finalizers: [resources-finalizer.argocd.argoproj.io]` so deleting the Application blocks until ArgoCD prunes every tracked resource. See `troubleshooting.md` → ArgoCD Application orphans on delete.

---

## Repo vs Live Cluster Discrepancies (verified 2026-05-30)

Each row links to a verification command and to the troubleshooting playbook entry that explains the impact and fix.

| # | Item | Repo says | Live cluster has | Verify |
|---|------|-----------|------------------|--------|
| 1 | Wildcard cert | `wildcard-example-cert` manifest exists in `infrastructure/cert-manager/`; issuer ref `letsencrypt-prod` | Not created; per-service certs only | `kubectl get certificate -n cert-manager` |
| 2 | Storage class assumed by Longhorn manifests | `longhorn` | Only `local-path` exists | `kubectl get storageclass` |

All 2026-04-27 audit discrepancies (clusterissuer naming, hello ingress, ACME email, cloudflare-token drift) are resolved. The two above are intentional roadmap items, not bugs — see [deployment-order.md](deployment-order.md).
