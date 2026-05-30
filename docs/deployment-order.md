# Deployment Order & Roadmap

> Last verified: 2026-05-30.

## What's done (verified)

Run these to confirm:
```bash
kubectl get nodes
kubectl get pods -A
kubectl get applications -n argocd
kubectl get storageclass
kubectl get clusterissuer
kubectl get sealedsecret -A
```

1. Kubernetes v1.32.11 cluster — 4-node kubeadm on Turing Pi (tpi-node01 control plane, tpi-node02–04 workers)
2. Calico CNI
3. MetalLB L2 (11-IP pool)
4. ingress-nginx (first MetalLB IP)
5. cert-manager + Let's Encrypt (DNS-01 via Cloudflare) — ClusterIssuer `letsencrypt-prod`
6. ArgoCD (app-of-apps pattern via `apps/root.yaml`)
7. Sealed Secrets controller v0.36.1 + `kubeseal` v0.36.1
8. local-path-provisioner (default StorageClass)
9. kube-prometheus-stack (chart 86.1.0) — Grafana, Prometheus, Alertmanager, node-exporter, kube-state-metrics; deployed 2026-05-30 via ArgoCD multi-source Application
10. DNS resolution: Pi nodes use Cloudflare (1.1.1.1); Windows uses hosts file

## Active issues to fix first

_(no open issues — see `troubleshooting.md` "Currently open issues" for the live list.)_

**Resolved 2026-05-30:**
- ~~Recurring `argocd-repo-server` `copyutil` CrashLoop~~ — deleted the pod again; Deployment created a fresh one with a clean EmptyDir. Second occurrence in five weeks — see `troubleshooting.md` for the chronic-pattern note.
- ~~Monitoring stack not deployed~~ — kube-prometheus-stack 86.1.0 now Synced + Healthy. Three Ingresses, three certs Ready, three PVCs Bound.
- ~~`infrastructure/monitoring/prom-stack-values.yaml` referenced `traefik` / `letsencrypt-cloudflare`~~ — rewritten 2026-05-30 to use `nginx` / `letsencrypt-prod`, ARM-tuned sizing, Grafana admin via SealedSecret.

**Resolved 2026-04-27:**
- ~~`hello-tls` certificate is not Ready~~ — commit `9f8b570`. (The hello app itself was later retired 2026-05-30.)
- ~~`argocd-repo-server` pod stuck in `Unknown`~~ — pod-delete fix worked; recurred 2026-05-26, see above.
- ~~`cloudflare-api-token-secret` SealedSecret/Secret drift~~ — commit `814bad5`.
- ~~Sealing key backup stale~~ — re-exported to `/home/dietpi/backups/sealed-secrets-keys-20260427.yaml`. User still owes the off-cluster copy.
- ~~`infrastructure/cert-manager/clusterissuer.yaml` placeholder/wrong name~~ — commit `de50e53`.

## What's next (recommended order)

### Step 1: Install metrics-server
- [ ] Apply the upstream manifest (`https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml`) — patch with `--kubelet-insecure-tls` if certs are self-signed
- [ ] Verify `kubectl top nodes` works
- [ ] Now that Grafana is up, the Kubernetes resource dashboards can use these metrics for short-window views

### Step 2: Add `resources-finalizer.argocd.argoproj.io` to existing Applications
- [ ] Patch `apps/local-path-provisioner.yaml` and `apps/monitoring.yaml` to add the finalizer in `metadata.finalizers`
- [ ] Verifies that future deletions cascade-clean child resources (lesson from the 2026-05-30 blog/hello cleanup)

### Step 3: Deploy Longhorn
- [ ] Confirm `open-iscsi` on every node (already on tpi-node01)
- [ ] Install Longhorn via Helm chart (preferably via ArgoCD Application matching the multi-source pattern used for monitoring)
- [ ] Reconcile `infrastructure/longhorn/longhorn-ingress.yaml` to `nginx` / `letsencrypt-prod` before applying
- [ ] Verify `longhorn` StorageClass appears
- [ ] Set up MinIO backup target
- [ ] Apply `infrastructure/longhorn/backup-schedule.yaml`
- [ ] Test backup + restore with the sample manifests
- [ ] Migrate the monitoring PVCs from `local-path` to `longhorn` so Prometheus history survives node loss

### Step 4: Harden monitoring
- [ ] Configure Alertmanager routes (where do alerts go — email? Slack? a webhook?)
- [ ] Add custom PrometheusRules (homelab-specific — node disk pressure, ingress 5xx rate, cert expiry near zero)
- [ ] Consider re-enabling control-plane scrape jobs by patching kubeadm static pod manifests to bind on `0.0.0.0` (`kubeEtcd`, `kubeControllerManager`, `kubeScheduler`, `kubeProxy` currently disabled — see `monitoring.md`)

### Step 5: Zarf packaging
- [ ] Build a Zarf package bundling the full stack
- [ ] Test deploy from package to a clean cluster

### Step 6: CI/CD
- [ ] GitHub Actions: yamllint + `kubeval`/`kubeconform` validation
- [ ] Policy checks (Kyverno or OPA/Gatekeeper)

### Step 7: Future considerations
- [ ] Add OAuth or SSO to exposed UIs (Longhorn, Grafana) — Grafana supports GitHub OAuth out of the box
- [ ] etcd backup strategy (e.g., cron + offsite copy of `etcdctl snapshot save`)
- [ ] Decide wildcard cert vs per-service certs
- [ ] Replace Windows hosts-file workaround with local DNS (Pi-hole/CoreDNS) or fix DNS at the router
- [ ] If `argocd-repo-server` CrashLoop recurs a third time, treat as chronic — pin to a stable node or patch the chart's init container args
