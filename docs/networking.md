# Networking Architecture

> Last updated: 2026-03-21

## Traffic Flow

```
Internet / LAN Client
        │
        ▼
   DNS (Cloudflare)
   *.example.com → <ingress-ip>
        │
        ▼
   MetalLB (L2 Advertisement)
   Assigns <ingress-ip> to ingress-nginx Service
        │
        ▼
   ingress-nginx controller
   Terminates TLS, routes by Host header
        │
        ├─ hello.example.com    → hello Service (default/hello:80)
        ├─ argocd.example.com   → argocd-server Service (argocd/argocd-server:443)
        ├─ grafana.example.com  → [planned] grafana Service
        ├─ prometheus.example.com → [planned] prometheus Service
        └─ longhorn.example.com → [planned] longhorn-frontend Service
```

## IP Allocation

| Range | Purpose |
|-------|---------|
| `<node-ips>` (4 addresses) | Node IPs (physical network) |
| `<metallb-pool>` (11 IPs) | MetalLB LoadBalancer pool |
| 192.168.0.0/16 | Pod network (Calico) — Kubernetes default |
| 10.96.0.0/12 | Service ClusterIP range — Kubernetes default |

Currently only the first MetalLB IP is allocated (to ingress-nginx). 10 IPs remain available for additional LoadBalancer services.

> **Note:** Actual IP values are kept out of version control. See Claude memory or run `kubectl get nodes -o wide` and `kubectl get svc -n ingress-nginx` for live values.

## DNS Setup

All `*.example.com` subdomains are managed through Cloudflare. For the cluster to be reachable:

1. Cloudflare DNS must have a wildcard A record pointing to `<ingress-ip>`
2. The router/network must route `<ingress-ip>` traffic to the cluster's LAN
3. MetalLB advertises `<ingress-ip>` via ARP on the local network

**Known issue:** The local router has DNS rebinding protection that drops DNS responses containing private IPs. See [discussion log](discussion-log.md) for workarounds.

## TLS Certificates

cert-manager automatically provisions Let's Encrypt certificates using the Cloudflare DNS-01 challenge.

**How it works:**
1. An Ingress resource with annotation `cert-manager.io/cluster-issuer: letsencrypt-prod` triggers cert-manager
2. cert-manager creates a Certificate resource
3. cert-manager uses the Cloudflare API token (stored in a Secret) to create a DNS TXT record for validation
4. Let's Encrypt verifies the TXT record and issues the certificate
5. The certificate is stored in a Kubernetes Secret referenced by the Ingress

**Secrets required:**
- Cloudflare API token Secret (namespace where cert is issued) — must have Zone:DNS:Edit permissions
- Each Ingress creates its own TLS secret (e.g., `hello-tls`, `grafana-tls`)
