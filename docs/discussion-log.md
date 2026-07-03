# Discussion Log

Running log of decisions, troubleshooting sessions, and important discussions. Newest entries first.

---

## 2026-07-03 — Root-cause fix for the chronic argocd-repo-server CrashLoop

While fixing the Grafana 503 (below), the sync was blocked by the **third** occurrence of the `argocd-repo-server` `/bin/ln: Already exists` CrashLoop. Prior fixes (2026-04-27, 2026-05-30) were pod deletes — band-aids. This time we fixed it at the root.

**Root cause:** The `copyutil` init container runs:
```sh
/bin/cp --update=none /usr/local/bin/argocd /var/run/argocd/argocd && \
/bin/ln -s   /var/run/argocd/argocd /var/run/argocd/argocd-cmp-server
```
`cp --update=none` is idempotent, but `ln -s` (no `-f`) is not. The symlink lives on the `var-files` **emptyDir**, which persists across *container* restarts (emptyDir is tied to pod, not container, lifetime). When a kubelet hiccup restarts the init container in place — without recreating the pod — the symlink already exists and `ln -s` fails with `File exists`, wedging the pod in CrashLoopBackOff. A wedged repo-server silently stalls *every* Application (`sync=Unknown`), which is why nothing deploys until the pod is manually deleted.

**Why manual patching is safe here:** ArgoCD core is **not** GitOps-managed (no `argocd` Application; the deployment carries `kubectl.kubernetes.io/last-applied-configuration` — it was bootstrapped imperatively from upstream `install.yaml`). So a live patch has no self-heal fighting it — but it also isn't captured in Git and would be lost on the next upgrade.

**Fix (two parts):**
1. **Live:** `kubectl patch` the deployment, `ln -s` → `ln -sf`. Verified idempotent in isolation (old command fails `File exists` on 2nd run; `-sf` succeeds). New pod rolled out healthy — and landed back on tpi-node03 (the flaky node) proving it survives there now.
2. **In Git:** new pinned kustomize overlay `infrastructure/argocd/install/` — upstream `install.yaml` @ v3.3.4 as base + the `ln -sf` patch, so the install is reproducible (`kubectl apply -k infrastructure/argocd/install/`) and the fix survives upgrades. Rendered/validated with `kubectl kustomize` (no live apply of the full stack).

`docs/troubleshooting.md` updated: the "ArgoCD repo-server stuck" entry is marked RESOLVED (root-cause), pod-delete steps kept only as an emergency unblock.

---

## 2026-07-03 — Grafana 503 at the ingress: init-chown-data CrashLoopBackOff

**Symptom:** `https://grafana.example.com` returned `503 Service Temporarily Unavailable` (nginx). Prometheus and Alertmanager were fine.

**Diagnosis chain (nginx 503 → no endpoints → crashing pod → failing init container):**

```bash
$ kubectl get pods -n monitoring -l app.kubernetes.io/name=grafana
kps-grafana-...   0/3   Init:CrashLoopBackOff   3053 (…)   14d

$ kubectl get endpoints kps-grafana -n monitoring   # empty → nginx has nothing to route to → 503

$ kubectl logs -n monitoring <pod> -c init-chown-data
chown: /var/lib/grafana/pdf: Permission denied
chown: /var/lib/grafana/png: Permission denied
chown: /var/lib/grafana/csv: Permission denied
```

**Root cause:** The Grafana chart's `init-chown-data` container runs `chown -R 472:472 /var/lib/grafana` as uid 0 with `capabilities: {drop: [ALL], add: [CHOWN]}` — **no `CAP_DAC_OVERRIDE`**. Without that cap, uid 0 does *not* bypass file permission bits. Grafana's PDF/PNG/CSV export dirs (`csv/pdf/png`) are created mode `0700` owned by `472`, so the recursive chown can't descend into them → `EPERM` → init fails forever.

**Why it appeared 14 days in:** First boot the volume was empty → `chown -R` succeeded → Grafana started and created the `0700` export dirs. The pod recreated ~14 days ago; every `chown -R` since has tripped on those dirs (3053 restarts). The chart default pod `securityContext` already sets `fsGroup: 472`, which is what *actually* grants Grafana access to the PVC — so the chown init container was always redundant.

