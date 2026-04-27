# Networking Architecture

> Last verified: 2026-04-27. All claims include a `kubectl` command — run it to confirm.

## Traffic Flow

```
Internet / LAN Client
        │
        ▼
   DNS (Cloudflare)
   *.example.com  →  <ingress-ip>      [Cloudflare A record]
        │
        ▼
   MetalLB (L2 Advertisement)
   Assigns <ingress-ip> to ingress-nginx Service via ARP
        │
        ▼
   ingress-nginx controller
   Terminates TLS, routes by Host header
        │
        ├─ argocd.example.com   →  argocd/argocd-server:443
        ├─ blog.example.com     →  blog/blog:80           (LAN-only ACL)
        ├─ hello.example.com    →  default/hello:80
        ├─ grafana.example.com      [planned]
        ├─ prometheus.example.com   [planned]
        └─ longhorn.example.com     [planned]
```

**Verify the routing live:**
```bash
kubectl get ingress -A
kubectl get svc -n ingress-nginx ingress-nginx-controller
```

## IP Allocation

| Range | Purpose | Verify |
|-------|---------|--------|
| Node IPs (4 addresses) | Physical network — see `.env.local` | `kubectl get nodes -o wide` |
| MetalLB pool (11 IPs) | LoadBalancer assignments | `kubectl get ipaddresspool -n metallb-system -o yaml` |
| 192.168.0.0/16 | Pod network (Calico) | `kubectl get pods -A -o wide \| awk '{print $7}' \| sort -u` |
| 10.96.0.0/12 | Service ClusterIP range | `kubectl get svc -A -o wide` |

> **Note:** Real IP values are not committed. Run the verify commands or check `.env.local`.

Currently only the first MetalLB IP is allocated (to `ingress-nginx-controller`). 10 IPs remain.

**Confirm pool consumption:**
```bash
kubectl get svc -A -o wide | grep LoadBalancer
```

## DNS Setup

For `*.example.com` to resolve correctly:

1. Cloudflare DNS has a wildcard A record `*.example.com → <ingress-ip>`.
2. The router routes `<ingress-ip>` traffic to the cluster's LAN.
3. MetalLB advertises `<ingress-ip>` via ARP.

**Verify each step:**
```bash
# 1. Confirm Cloudflare returns the right answer (bypasses your router)
dig +short argocd.example.com @1.1.1.1

# 2. Confirm reachability from a Pi node
curl -I --resolve argocd.example.com:443:<ingress-ip> https://argocd.example.com

# 3. Confirm MetalLB owns the IP
kubectl get svc -n ingress-nginx ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].ip}'
```

**Known issue:** Many consumer routers (ISP's included) drop DNS responses pointing to RFC1918 addresses (DNS rebinding protection). Workarounds in [troubleshooting.md](troubleshooting.md#dns-rebinding).

## TLS Certificates

cert-manager provisions Let's Encrypt certs via the Cloudflare DNS-01 challenge.

**Pipeline:**
1. An Ingress carries the annotation `cert-manager.io/cluster-issuer: letsencrypt-prod`.
2. cert-manager creates a `Certificate` resource referencing the issuer.
3. cert-manager uses the Cloudflare API token Secret (`cert-manager/cloudflare-api-token-secret`) to write a `_acme-challenge` TXT record.
4. Let's Encrypt validates the TXT record and issues the cert.
5. The cert is stored in the Secret named in `Ingress.spec.tls[0].secretName` (e.g., `argocd-tls`).

**Verify the full pipeline for an Ingress:**
```bash
NS=argocd; ING=argocd-server-ingress; CERT=argocd-tls
kubectl get ingress -n $NS $ING -o jsonpath='{.metadata.annotations.cert-manager\.io/cluster-issuer}{"\n"}'
kubectl get certificate -n $NS $CERT
kubectl describe certificate -n $NS $CERT | tail -20
kubectl get secret -n $NS $CERT -o jsonpath='{.type}{"\n"}'   # Expected: kubernetes.io/tls
```

**Required Secrets:**
- `cert-manager/cloudflare-api-token-secret` (key: `api-token`, scope: `Zone:DNS:Edit` for example.com)
- One TLS Secret per Ingress (e.g., `hello-tls`, `argocd-tls`) — auto-managed by cert-manager.
