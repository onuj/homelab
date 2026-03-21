# Networking Architecture

> Last updated: 2026-03-21

## Traffic Flow

```
Internet / LAN Client
        │
        ▼
   DNS (Cloudflare)
   *.example.com → 192.0.2.50
        │
        ▼
   MetalLB (L2 Advertisement)
   Assigns 192.0.2.50 to ingress-nginx Service
        │
        ▼
   ingress-nginx controller
   Terminates TLS, routes by Host header
        │
        ├─ hello.example.com    → hello Service (default/hello:80)
        ├─ grafana.example.com  → [planned] grafana Service
        ├─ prometheus.example.com → [planned] prometheus Service
        └─ longhorn.example.com → [planned] longhorn-frontend Service
```

## IP Allocation

| Range | Purpose |
|-------|---------|
| 192.0.2.217–221 | Node IPs (physical network) |
| 192.0.2.50–60 | MetalLB LoadBalancer pool (11 IPs) |
| 192.168.0.0/16 | Pod network (Calico) |
| 10.96.0.0/12 | Service ClusterIP range |

Currently only 192.0.2.50 is allocated (to ingress-nginx). 10 IPs remain available for additional LoadBalancer services.

## DNS Setup

All `*.example.com` subdomains are managed through Cloudflare. For the cluster to be reachable:

1. Cloudflare DNS must have an A record (or wildcard) pointing to 192.0.2.50
2. The router/network must route 192.0.2.50 traffic to the cluster's LAN
3. MetalLB advertises 192.0.2.50 via ARP on the local network

## TLS Certificates

cert-manager automatically provisions Let's Encrypt certificates using the Cloudflare DNS-01 challenge.

**How it works:**
1. An Ingress resource with annotation `cert-manager.io/cluster-issuer: letsencrypt-prod` triggers cert-manager
2. cert-manager creates a Certificate resource
3. cert-manager uses the Cloudflare API token (stored in secret `cloudflare-api-token`) to create a DNS TXT record for validation
4. Let's Encrypt verifies the TXT record and issues the certificate
5. The certificate is stored in a Kubernetes Secret referenced by the Ingress

**Secrets required:**
- `cloudflare-api-token` (namespace where cert is issued) — Cloudflare API token with DNS edit permissions
- Each Ingress creates its own TLS secret (e.g., `hello-tls`, `grafana-tls`)
