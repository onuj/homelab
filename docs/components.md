# Installed Components

> Last updated: 2026-03-21

## Deployed & Running

### Calico (CNI)
- **Namespace:** kube-system
- **Type:** DaemonSet (runs on all 4 nodes)
- **Purpose:** Pod networking and network policy enforcement
- **Pod subnet:** 192.168.0.0/16

### MetalLB (Load Balancer)
- **Namespace:** metallb-system
- **Components:** controller (Deployment) + speaker (DaemonSet on all nodes)
- **Mode:** Layer 2 (ARP-based)
- **IP pool:** 11 IPs (see `infrastructure/metallb/metallb-config.yaml`)
- **Manifest:** `infrastructure/metallb/metallb-config.yaml`

### ingress-nginx (Ingress Controller)
- **Namespace:** ingress-nginx
- **External IP:** First IP from MetalLB pool
- **Ports:** 80 (HTTP) → NodePort 31315, 443 (HTTPS) → NodePort 32663
- **Purpose:** Routes external traffic to services based on Ingress rules

### cert-manager (TLS Automation)
- **Namespace:** cert-manager
- **Components:** cert-manager, cainjector, webhook
- **ClusterIssuer:** `letsencrypt-prod` (Let's Encrypt production via Cloudflare DNS-01)
- **Active certificates:** `hello-tls` (for hello.example.com), `argocd-tls` (for argocd.example.com)
- **Manifests:** `infrastructure/cert-manager/clusterissuer.yaml`, `infrastructure/cert-manager/wildcard-cert.yaml`

### ArgoCD (GitOps)
- **Namespace:** argocd
- **Components:** application-controller, repo-server, server, dex-server, redis, applicationset-controller, notifications-controller
- **Ingress:** argocd.example.com (class: nginx, TLS via cert-manager, SSL passthrough)
- **Auth:** Admin user, initial password in `argocd-initial-admin-secret`
- **Repo:** https://github.com/onuj/homelab.git (branch: main)
- **Manifest:** `infrastructure/argocd/ingress.yaml`
- **Install method:** `kubectl apply --server-side --force-conflicts` (required for large CRDs)

### Sealed Secrets (Secret Encryption)
- **Namespace:** kube-system
- **Components:** sealed-secrets-controller (Deployment)
- **CLI:** `kubeseal` v0.36.1
- **Purpose:** Encrypts Kubernetes Secrets so they can be safely committed to Git. Only the in-cluster controller can decrypt.
- **Sealing key backup:** `/home/dietpi/backups/sealed-secrets-key.yaml` + Windows Surface
- **Active SealedSecrets:**
  - `repo-homelab` (argocd namespace) — ArgoCD deploy key
  - `cloudflare-api-token-secret` (cert-manager namespace) — Cloudflare API token

### Hello App (Test Deployment)
- **Namespace:** default
- **Image:** nginx:alpine
- **Replicas:** 1
- **Ingress:** hello.example.com (class: nginx, TLS via cert-manager)
- **Purpose:** Smoke test to validate ingress + TLS pipeline

### CoreDNS
- **Namespace:** kube-system
- **Replicas:** 2
- **Purpose:** Cluster-internal DNS resolution

---

## Planned / Not Yet Deployed

### Longhorn (Distributed Storage)
- **Target namespace:** longhorn-system
- **Status:** Manifests exist in `infrastructure/longhorn/` but not applied
- **Features planned:**
  - Distributed block storage across nodes
  - Daily backups at 2 AM to MinIO (7-day retention)
  - Web UI at longhorn.example.com
- **Manifests:** `infrastructure/longhorn/backup-schedule.yaml`, `infrastructure/longhorn/longhorn-ingress.yaml`, etc.

### kube-prometheus-stack (Monitoring)
- **Target namespaces:** monitoring (typical)
- **Status:** Helm values exist in `infrastructure/monitoring/prom-stack-values.yaml` but not deployed
- **Components planned:**
  - **Grafana** — dashboards at grafana.example.com (10 GB storage)
  - **Prometheus** — metrics at prometheus.example.com (50 GB storage, 30-day retention)
  - **Alertmanager** — alerts at alertmanager.example.com (10 GB storage)
- **Resource budget:** 500m–2000m CPU, 2–4 GB RAM (tuned for Raspberry Pi)

---

## Known Discrepancies (Repo vs Live Cluster)

| Item | Repo Manifests | Live Cluster |
|------|---------------|--------------|
| ClusterIssuer name | `letsencrypt-cloudflare` | `letsencrypt-prod` |
| Ingress class (monitoring/longhorn) | Traefik | ingress-nginx is what's installed |
| Wildcard cert | Manifest exists (`wildcard-example-tls`) | Not created; per-service certs used instead |
| Storage classes | Longhorn manifests assume `longhorn` class | No storage classes exist yet |

These discrepancies should be resolved before deploying Longhorn and the monitoring stack.
