# Homelab

## Overview
GitOps-managed Kubernetes homelab on a 4-node Turing Pi cluster (Raspberry Pi ARM64, DietPi/Debian 13).

## Directory Structure
- `apps/` — ArgoCD Application manifests + app source manifests
  - `hello.yaml` — ArgoCD Application definition for hello app
  - `hello/` — Deployment, Service, Ingress for the hello test app
  - `blog.yaml` — ArgoCD Application definition for Ghost blog
  - `blog/` — Deployment, Service, Ingress, PVC for Ghost blog (internal-only)
  - `local-path-provisioner.yaml` — ArgoCD Application for storage provisioner
- `infrastructure/` — Cluster infrastructure components
  - `argocd/` — ArgoCD ingress configuration
  - `cert-manager/` — ClusterIssuer + wildcard cert
  - `metallb/` — MetalLB IP pool + L2 advertisement
  - `local-path-provisioner/` — Lightweight dynamic PV provisioner (active)
  - `longhorn/` — Storage (backups, ingress, PVCs, restore) — not yet deployed
  - `monitoring/` — Prometheus stack Helm values — not yet deployed
- `docs/` — Knowledge base and discussion log

## GitOps Model
- ArgoCD manages application deployments from this repo
- Repo: https://github.com/onuj/homelab.git (branch: main)
- Nothing should be applied manually — all changes go through Git → ArgoCD sync

## Key Components
- **ArgoCD** — GitOps continuous delivery
- **ingress-nginx** — Ingress controller (NOT Traefik)
- **MetalLB** — L2 load balancer (11 IPs, see metallb-config.yaml)
- **cert-manager** — TLS via Let's Encrypt + Cloudflare DNS-01
- **local-path-provisioner** — Lightweight node-local dynamic storage
- **Calico** — CNI / network policy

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
