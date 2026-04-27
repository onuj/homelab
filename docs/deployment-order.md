# Deployment Order & Roadmap

> Last verified: 2026-04-27.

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
9. Hello test app
10. Ghost blog (LAN-only, 5 Gi PVC on local-path)
11. DNS resolution: Pi nodes use Cloudflare (1.1.1.1); Windows uses hosts file

## Active issues to fix first

_(no open issues from the 2026-04-27 audit — all five resolved that day.)_

**Resolved 2026-04-27:**
- ~~`hello-tls` certificate is not Ready~~ — commit `9f8b570` (issuer annotation `letsencrypt-cloudflare` → `letsencrypt-prod`).
- ~~`argocd-repo-server` pod stuck in `Unknown`~~ — deleted the stuck pod; replacement came up clean.
- ~~`cloudflare-api-token-secret` SealedSecret/Secret drift~~ — commit `814bad5`: re-sealed from live value, adopted existing Secret via `managed: "true"` annotation.
- ~~Sealing key backup stale~~ — re-exported both keys to `/home/dietpi/backups/sealed-secrets-keys-20260427.yaml` (chmod 600, both keys validated as `RSA key ok`). User still owes the off-cluster copy.
- ~~`infrastructure/cert-manager/clusterissuer.yaml` placeholder/wrong name~~ — commit `de50e53`: renamed to `letsencrypt-prod`, switched email to `${ACME_EMAIL}` template, fixed `privateKeySecretRef.name`. Wildcard-cert manifest aligned for consistency.

## What's next (recommended order)

### Step 1: Resolve manifest drift
- [ ] Fix all four issues above
- [ ] Reconcile `infrastructure/longhorn/longhorn-ingress.yaml` ingress class to `nginx` and issuer to `letsencrypt-prod`
- [ ] Reconcile `infrastructure/monitoring/prom-stack-values.yaml` ingress/issuer references
- [ ] Move Grafana admin password out of plaintext values into a sealed Secret

### Step 2: Install metrics-server
- [ ] Apply the upstream manifest (`https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml`) — patch with `--kubelet-insecure-tls` if certs are self-signed
- [ ] Verify `kubectl top nodes` works

### Step 3: Deploy Longhorn
- [ ] Confirm `open-iscsi` on every node (already on tpi-node01)
- [ ] Install Longhorn via Helm chart
- [ ] Apply `infrastructure/longhorn/longhorn-ingress.yaml`
- [ ] Verify `longhorn` StorageClass appears
- [ ] Set up MinIO backup target
- [ ] Apply `infrastructure/longhorn/backup-schedule.yaml`
- [ ] Test backup + restore with the sample manifests
- [ ] Plan migration of `blog/ghost-content` PVC from `local-path` to `longhorn`

### Step 4: Deploy monitoring stack
- [ ] `helm upgrade --install kube-prometheus-stack ... -f infrastructure/monitoring/prom-stack-values.yaml -n monitoring`
- [ ] Verify Grafana, Prometheus, Alertmanager pods + ingresses + certs
- [ ] Configure alert routes
- [ ] Add baseline dashboards

### Step 5: Zarf packaging
- [ ] Build a Zarf package bundling the full stack
- [ ] Test deploy from package to a clean cluster

### Step 6: CI/CD
- [ ] GitHub Actions: yamllint + `kubeval`/`kubeconform` validation
- [ ] Policy checks (Kyverno or OPA/Gatekeeper)

### Step 7: Future considerations
- [ ] Add basic auth or OAuth to exposed UIs (Longhorn, Grafana)
- [ ] etcd backup strategy (e.g., cron + offsite copy of `etcdctl snapshot save`)
- [ ] Decide wildcard cert vs per-service certs
- [ ] Replace Windows hosts-file workaround with local DNS (Pi-hole/CoreDNS) or fix DNS at the router
