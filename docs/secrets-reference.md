# Secrets Reference

> Last updated: 2026-03-21

This document tracks Kubernetes Secrets required by cluster components. **No secret values are stored here — only names, locations, and purposes.**

## Active Secrets

| Secret Name | Namespace | Used By | Purpose |
|-------------|-----------|---------|---------|
| `cloudflare-api-token` | cert-manager (or issuer namespace) | cert-manager ClusterIssuer | Cloudflare API token for DNS-01 challenge |
| `letsencrypt-cloudflare-key` | cert-manager | cert-manager ClusterIssuer | ACME account private key |
| `hello-tls` | default | hello Ingress | TLS certificate for hello.example.com (auto-managed by cert-manager) |
| `argocd-tls` | argocd | ArgoCD Ingress | TLS certificate for argocd.example.com (auto-managed by cert-manager) |
| `argocd-initial-admin-secret` | argocd | ArgoCD server | Initial admin password (retrieve with kubectl, change after first login) |

## Secrets Needed for Future Deployments

| Secret Name | Namespace | Needed By | Purpose |
|-------------|-----------|-----------|---------|
| `grafana-tls` | monitoring | Grafana Ingress | TLS cert (auto-created by cert-manager) |
| `prometheus-tls` | monitoring | Prometheus Ingress | TLS cert (auto-created by cert-manager) |
| `alertmanager-tls` | monitoring | Alertmanager Ingress | TLS cert (auto-created by cert-manager) |
| `longhorn-tls` | longhorn-system | Longhorn Ingress | TLS cert (auto-created by cert-manager) |
| MinIO credentials | longhorn-system | Longhorn backup target | S3 access for backups |

## Notes
- TLS secrets (e.g., `hello-tls`) are automatically created and renewed by cert-manager. Do not manually create or edit them.
- The Cloudflare API token (`cloudflare-api-token`) must have **Zone:DNS:Edit** permissions for example.com.
- Grafana admin password is set in Helm values (default value — must be changed before deployment) — not stored as a separate Secret by default.
