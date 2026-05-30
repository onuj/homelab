# Homelab

## Overview
GitOps-managed Kubernetes homelab on a 4-node Turing Pi cluster (Raspberry Pi ARM64, DietPi/Debian 13).

## Directory Structure
- `apps/` — ArgoCD Application manifests (root app watches this directory, `recurse: false`, `exclude: root.yaml`)
  - `root.yaml` — App-of-apps root Application (self-managed; protected from prune)
  - `local-path-provisioner.yaml` — ArgoCD Application for storage provisioner
  - `monitoring.yaml` — ArgoCD Application for kube-prometheus-stack (multi-source: Helm chart + repo values + sidecar manifests)
- `infrastructure/` — Cluster infrastructure components
  - `argocd/` — ArgoCD ingress + sealed repo credentials
  - `cert-manager/` — ClusterIssuer + sealed Cloudflare API token + (unused) wildcard cert
  - `metallb/` — MetalLB IP pool + L2 advertisement
  - `ingress-nginx/` — placeholder (controller installed via upstream manifests)
  - `local-path-provisioner/` — Lightweight dynamic PV provisioner (active)
  - `monitoring/` — kube-prometheus-stack Helm values + `manifests/` (sealed Grafana admin secret)
  - `longhorn/` — Storage (backups, ingress, PVCs, restore) — not yet deployed
- `docs/` — Knowledge base; `discussion-log.md` is the canonical history of decisions and incidents

## GitOps Model
- ArgoCD manages application deployments from this repo
- Repo: https://github.com/onuj/homelab.git (branch: main)
- Nothing should be applied manually — all changes go through Git → ArgoCD sync

## Key Components
- **ArgoCD** — GitOps continuous delivery (app-of-apps from `apps/root.yaml`)
- **ingress-nginx** — Ingress controller (NOT Traefik)
- **MetalLB** — L2 load balancer (11 IPs, see metallb-config.yaml)
- **cert-manager** — TLS via Let's Encrypt + Cloudflare DNS-01 (ClusterIssuer `letsencrypt-prod`)
- **Sealed Secrets** — controller in `kube-system`, `kubeseal` v0.36.1 on tpi-node01
- **local-path-provisioner** — Lightweight node-local dynamic storage (default StorageClass)
- **Calico** — CNI / network policy
- **kube-prometheus-stack** (chart 86.1.0, deployed 2026-05-30) — Prometheus + Grafana + Alertmanager + node-exporter + kube-state-metrics

## Domain
- example.com (wildcard via Cloudflare)
- ClusterIssuer name in live cluster: `letsencrypt-prod`

## Environment Values
- Real IPs, emails, and credentials are stored in `.env.local` (gitignored, never committed)
- `env.example` is the committed template — shows what values are needed with descriptions
- **IMPORTANT:** When troubleshooting, always read `.env.local` for actual values. When writing docs or manifests for Git, use placeholders only.
- Before committing, audit for any leaked sensitive values (IPs, emails, tokens, passwords)

## Notes
- Platform: 4-node Turing Pi, Raspberry Pi ARM64, DietPi
- Kubernetes v1.32.11 via kubeadm
- Container runtime: containerd 1.7.24
