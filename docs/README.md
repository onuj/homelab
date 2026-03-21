# Homelab Kubernetes Documentation

Knowledge base for the example.com Kubernetes cluster running on a 4-node Turing Pi (Raspberry Pi ARM64).

## Documents

| Document | Description |
|----------|-------------|
| [Cluster Overview](cluster-overview.md) | Hardware, Kubernetes version, networking summary, active endpoints |
| [Components](components.md) | All deployed and planned components with status and config details |
| [Networking](networking.md) | Traffic flow, IP allocation, DNS setup, TLS certificate pipeline |
| [Storage](storage.md) | Current state, Longhorn plans, backup strategy, storage budget |
| [Monitoring](monitoring.md) | Prometheus stack plans, resource impact, deployment steps |
| [Secrets Reference](secrets-reference.md) | All secrets needed by the cluster (names only, no values) |
| [Deployment Order](deployment-order.md) | What's done, what's next, and the recommended deployment sequence |
| [Discussion Log](discussion-log.md) | Running log of decisions, troubleshooting, and discussions |

## Quick Reference

- **Domain:** example.com
- **Cluster IP range:** 192.0.2.217–221 (nodes), 192.0.2.50–60 (MetalLB)
- **Kubernetes:** v1.32.11 via kubeadm
- **Ingress:** ingress-nginx on 192.0.2.50
- **GitOps:** ArgoCD at argocd.example.com (syncs from GitHub)
- **TLS:** cert-manager + Let's Encrypt + Cloudflare DNS-01
