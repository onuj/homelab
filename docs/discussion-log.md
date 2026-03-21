# Discussion Log

Running log of decisions, troubleshooting sessions, and important discussions. Newest entries first.

---

## 2026-03-21 — ArgoCD Installed & Repo Restructured for GitOps

**Context:** First step of the professionalization roadmap — setting up GitOps.

**What was done:**
1. Initialized git repo, set remote to https://github.com/onuj/homelab.git (branch: main)
2. Restructured repo from flat `certs/`, `longhorn/`, `monitoring/` into GitOps layout:
   - `apps/` — ArgoCD Application definitions + app manifests
   - `infrastructure/` — Cluster infra (argocd, cert-manager, metallb, longhorn, monitoring)
   - `docs/` — Knowledge base
3. Installed ArgoCD v2 (stable) into `argocd` namespace — all 7 pods running
4. Created ArgoCD ingress at argocd.example.com (nginx class, TLS via cert-manager)
5. Created ArgoCD Application manifest for the hello app (`apps/hello.yaml`) with automated sync + self-heal
6. Added `.gitignore` for secrets and editor files

### Troubleshooting: ArgoCD Installation Errors

The install required three attempts due to two distinct issues.

**Attempt 1 — Client-side apply (failed on CRDs):**
```bash
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
```
Most resources created fine, but one CRD failed:
```
The CustomResourceDefinition "applicationsets.argoproj.io" is invalid:
metadata.annotations: Too long: may not be more than 262144 bytes
```
**Root cause:** Standard `kubectl apply` (client-side) stores the entire previous manifest in an annotation called `kubectl.kubernetes.io/last-applied-configuration` on the object itself. ArgoCD's ApplicationSet CRD contains a massive OpenAPI validation schema, and when serialized into this annotation it exceeded Kubernetes' 256 KB annotation size limit. This is a known issue with any project shipping large CRDs (ArgoCD, Istio, Crossplane, etc.).

**Attempt 2 — Server-side apply (failed on field conflicts):**
```bash
kubectl apply -n argocd -f <url> --server-side
```
Server-side apply avoids the annotation problem entirely — it tracks field ownership via the API server's managed fields metadata instead of annotations. However, it hit a different error:
```
Apply failed with 1 conflict: conflict with "kubectl-client-side-apply"
using networking.k8s.io/v1: .spec.ingress
```
**Root cause:** Attempt 1 had already created several resources (NetworkPolicies, etc.) using client-side apply, which registered `kubectl-client-side-apply` as the **field manager** for those objects. When server-side apply tried to manage those same fields, Kubernetes detected a field ownership conflict — two different managers claiming the same fields. Server-side apply is conservative by default and refuses to overwrite another manager's fields to prevent accidental data loss.

**Attempt 3 — Server-side apply with force-conflicts (success):**
```bash
kubectl apply -n argocd -f <url> --server-side --force-conflicts
```
`--force-conflicts` tells the API server to forcibly transfer field ownership from the previous manager (`kubectl-client-side-apply`) to the new one (`kubectl` server-side). All resources applied cleanly. All 7 pods came up Running.

### Lessons Learned

1. **Always use `--server-side` for large CRDs.** Any CRD with a large OpenAPI schema will exceed the 256 KB annotation limit with client-side apply. This includes ArgoCD, Istio, Crossplane, and cert-manager (in some versions).
2. **Mixing client-side and server-side apply causes field conflicts.** If you've already done a client-side apply, the first server-side apply needs `--force-conflicts` to take over field ownership. Subsequent server-side applies work cleanly.
3. **Recommended install command for ArgoCD going forward:**
   ```bash
   kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml \
     --server-side --force-conflicts
   ```

**ArgoCD access:**
- URL: https://argocd.example.com
- Username: admin
- Password: stored in `argocd-initial-admin-secret` (retrieve with kubectl)

**Still needed:**
- Push repo to GitHub (need SSH or gh CLI auth set up first)
- Point DNS for argocd.example.com to 192.0.2.50 in Cloudflare
- Once repo is pushed, apply `apps/hello.yaml` so ArgoCD starts managing the hello app

---

## 2026-03-21 — Professionalization Roadmap & GitOps Strategy

**Context:** User wants to professionalize the homelab for interview showcase and to become SME in GitOps, Zarf, and ArgoCD — replicating real deployment engineer workflows.

**Agreed roadmap (in order):**
1. Push repo to GitHub, install ArgoCD, restructure repo for GitOps (apps/, base/, overlays/)
2. Fix manifest discrepancies (Traefik→nginx, issuer name) as proper GitOps commits
3. Add Sealed Secrets or SOPS so secrets can live in Git
4. Deploy Longhorn via ArgoCD
5. Deploy monitoring stack via ArgoCD
6. Create Zarf packages for air-gap deployment capability
7. Add GitHub Actions CI (linting, validation, policy checks)
8. Harden security (network policies, RBAC, etc.)

**Key principle:** Nothing gets applied to the cluster manually. Every change flows through Git → ArgoCD.

**Interview showcase points:** GitOps-managed cluster, disaster recovery from Git, Zarf air-gap packaging, observability, security posture, documentation.

---

## 2026-03-21 — Initial Cluster Documentation

**Context:** First comprehensive audit of the cluster state.

**Key findings:**
- Cluster is a 4-node Turing Pi running Kubernetes v1.32.11 on Debian 13 / DietPi (ARM64)
- Core infrastructure is solid: Calico CNI, MetalLB, ingress-nginx, cert-manager all running
- A "hello" test app validates the full ingress + TLS pipeline at hello.example.com
- Longhorn storage and the Prometheus monitoring stack have manifests prepared but are NOT yet deployed

**Discrepancies found between repo manifests and live cluster:**
1. Repo manifests reference Traefik ingress class, but the cluster runs ingress-nginx
2. ClusterIssuer is named `letsencrypt-prod` in the cluster but `letsencrypt-cloudflare` in repo manifests
3. A wildcard cert manifest exists but isn't applied — individual per-service certs are used instead

**Decisions:**
- These discrepancies should be fixed before deploying Longhorn or the monitoring stack
- Longhorn should be deployed before the monitoring stack (monitoring needs PVs)
- metrics-server should be installed for `kubectl top` support

---
