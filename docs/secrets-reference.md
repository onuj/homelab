# Secrets Reference

> Last verified: 2026-04-27. **No secret values live here — only names, locations, and verification commands.**

For the full Sealed Secrets workflow (encrypt, apply, rotate, recover) see [sealed-secrets.md](sealed-secrets.md).

## How to list every secret in the cluster

```bash
# Plain Secrets (most are ServiceAccount tokens — those are managed by Kubernetes)
kubectl get secret -A

# SealedSecrets (the encrypted form that lives in Git)
kubectl get sealedsecret -A
```

## Active Secrets (verified live)

| Secret name | Namespace | Type | Used by | Purpose | Verify |
|-------------|-----------|------|---------|---------|--------|
| `cloudflare-api-token-secret` | cert-manager | Opaque | ClusterIssuer `letsencrypt-prod` | Cloudflare API token (Zone:DNS:Edit) for DNS-01 | `kubectl get secret cloudflare-api-token-secret -n cert-manager` |
| `letsencrypt-prod-account-key` | cert-manager | Opaque | ClusterIssuer `letsencrypt-prod` | ACME account private key (auto-managed by cert-manager) | `kubectl get secret letsencrypt-prod-account-key -n cert-manager` |
| `argocd-tls` | argocd | kubernetes.io/tls | argocd-server-ingress | TLS for argocd.example.com (auto-managed) | `kubectl get secret argocd-tls -n argocd` |
| `blog-tls` | blog | kubernetes.io/tls | blog Ingress | TLS for blog.example.com (auto-managed) | `kubectl get secret blog-tls -n blog` |
| `hello-tls` | default | kubernetes.io/tls | hello Ingress | TLS for hello.example.com — **renewal currently failing**, see [troubleshooting.md](troubleshooting.md#hello-tls-incorrectissuer) |
| `argocd-initial-admin-secret` | argocd | Opaque | argocd-server | Initial admin password — change after first login | `kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' \| base64 -d; echo` |
| `repo-homelab` | argocd | Opaque (label `argocd.argoproj.io/secret-type=repository`) | ArgoCD repo creds | SSH deploy key for the homelab repo | `kubectl get secret repo-homelab -n argocd` |
| `argocd-secret` | argocd | Opaque | argocd-server | Server signing keys (auto-managed) | `kubectl get secret argocd-secret -n argocd` |

## SealedSecrets in Git (source of truth)

```bash
kubectl get sealedsecret -A
```

| SealedSecret | Repo path | Live? |
|--------------|-----------|-------|
| `argocd/repo-homelab` | `infrastructure/argocd/repo-homelab-sealed.yaml` | Yes |
| `cert-manager/cloudflare-api-token-secret` | `infrastructure/cert-manager/cloudflare-api-token-sealed.yaml` | **No** — manifest exists in Git but the SealedSecret resource is not in the cluster (only the unwrapped `Secret` is). See [troubleshooting.md](troubleshooting.md#sealed-secret-drift). |

## Secrets needed for future deployments

| Secret | Namespace | Needed by | Purpose |
|--------|-----------|-----------|---------|
| `grafana-tls` | monitoring | Grafana Ingress | Auto-created by cert-manager once Ingress is applied |
| `prometheus-tls` | monitoring | Prometheus Ingress | Auto-created |
| `alertmanager-tls` | monitoring | Alertmanager Ingress | Auto-created |
| `longhorn-tls` | longhorn-system | Longhorn Ingress | Auto-created |
| MinIO credentials | longhorn-system | Longhorn backup target | S3 access — should be sealed |
| Grafana admin password | monitoring | Grafana | Currently in Helm values — should move to a sealed Secret before deploy |

## Notes
- TLS Secrets named `*-tls` are auto-managed by cert-manager. **Do not edit them directly** — edit the source Ingress or Certificate.
- The Cloudflare token must have `Zone:DNS:Edit` for `example.com` (verify in the Cloudflare dashboard, not from the Pi).
- Anything new that contains secret material **must** be sealed before being committed. See [sealed-secrets.md](sealed-secrets.md#how-to-seal-a-new-secret).
