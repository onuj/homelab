# Cluster Overview

> Last updated: 2026-03-21

## Hardware

The cluster runs on a **Turing Pi** board with 4 Raspberry Pi compute modules.

| Node | Role | IP | CPU | RAM | OS | Storage |
|------|------|----|-----|-----|----|---------|
| tpi-node01 | control-plane | 192.0.2.220 | 4 cores | ~8 GB | Debian 13 (trixie) / DietPi | ~234 GB |
| tpi-node02 | worker | 192.0.2.219 | 4 cores | ~8 GB | Debian 13 (trixie) / DietPi | ~234 GB |
| tpi-node03 | worker | 192.0.2.221 | 4 cores | ~8 GB | Debian 13 (trixie) / DietPi | ~234 GB |
| tpi-node04 | worker | 192.0.2.217 | 4 cores | ~8 GB | Debian 13 (trixie) / DietPi | ~234 GB |

**Totals:** 16 CPU cores, ~32 GB RAM, ~936 GB storage

## Kubernetes

- **Version:** v1.32.11
- **Install method:** kubeadm
- **Container runtime:** containerd 1.7.24
- **Architecture:** ARM64 (aarch64)
- **Cluster created:** 2026-02-06

## Networking

| Component | Value |
|-----------|-------|
| Pod subnet (CNI) | 192.168.0.0/16 |
| Service subnet | 10.96.0.0/12 |
| DNS domain | cluster.local |
| CNI plugin | Calico |
| Ingress controller | ingress-nginx |
| Load balancer | MetalLB (L2 mode) |
| MetalLB IP pool | 192.0.2.50 – 192.0.2.60 (11 IPs) |

## Domain & TLS

- **Domain:** example.com (wildcard: *.example.com)
- **DNS provider:** Cloudflare
- **Certificate authority:** Let's Encrypt (production)
- **Challenge type:** DNS-01 via Cloudflare API token
- **cert-manager ClusterIssuer:** `letsencrypt-prod`

## Active Endpoints

| Service | URL | Status |
|---------|-----|--------|
| ArgoCD | https://argocd.example.com | Deployed, TLS active |
| Hello (test app) | https://hello.example.com | Deployed, TLS active |
| Grafana | https://grafana.example.com | Not yet deployed |
| Prometheus | https://prometheus.example.com | Not yet deployed |
| Alertmanager | https://alertmanager.example.com | Not yet deployed |
| Longhorn UI | https://longhorn.example.com | Not yet deployed |

## DNS

- **Provider:** Cloudflare (wildcard A record: `*.example.com → 192.0.2.50`)
- **Local DNS issue:** The ISP router (`192.0.2.1`) has DNS rebinding protection that blocks DNS responses pointing to private IPs. Pi nodes use Cloudflare DNS (`1.1.1.1`) directly. Local devices (e.g., Windows) need hosts file entries to reach cluster services.
