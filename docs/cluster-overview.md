# Cluster Overview

> Last verified: 2026-04-27 by direct `kubectl` queries against the live cluster.
> Every claim below has a verification command. Run it to confirm — never assume.

## Hardware

The cluster runs on a **Turing Pi** board with 4 Raspberry Pi compute modules.

| Node | Role | RAM | OS | Kernel |
|------|------|-----|----|--------|
| tpi-node01 | control-plane | ~8 GB | Debian 13 (trixie) / DietPi | 6.12.75+rpt-rpi-v8 |
| tpi-node02 | worker | ~8 GB | Debian 13 (trixie) / DietPi | 6.12.75+rpt-rpi-v8 |
| tpi-node03 | worker | ~8 GB | Debian 13 (trixie) / DietPi | 6.12.75+rpt-rpi-v8 |
| tpi-node04 | worker | ~8 GB | Debian 13 (trixie) / DietPi | 6.12.75+rpt-rpi-v8 |

**Verify:**
```bash
kubectl get nodes -o wide
```
Expected columns: `NAME`, `STATUS=Ready`, `ROLES`, `VERSION`, `INTERNAL-IP`, `OS-IMAGE`, `KERNEL-VERSION`, `CONTAINER-RUNTIME`.

> **Note:** Node IPs are not committed to Git. They live in `.env.local` (gitignored) and in user memory. To see them live, run the verify command above.

## Kubernetes

| Field | Value | How to confirm |
|-------|-------|----------------|
| Version | v1.32.11 | `kubectl version` (server) |
| Install method | kubeadm | `ls /etc/kubernetes/manifests/` on tpi-node01 |
| Container runtime | containerd 1.7.24 | `kubectl get nodes -o wide` (CONTAINER-RUNTIME column) |
| Architecture | ARM64 (aarch64) | `kubectl get nodes -o jsonpath='{.items[*].status.nodeInfo.architecture}'` |
| Cluster created | 2026-02-06 | `kubectl get ns kube-system -o jsonpath='{.metadata.creationTimestamp}'` |

## Networking

| Component | Value | Verify |
|-----------|-------|--------|
| Pod subnet (Calico) | 192.168.0.0/16 | `kubectl get cm -n kube-system kubeadm-config -o yaml \| grep -i podSubnet` |
| Service subnet | 10.96.0.0/12 | `kubectl get cm -n kube-system kubeadm-config -o yaml \| grep -i serviceSubnet` |
| DNS domain | cluster.local | `kubectl get cm -n kube-system coredns -o yaml \| grep cluster.local` |
| CNI plugin | Calico | `kubectl get pods -n kube-system -l k8s-app=calico-node` |
| Ingress controller | ingress-nginx | `kubectl get pods -n ingress-nginx` |
| Load balancer | MetalLB (L2 mode) | `kubectl get pods -n metallb-system` |
| MetalLB pool size | 11 IPs | `kubectl get ipaddresspool -n metallb-system -o yaml \| grep -A2 addresses` |

## Domain & TLS

- **Domain:** example.com (wildcard: *.example.com)
- **DNS provider:** Cloudflare
- **Certificate authority:** Let's Encrypt (production)
- **Challenge type:** DNS-01 via Cloudflare API token
- **ClusterIssuer in cluster:** `letsencrypt-prod`
- **Verify ClusterIssuer:**
  ```bash
  kubectl get clusterissuer
  # Expected: NAME=letsencrypt-prod, READY=True
  ```

> **Known repo/cluster mismatch:** `infrastructure/cert-manager/clusterissuer.yaml` defines `letsencrypt-cloudflare`, which does **not** exist in the cluster. Any Ingress or Certificate referencing that name will fail. See [troubleshooting.md](troubleshooting.md#issuer-name-mismatch).

## Active Endpoints

Verify all live endpoints in one shot:
```bash
kubectl get ingress -A
kubectl get certificate -A
```

| Service | URL | Cert Ready | Notes |
|---------|-----|------------|-------|
| ArgoCD | https://argocd.example.com | True | Healthy |
| Hello (test app) | https://hello.example.com | **False (IncorrectIssuer)** | See [troubleshooting.md](troubleshooting.md#hello-tls-incorrectissuer) |
| Blog (Ghost) | https://blog.example.com | True | LAN-only (`whitelist-source-range: 192.0.2.0/24`) |
| Grafana | https://grafana.example.com | — | Not deployed |
| Prometheus | https://prometheus.example.com | — | Not deployed |
| Alertmanager | https://alertmanager.example.com | — | Not deployed |
| Longhorn UI | https://longhorn.example.com | — | Not deployed |

## DNS

- **External:** Cloudflare wildcard A record `*.example.com → <ingress-ip>`.
- **Pi-side resolver:** Pi nodes use `1.1.1.1` directly (router has DNS rebinding protection that strips RFC1918 answers). See [troubleshooting.md](troubleshooting.md#dns-rebinding) for the diagnosis trail.
- **Local dev (Windows):** hosts file entries in `C:\Windows\System32\drivers\etc\hosts` map subdomains to the ingress IP.

**Verify name resolution from a Pi:**
```bash
dig +short argocd.example.com @1.1.1.1
# Expected: <ingress-ip>
dig +short argocd.example.com   # uses /etc/resolv.conf
# Expected: <ingress-ip> (only if resolver is Cloudflare, not the router)
```