**Immediate unblock (manual, on tpi-node03's local-path volume):** a root debug pod with `DAC_OVERRIDE` confirmed the dirs were already `472:472`; `chmod 0755 csv pdf png` made them traversable, then deleted the stuck pod. Grafana came up 3/3, endpoint populated, ingress went `302 → /login` (200 on `/login`).

**Durable fix (GitOps):** `infrastructure/monitoring/prom-stack-values.yaml` → `grafana.initChownData.enabled: false`. `fsGroup: 472` already handles volume ownership, so disabling the redundant privileged chown removes the failure mode entirely across future restarts.

---

## 2026-05-30 — Deployed kube-prometheus-stack, retired hello + blog, fixed recurring repo-server CrashLoop

**Context:** First substantial change since the 2026-04-27 audit. Goal was to deploy the long-planned monitoring stack and clean up demo apps that were no longer needed.

### 1. Recurring `argocd-repo-server` CrashLoop (same pattern as 2026-04-27)

Before the user's `apps/monitoring.yaml` push could be picked up, every Application was stuck at `Sync Status: Unknown` for 4+ days. Same root cause as last time: `copyutil` init container in a `BackOff` loop with `/bin/ln: Already exists`, 1193 restarts since 2026-05-26. EmptyDir survives container restarts within the same pod → the symlink the init creates is still there the next time it runs.

```bash
$ kubectl -n argocd get pods -l app.kubernetes.io/name=argocd-repo-server
NAME                                 READY   STATUS    RESTARTS   AGE
argocd-repo-server-95686c97b-9cbmh   0/1     Unknown   1          33d

$ kubectl -n argocd logs argocd-repo-server-95686c97b-9cbmh -c copyutil
/bin/ln: Already exists

$ kubectl -n argocd get app root \
    -o jsonpath='{.status.conditions[?(@.type=="ComparisonError")].message}'
... transport: Error while dialing: dial tcp 10.105.147.8:8081: connect: connection refused
```

Fix: delete the pod. Deployment created a fresh one with a clean EmptyDir; `copyutil` ran once and succeeded. Replacement (`argocd-repo-server-95686c97b-42nms`) came up in ~10s and root reconciled within ~90s.

**Recurrence note:** this is the second time in five weeks. The trigger (initially a kubelet hiccup on tpi-node03) is not fully understood, but the failure mode is now a known recipe. Both troubleshooting.md and this log are updated; if it happens a third time, treat as a chronic issue and consider patching the chart or pinning repo-server to a non-flaky node.

### 2. Deployed kube-prometheus-stack via ArgoCD multi-source Application

Chart `prometheus-community/kube-prometheus-stack` 86.1.0. New files:

- `apps/monitoring.yaml` — ArgoCD Application with three sources:
  1. Helm chart from `prometheus-community/kube-prometheus-stack`
  2. `ref: values` pointing at this repo, exposed to source 1 as `$values`
  3. `path: infrastructure/monitoring/manifests` for the SealedSecret
- `infrastructure/monitoring/prom-stack-values.yaml` — rewritten from the 2026-03-21 draft. The original referenced `traefik` ingress class and `letsencrypt-cloudflare` issuer (both dead). Now uses `nginx` / `letsencrypt-prod`, ARM-tuned sizing, control-plane scrape jobs disabled (kubeadm binds those to 127.0.0.1 on Pi), LAN whitelist on Prom/Alertmanager, Grafana admin via `existingSecret`.
- `infrastructure/monitoring/manifests/grafana-admin-sealed.yaml` — SealedSecret with `admin-user` / `admin-password` keys. Plaintext password lives only in `.env.local` as `GRAFANA_ADMIN_PASSWORD`.

Sizing decisions (per-node: 4 CPUs / ~8 GiB allocatable RAM):

| Workload | CPU req | Memory req | Storage |
|----------|---------|------------|---------|
| Prometheus | 500m | 1 GiB | 20 Gi local-path PVC, 15-day retention |
| Grafana | 100m | 256 MiB | 5 Gi local-path PVC |
| Alertmanager | 50m | 64 MiB | 5 Gi local-path PVC |
| Prometheus Operator | 50m | 128 MiB | — |
| kube-state-metrics | 20m | 64 MiB | — |
| node-exporter × 4 | 80m | 128 MiB | — |
| **Total** | **~800m** | **~1.6 GiB** | **30 Gi** |

`serviceMonitorSelectorNilUsesHelmValues: false` (and the three sibling toggles) so Prometheus discovers `ServiceMonitor` / `PodMonitor` / `Probe` / `Rule` / `ScrapeConfig` resources cluster-wide regardless of labels. Cost: any noisy ServiceMonitor anywhere counts against scrape budget. Acceptable at homelab scale.

Pre-rendered with `helm template kps prometheus-community/kube-prometheus-stack --version 86.1.0 -n monitoring -f prom-stack-values.yaml` before pushing — 30 PrometheusRules, 28 ConfigMaps, 9 ServiceMonitors, 3 Ingresses, 1 Prometheus CR, 1 Alertmanager CR, 1 DaemonSet (node-exporter), 1 PVC. node-exporter's `tolerations: operator: Exists` covers the control-plane taint on tpi-node01.

Pushed at 06:30 UTC; full sync (CRDs first, then operators, then CRs) finished at 06:37 UTC. Three certs went `READY=True` within 90 s (DNS-01 via Cloudflare).

### 3. Retired hello and blog Applications

Both demo apps removed in commit `5602ef7` (`apps/{hello,blog}.yaml` and `apps/{hello,blog}/` directories deleted). User chose data-loss path — blog had a 5 Gi `ghost-content` PVC on local-path with `reclaimPolicy: Delete`; data on tpi-node02 is gone.

**Footgun discovered:** ArgoCD does NOT cascade-delete an Application's child resources by default. When root pruned the Application CRs, the live `Deployment`/`Service`/`Ingress`/`PVC` objects were orphaned. Manual cleanup required:

```bash
kubectl -n default delete deployment/hello service/hello ingress/hello secret/hello-tls
kubectl delete ns blog
```

The fix going forward: add the `resources-finalizer.argocd.argoproj.io` finalizer to future `Application` manifests. With that finalizer present, deleting the Application blocks until ArgoCD has pruned every tracked resource.

Also tripped on `kubectl delete` syntax: `kubectl delete deploy hello service hello ingress hello` is parsed as "delete deployments named `hello`, `service`, `hello`, `ingress`, `hello`" — it only deleted the first one. Correct forms:

```bash
kubectl delete deploy/hello svc/hello ingress/hello                  # kind/name pairs
kubectl delete deployment,service,ingress -l app=hello -n default    # comma-separated kinds + label selector
```

### Final state verified

```bash
$ kubectl get applications -n argocd
NAME                     SYNC STATUS   HEALTH STATUS
local-path-provisioner   Synced        Healthy
monitoring               Synced        Healthy
root                     Synced        Healthy

$ kubectl get ingress,certificate -A
NAMESPACE    INGRESS                                    HOSTS                       CERT
argocd       argocd-server-ingress                      argocd.example.com           argocd-tls (Ready)
monitoring   kps-grafana                                grafana.example.com          grafana-tls (Ready)
monitoring   kps-prometheus                             prometheus.example.com       prometheus-tls (Ready, LAN-only)
monitoring   kps-alertmanager                           alertmanager.example.com     alertmanager-tls (Ready, LAN-only)

$ kubectl get sealedsecret -A
NAMESPACE      NAME                          AGE
argocd         repo-homelab                  69d
cert-manager   cloudflare-api-token-secret   33d
monitoring     grafana-admin                 <fresh>

$ kubectl get pvc -A
NAMESPACE    NAME                                                               STATUS   CAPACITY
monitoring   alertmanager-kps-alertmanager-db-alertmanager-kps-alertmanager-0   Bound    5Gi
monitoring   kps-grafana                                                        Bound    5Gi
monitoring   prometheus-kps-prometheus-db-prometheus-kps-prometheus-0           Bound    20Gi
```

### Lessons captured back in docs

- Multi-source ArgoCD Applications are the right pattern for "external Helm chart + values in our repo + sidecar manifests". `ref: values` exposes a Git source as the `$values` token for the Helm source. Now documented in `docs/monitoring.md`.
- ArgoCD does not own the cascade-delete contract — you must opt in via the resources finalizer. Now in this entry and in troubleshooting.md.
- The `copyutil` CrashLoop pattern is chronic on this cluster. Recipe documented twice; needs a permanent fix on the third occurrence.

---

## 2026-04-27 — Closed remaining audit issues (sealing key backup, sealed-secret drift, clusterissuer manifest)

Continuing the same-day audit cleanup. Resolved the three lower-urgency items left after the hello-tls / repo-server recovery.

### 1. Sealing-key backup re-exported

Old backup `/home/dietpi/backups/sealed-secrets-key.yaml` (Mar 21) only held the original `sealed-secrets-keys9b8s`. Controller has rotated; new active key is `sealed-secrets-key7xlg7` (~6d old).

```bash
$ kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key
NAME                      TYPE                DATA   AGE
sealed-secrets-key7xlg7   kubernetes.io/tls   2      6d5h
sealed-secrets-keys9b8s   kubernetes.io/tls   2      36d

$ kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key -o yaml \
  > ~/backups/sealed-secrets-keys-$(date +%Y%m%d).yaml
$ chmod 600 ~/backups/sealed-secrets-keys-20260427.yaml
```

Round-trip validation (parse the file, decode each `tls.key`, run `openssl rsa -check -noout`):
- `sealed-secrets-key7xlg7`: `RSA key ok`
- `sealed-secrets-keys9b8s`: `RSA key ok`

Also locked down the older backup file (was 644, now 600).

**User action still needed:** copy `sealed-secrets-keys-20260427.yaml` to the Surface and to encrypted external storage. Pi-only backup is not disaster recovery.

### 2. cloudflare-api-token-secret drift resolved (commit 814bad5)

Approach: re-seal from the live value (rather than blindly applying the older Git manifest, whose ciphertext might be stale). This binds the new SealedSecret to the current active sealing key and proves end-to-end that the unwrapped Secret matches Git.

```bash
# Saved a sha256 hash of the live token (cf71938...).
# Piped the live value through kubectl create | kubeseal in one shot — token never on disk.
# First apply: controller refused with "Resource ... already exists and is not managed by SealedSecret".
# Discovered the footgun: managed: "true" annotation goes on the EXISTING SECRET, not the SealedSecret CR.

$ kubectl annotate secret cloudflare-api-token-secret -n cert-manager \
    sealedsecrets.bitnami.com/managed=true --overwrite
$ kubectl delete sealedsecret cloudflare-api-token-secret -n cert-manager
$ kubectl apply -f /tmp/cloudflare-api-token-sealed.yaml.new

# Verified after:
$ kubectl get sealedsecret cloudflare-api-token-secret -n cert-manager \
    -o jsonpath='{.status.conditions[0].type}={.status.conditions[0].status}'
Synced=True
$ kubectl get secret cloudflare-api-token-secret -n cert-manager \
    -o jsonpath='{.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}'
SealedSecret/cloudflare-api-token-secret
# Token sha256 unchanged: cf71938... → cert-manager keeps working.
```

Updated [troubleshooting.md](troubleshooting.md#sealed-secret-drift) to use the safer re-seal-from-live recipe and call out the annotation footgun.

### 3. cert-manager manifests reconciled to live (commit de50e53)

`infrastructure/cert-manager/clusterissuer.yaml`:
- Renamed `letsencrypt-cloudflare` → `letsencrypt-prod` (matches the only live ClusterIssuer).
- `privateKeySecretRef.name` → `letsencrypt-prod-account-key` (matches live).
- Email field switched from placeholder `your-email@example.com` to `${ACME_EMAIL}` so the manifest is appliable via `envsubst < clusterissuer.yaml | kubectl apply -f -` without leaking the address.
- Header comment documents the apply pattern.

`infrastructure/cert-manager/wildcard-cert.yaml`: `issuerRef.name` updated to `letsencrypt-prod` for consistency (this manifest is still not applied; reference only).

Verified the rendered template (using a `sed` substitution since `envsubst` isn't installed on the Pi) matches every field in the live `ClusterIssuer letsencrypt-prod` spec — only diffs were YAML field ordering and `kubectl.kubernetes.io/last-applied-configuration`.

### Final cluster snapshot

```bash
$ kubectl get applications -n argocd
NAME                     SYNC STATUS   HEALTH STATUS
blog                     Synced        Healthy
hello                    Synced        Healthy
local-path-provisioner   Synced        Healthy
root                     Synced        Healthy

$ kubectl get certificate -A
NAMESPACE   NAME         READY   SECRET       AGE
argocd      argocd-tls   True    argocd-tls   36d
blog        blog-tls     True    blog-tls     20d
default     hello-tls    True    hello-tls    80d

$ kubectl get sealedsecret -A
NAMESPACE      NAME                          AGE
argocd         repo-homelab                  36d
cert-manager   cloudflare-api-token-secret   <fresh>
```

### Lessons captured back in docs

- The `sealedsecrets.bitnami.com/managed: "true"` annotation lives on the **existing Secret**, not the SealedSecret CR. The controller silently retries 5× then gives up if the annotation is misplaced. Now in [sealed-secrets.md](sealed-secrets.md) common pitfalls and in the troubleshooting recipe.
- `envsubst` (from the `gettext-base` package) isn't installed on the Pi — needs `apt install gettext-base` if the user wants the `clusterissuer.yaml` template recipe to work. Otherwise a `sed` one-liner does the same job.
- `.env.local` line 28 (`ROUTER_NOTE=ISP router, ...`) has an unquoted comma that breaks `set -a; source .env.local`. Cosmetic; would be one to clean up if the user starts using envsubst more.

---

## 2026-04-27 — Fixed hello-tls IncorrectIssuer and recovered argocd-repo-server

**Context:** Acted on issues #1 and #2 from the audit earlier the same day.

### Sequence and evidence

1. Edited `apps/hello/ingress.yaml`: annotation `cert-manager.io/cluster-issuer` from `letsencrypt-cloudflare` → `letsencrypt-prod`. Committed (`9f8b570`) and pushed to `origin/main`.
2. Deleted the stuck repo-server pod:
   ```bash
   $ kubectl delete pod -n argocd -l app.kubernetes.io/name=argocd-repo-server
   pod "argocd-repo-server-95686c97b-8gmkt" deleted
   ```
   Replacement came up clean (0 restarts):
   ```bash
   $ kubectl get pods -n argocd -l app.kubernetes.io/name=argocd-repo-server
   NAME                                 READY   STATUS    RESTARTS   AGE
   argocd-repo-server-95686c97b-9cbmh   1/1     Running   0          23s
   ```
3. The hello Application's `automated.selfHeal=true` immediately picked up the new commit. The other apps still showed cached `Unknown` conditions, so I issued a hard refresh:
   ```bash
   for app in $(kubectl get application -n argocd -o name); do
     kubectl annotate $app -n argocd argocd.argoproj.io/refresh=hard --overwrite
   done
   ```
4. cert-manager observed the updated `Ingress.spec.tls[0].secretName` reference and reconciled the existing `Certificate` (`Observed Generation: 3`) without needing a manual delete — saved a renewal cycle.

### Final verified state

```bash
$ kubectl get applications -n argocd
NAME                     SYNC STATUS   HEALTH STATUS
blog                     Synced        Healthy
hello                    Synced        Healthy
local-path-provisioner   Synced        Healthy
root                     Synced        Healthy

$ kubectl get certificate -A
NAMESPACE   NAME         READY   SECRET       AGE
argocd      argocd-tls   True    argocd-tls   36d
blog        blog-tls     True    blog-tls     20d
default     hello-tls    True    hello-tls    80d

$ curl -sI --resolve hello.example.com:443:<ingress-ip> https://hello.example.com | head -1
HTTP/2 200
```

### Lessons

- **`selfHeal: true` made the rollout zero-touch** once Git was correct. After repo-server came back, hello reconciled within seconds.
- **`Application.status.conditions` is cached** — `argocd.argoproj.io/refresh=hard` is the only reliable way to clear stale `ComparisonError` conditions, regardless of what the live cluster looks like.
- **cert-manager auto-recovered without a manual cert delete.** When the source `Ingress` annotation changed, cert-manager updated the `Certificate` in place — the doc's recommendation to "delete the cert" turned out to be unnecessary in this scenario. Updated [troubleshooting.md](troubleshooting.md#hello-tls-incorrectissuer) accordingly.

---

## 2026-04-27 — Doc audit + evidence-based refresh

**Context:** Refined every doc so claims are anchored to `kubectl` commands, not assumptions. Added a Troubleshooting Playbook and a Sealed Secrets how-to. Audited live cluster state against the repo and logged the discrepancies as open issues.

**Live cluster snapshot taken (commands and key output):**
```bash
kubectl get nodes -o wide                          # 4 nodes, all Ready, v1.32.11
kubectl get pods -A                                # 1 unhealthy: argocd-repo-server-95686c97b-8gmkt (Unknown)
kubectl get applications -n argocd                 # blog/hello/local-path-provisioner/root all Sync=Unknown
kubectl get certificate -A                         # default/hello-tls Ready=False (IncorrectIssuer)
kubectl get clusterissuer                          # only letsencrypt-prod
kubectl get sealedsecret -A                        # only argocd/repo-homelab
kubectl get storageclass                           # local-path (default), no longhorn
kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key  # 2 keys (rotation)
```

**Open issues recorded (all in [troubleshooting.md](troubleshooting.md)):**
1. `default/hello-tls` certificate is failing — `apps/hello/ingress.yaml` references the non-existent ClusterIssuer `letsencrypt-cloudflare`. Fix: rename annotation to `letsencrypt-prod`.
2. `argocd-repo-server` pod stuck in `Unknown` for 6+ days — `copyutil` init container loops on `/bin/ln: Already exists`. This is why every Application shows `Sync Status: Unknown`. Fix: delete the pod so the Deployment recreates it.
3. `cloudflare-api-token-secret` SealedSecret manifest exists in Git but no `SealedSecret` resource exists in the cluster — only the unwrapped `Secret` does. Fix: delete the plain Secret and apply the manifest, or remove the manifest from Git.
4. Sealing-key backup at `/home/dietpi/backups/sealed-secrets-key.yaml` is stale — controller now has 2 keys; backup has 1. Fix: re-export with the label selector and copy off-cluster.
5. `infrastructure/cert-manager/clusterissuer.yaml` has placeholder email `your-email@example.com` and the wrong issuer name. Fix: rename to `letsencrypt-prod` and substitute `ACME_EMAIL` from `.env.local`.
6. `infrastructure/cert-manager/wildcard-cert.yaml` and Longhorn/monitoring manifests still reference `letsencrypt-cloudflare` / `traefik` from the pre-GitOps era.

**Docs added:**
- `docs/troubleshooting.md` — open issues, generic diagnostic procedure, every past incident with the command-output evidence that diagnosed it, plus a template for new entries.
- `docs/sealed-secrets.md` — concepts, trust model, pros/cons, comparison vs SOPS/Vault/External Secrets, every operational task (seal/update/rotate/restore) with verification commands.

**Docs rewritten (every claim now has a verify command):**
- `docs/README.md` — index updated with new docs, doc principle stated up front.
- `docs/cluster-overview.md` — hardware, version, network table, endpoints, all anchored to `kubectl`.
- `docs/components.md` — per-component verify commands, accurate active SealedSecrets, repo-vs-cluster discrepancy table linking to troubleshooting.
- `docs/networking.md` — verify commands for each step of the traffic-flow diagram and the TLS pipeline.
- `docs/storage.md` — actual current state (`local-path` default), Longhorn migration plan with prereq verifications.
- `docs/monitoring.md` — install command, prereq checks (incl. metrics-server absence), validation steps.
- `docs/secrets-reference.md` — accurate inventory with verify commands; SealedSecret drift flagged.
- `docs/deployment-order.md` — current open issues called out before next-step list.

**No live cluster changes were made during this audit** — read-only `kubectl get`/`describe` and file-only doc edits.

---

## 2026-03-21 — Sealed Secrets Setup

**Context:** The ArgoCD repo secret contained a plaintext SSH private key in a Kubernetes Secret. Kubernetes Secrets are base64-encoded (not encrypted) and anyone with RBAC access can decode them. Need to encrypt secrets so they're safe to commit to Git.

### What Was Done
1. Installed Sealed Secrets controller in `kube-system` namespace
2. Installed `kubeseal` CLI v0.36.1 for ARM64
3. Backed up the sealing key to `/home/dietpi/backups/sealed-secrets-key.yaml` (also needs to be copied to Windows Surface for disaster recovery)
4. Converted ArgoCD repo secret to a SealedSecret (encrypted, safe for Git)
5. Converted Cloudflare API token secret to a SealedSecret
6. Deleted the plaintext ArgoCD repo secret and replaced with SealedSecret — verified ArgoCD still syncs

### How Sealed Secrets Work
- The controller generates a public/private keypair on install
- `kubeseal` encrypts secrets using the **public** key — anyone can encrypt
- Only the controller's **private** key (in-cluster) can decrypt
- The encrypted `SealedSecret` CRD is safe to commit to Git
- The controller watches for SealedSecrets and decrypts them into regular Kubernetes Secrets

### Critical: Sealing Key Backup
If the sealing key is lost (cluster destroyed, etcd corrupted), all SealedSecrets become permanently undecryptable. Backups stored at:
1. `/home/dietpi/backups/sealed-secrets-key.yaml` (Pi filesystem)
2. Windows Surface (user to copy via SCP)

### kubeseal CLI Issue
Initial download attempt used a hardcoded version (`0.29.0`) in the URL which didn't exist. The `latest` redirect in GitHub doesn't work as expected for specific asset filenames. Fixed by querying the GitHub API for the actual latest release version (`v0.36.1`) and constructing the correct download URL.

---

## 2026-03-21 — ArgoCD Deploy Key & First GitOps Sync

**Context:** ArgoCD Application for hello app showed `SYNC STATUS: Unknown` with error: `authentication required: Repository not found`. The HTTPS URL couldn't access the private repo.

### Root Cause
ArgoCD runs as pods inside the cluster — it doesn't have access to the Pi's SSH keys or `gh` auth. It needs its own credentials. GitHub returns "Repository not found" for both missing and unauthorized repos (security practice — don't reveal repo existence).

### Fix Applied
1. Generated a dedicated Ed25519 SSH keypair for ArgoCD (`/tmp/argocd-deploy-key`)
2. Added the public key as a **GitHub deploy key** (read-only, scoped to this repo only)
3. Created a Kubernetes Secret in the `argocd` namespace containing the private key, labeled with `argocd.argoproj.io/secret-type=repository` so ArgoCD auto-discovers it
4. Changed the Application's `repoURL` from HTTPS to SSH (`git@github.com:...`)
5. Deleted temp key files from disk after Secret was created

### Key Concepts
- **Deploy keys** are SSH keys scoped to a single repo with read-only access (principle of least privilege)
- ArgoCD discovers repo credentials via Secrets with the label `argocd.argoproj.io/secret-type=repository`
- The URL in the Application must exactly match the URL in the repo Secret
- **Sync lifecycle observed:** Unknown → OutOfSync → Synced, Health: Healthy → Progressing → Healthy

### Result
ArgoCD synced successfully at commit `2badd10b`. The hello app (Deployment, Service, Ingress) is now fully managed by ArgoCD from Git. Any change pushed to `apps/hello/` in the repo will auto-sync to the cluster.

---

## 2026-03-21 — DNS Rebinding Issue & Resolution

**Context:** After deploying ArgoCD and its ingress, `argocd.example.com` wasn't resolving from the Pi or local devices despite a Cloudflare wildcard A record existing for `*.example.com` pointing to the ingress IP.

### The Problem

`nslookup argocd.example.com` returned "Can't find" — but `nslookup argocd.example.com 1.1.1.1` (querying Cloudflare directly) resolved correctly to the ingress IP. The issue was the **local router** (ISP router), not Cloudflare.

**Root cause: DNS rebinding protection.** Many consumer routers (including ISP's) silently drop DNS responses that contain private/RFC1918 IP addresses (like 192.168.x.x). This is a security feature to prevent malicious websites from using DNS to access devices on your local network. But it also breaks legitimate use cases like ours — an external DNS record intentionally pointing to a local IP.

### Fix Applied

**On Pi nodes (tpi-node01):** Changed DNS resolver from the router to Cloudflare directly.
- Updated `/etc/network/interfaces`: uncommented `dns-nameservers` and set to `1.1.1.1 8.8.8.8`
- Updated `/etc/resolv.conf` to use `1.1.1.1` and `8.8.8.8`
- **Note:** This only fixes tpi-node01. Other nodes would need the same change, or DNS should be fixed at the router/network level.

**On Windows Surface (local dev machine):** Added hosts file entries since the Windows machine also goes through the ISP router.
- Edited `C:\Windows\System32\drivers\etc\hosts`
- Added: `<ingress-ip> argocd.example.com hello.example.com grafana.example.com prometheus.example.com longhorn.example.com alertmanager.example.com`
- Hosts file entries must be updated manually when new subdomains are added.

### Alternative Solutions Not Yet Pursued
- **Disable DNS rebinding on router** — ISP routers are locked down, may not be possible
- **Run local DNS** (Pi-hole or CoreDNS) — best long-term solution, resolves for all devices on the network automatically
- **Change Windows DNS to Cloudflare** — would fix it globally but changes all DNS behavior on the machine

---

## 2026-03-21 — Git Auth Setup, GitHub Push & Troubleshooting

**Context:** Needed to authenticate with GitHub to push the restructured repo. Pi had no SSH client, no `gh` CLI, and no git identity configured.

### What Was Installed
- `openssh-client` — SSH key auth for git push/pull
- `gh` v2.46.0 — GitHub CLI for API operations (PRs, issues, CI)

### SSH Key Setup

Generated an **Ed25519** keypair (modern standard — shorter, faster, equally secure vs RSA):
```
~/.ssh/id_ed25519       # private key (never leaves the Pi)
~/.ssh/id_ed25519.pub   # public key (added to GitHub manually)
```
Created without a passphrase (`-N ""`) for convenience. Tradeoff: anyone with filesystem access can use the key. Acceptable for homelab; in corporate environments use a passphrase + `ssh-agent`.

**Issue: "Host key verification failed"**
First SSH connection to GitHub failed because the Pi had never connected before. SSH refuses unknown servers to prevent MITM attacks. Fixed by running `ssh-keyscan github.com >> ~/.ssh/known_hosts` to fetch and trust GitHub's public host fingerprints.

Switched git remote from HTTPS (`https://github.com/...`) to SSH (`git@github.com:...`) so git uses the SSH key automatically.

### GitHub CLI Auth

**Issue: No browser available for OAuth flow.** The Pi runs headless (no GUI), so `gh auth login`'s default browser-based OAuth didn't work. Used the token-based alternative instead:
1. Created a **Fine-grained Personal Access Token** on GitHub (via phone/other device)
2. Pasted it into `gh auth login` with "Paste an authentication token" option

**Issue: 403 on SSH key upload**
```
HTTP 403: Resource not accessible by personal access token
(https://api.github.com/user/keys?per_page=100)
```
After successful auth, `gh` tried to upload the SSH public key to GitHub and got a 403. Initially appeared to be a missing `admin:public_key` scope, but the token was a **Fine-grained PAT, not a Classic token**. Fine-grained tokens don't have the same broad scopes as Classic tokens — they use granular per-resource permissions. The "Git SSH keys" read/write permission would need to be explicitly enabled on the token for this to work. **Impact: none** — the SSH key was already added manually, and `gh` auth itself succeeded. Only the optional key upload failed.

**Note:** `gh` stored the token in plaintext at `~/.config/gh/hosts.yml` because DietPi has no system keyring. Warned at login: `Authentication credentials saved in plain text`. Fine for homelab.

### Git Identity

Git refused to commit without an identity. Set at **repo level** (not global):
- Name: `onuj`
- Email: GitHub noreply address (keeps real email private in commit history)

### The Push

Remote had one existing commit. Pulled with `--allow-unrelated-histories` to merge the two unrelated histories (local init + remote init), then committed 25 files (951 lines) and pushed successfully.

### Files Created on Disk

| File | Purpose |
|------|---------|
| `~/.ssh/id_ed25519` | Private SSH key |
| `~/.ssh/id_ed25519.pub` | Public SSH key (registered on GitHub) |
| `~/.ssh/known_hosts` | Trusted server fingerprints (GitHub) |
| `~/.config/gh/hosts.yml` | gh CLI token (plaintext, fine-grained PAT) |
| `.git/config` | Repo-level git identity + SSH remote URL |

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
- Point DNS for argocd.example.com to ingress IP in Cloudflare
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
