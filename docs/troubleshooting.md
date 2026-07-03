# Troubleshooting Playbook

> **Operating principle: never assume. Always verify with a command and read the output.**
>
> This playbook is the entry point for *every* "something is broken" question. Past incidents are indexed below with the evidence that diagnosed them; current open issues are flagged at the top; the generic procedure works for problems we've never seen before.

## Table of contents

- [Currently open issues](#currently-open-issues) — verified 2026-05-30
- [Generic diagnostic procedure](#generic-diagnostic-procedure) — use this when no entry below matches
- [Past incidents](#past-incidents) — every solved problem with the command that proved it
  - [ArgoCD Application orphans on delete (no cascade-delete by default)](#argocd-app-orphans-on-delete)
  - [hello-tls IncorrectIssuer](#hello-tls-incorrectissuer)
  - [ArgoCD repo-server stuck in Unknown / apps OutOfSync=Unknown](#argocd-repo-server-stuck) — **root-cause fixed 2026-07-03 (`ln -sf`)**
  - [ArgoCD install fails on large CRDs](#argocd-install-large-crds)
  - [ArgoCD repository "not found" on first sync](#argocd-repo-not-found)
  - [Sealed Secret drift (manifest in Git but no resource in cluster)](#sealed-secret-drift)
  - [DNS rebinding blocks `*.example.com`](#dns-rebinding)
  - [Issuer name mismatch (`letsencrypt-cloudflare` vs `letsencrypt-prod`)](#issuer-name-mismatch)
  - [Git push: host key verification failed](#host-key-verification-failed)
  - [`gh auth login`: 403 on SSH key upload](#gh-auth-403)
  - [`kubeseal` download URL 404](#kubeseal-download-404)
- [How to add a new entry](#how-to-add-a-new-entry)

---

## Currently open issues

These are real, unfixed today. Verify each with the command shown — do not just trust the doc.

| Issue | Symptom | Verify | Fix link |
|-------|---------|--------|----------|
_(no open issues.)_

**Recently resolved (2026-07-03):**
- ~~`argocd-repo-server` CrashLoop — **root-cause fix**~~ — the chronic `/bin/ln: Already exists` recurred a third time. Fixed permanently by making the `copyutil` init container idempotent (`ln -s` → `ln -sf`), applied live and captured in Git at [`infrastructure/argocd/install/`](../infrastructure/argocd/install/). No more pod-delete band-aids. See the [ArgoCD repo-server stuck](#argocd-repo-server-stuck) entry.

**Recently resolved (2026-05-30):**
- ~~`argocd-repo-server` CrashLoop (recurrence)~~ — same `/bin/ln: Already exists` from 2026-04-27, returned 2026-05-26. Pod-delete fix worked again. _Superseded by the 2026-07-03 root-cause fix above._
- ~~Monitoring stack not deployed~~ — kube-prometheus-stack 86.1.0 deployed via ArgoCD; details in [discussion-log.md](discussion-log.md#2026-05-30--deployed-kube-prometheus-stack-retired-hello--blog-fixed-recurring-repo-server-crashloop).
- ~~Blog and hello orphan resources after Application prune~~ — discovered ArgoCD doesn't cascade-delete by default. New entry: [ArgoCD Application orphans on delete](#argocd-app-orphans-on-delete).

**Recently resolved (2026-04-27):**
- ~~`hello-tls` cert not Ready~~ — fixed by commit `9f8b570` (issuer annotation `letsencrypt-cloudflare` → `letsencrypt-prod`). _Hello app itself was later retired 2026-05-30._
- ~~ArgoCD apps `Sync Status: Unknown`~~ — fixed by deleting the stuck `argocd-repo-server` pod. _Same pattern recurred 2026-05-26._
- ~~`cloudflare-api-token-secret` SealedSecret missing in cluster~~ — fixed by commit `814bad5`.
- ~~Sealing-key backup is stale~~ — re-exported all keys to `/home/dietpi/backups/sealed-secrets-keys-20260427.yaml`. **User still needs to copy off-cluster.**
- ~~`infrastructure/cert-manager/clusterissuer.yaml` placeholder/wrong name~~ — fixed by commit `de50e53`.

---

## Generic diagnostic procedure

When a new problem comes in, work top-down. Skip any step only after running its command and reading the output.

### Step 1 — Capture the symptom precisely
- What URL / command was run?
- What was the exact response (HTTP code, kubectl error)?
- When did it last work?

### Step 2 — Cluster baseline
```bash
kubectl get nodes -o wide
kubectl get pods -A -o wide | grep -vE 'Running|Completed'   # only non-healthy
kubectl get events -A --sort-by=.lastTimestamp | tail -30
```
If a node is `NotReady` or has memory/disk pressure, fix that before anything else.

### Step 3 — Narrow to the failing object
```bash
NS=<namespace>; KIND=<deployment|statefulset|pod|certificate|ingress|...>; NAME=<name>
kubectl describe -n $NS $KIND $NAME | tail -40
kubectl get $KIND $NAME -n $NS -o yaml | yq '.status'   # if yq is available
kubectl logs -n $NS $NAME --all-containers --tail=100
kubectl logs -n $NS $NAME --all-containers --previous   # only if pod restarted
```
Read the `Events:` section *and* the `Conditions:` section. Most problems are one of those two.

### Step 4 — Network path (if it's a connectivity issue)
```bash
# DNS
dig +short <host>
dig +short <host> @1.1.1.1

# From inside the cluster
kubectl run -it --rm tmp --image=nicolaka/netshoot --restart=Never -- /bin/sh
# inside: curl -v <svc>.<ns>.svc.cluster.local

# Ingress path
kubectl get ingress -A
kubectl get svc -n ingress-nginx ingress-nginx-controller
curl -kI --resolve <host>:443:<ingress-ip> https://<host>
```

### Step 5 — TLS path (cert-manager)
```bash
kubectl get certificate -A
kubectl describe certificate <name> -n <ns>
kubectl get challenge,order -A
kubectl logs -n cert-manager -l app=cert-manager --tail=100
```

### Step 6 — GitOps path (ArgoCD)
```bash
kubectl get applications -n argocd
kubectl describe application <app> -n argocd | tail -40
kubectl get pods -n argocd
kubectl logs -n argocd deploy/argocd-repo-server --tail=100
kubectl logs -n argocd deploy/argocd-application-controller --tail=100   # statefulset alias works too
```

### Step 7 — Decide whether to fix in cluster vs in Git
- If the cluster diverges from Git (and Git is the intended source of truth): **fix in Git, push, let ArgoCD reconcile**. Do not edit live resources except for one-off recovery actions like deleting a stuck pod.
- If something must be done out-of-band, document the action in [discussion-log.md](discussion-log.md) the same day.

### Step 8 — Capture the resolution
- Add an entry to this file (see [how to add a new entry](#how-to-add-a-new-entry)) **with the verification command and its output**.
- Append a dated entry to [discussion-log.md](discussion-log.md).

---

## Past incidents

### ArgoCD app orphans on delete
**First seen:** 2026-05-30. **Resolved 2026-05-30** (manual cleanup; finalizer recommendation captured).

**Symptom**
After removing `apps/blog.yaml` and `apps/hello.yaml` from the repo and letting root prune the Applications, the underlying live resources (`Deployment`, `Service`, `Ingress`, `PVC`, `Secret`) stayed running. The Applications were gone from `kubectl get applications -n argocd`, but `kubectl get all,pvc,ingress -n <ns>` still showed everything.

**Evidence**
```bash
$ kubectl get applications -n argocd
NAME                     SYNC STATUS   HEALTH STATUS
local-path-provisioner   Synced        Healthy
monitoring               Synced        Healthy
root                     Synced        Healthy
# blog, hello — gone ✓

$ kubectl get deploy -n default
NAME    READY   UP-TO-DATE   AVAILABLE   AGE
hello   1/1     1            1           113d   # ← orphaned

$ kubectl get all,pvc -n blog
NAME                        READY   STATUS    RESTARTS   AGE
pod/blog-5c9bd5b496-58rmp   1/1     Running   0          2m50s   # ← orphaned
persistentvolumeclaim/ghost-content   Bound   ...   5Gi   ...    # ← orphaned, would leak storage
```

**Root cause**
ArgoCD's default Application deletion does **not** cascade to child resources. The Application CR is just metadata that points at a Git source and tracks rendered manifests — deleting it removes the tracker, but the resources it created stay (they're owned by their own controllers — the Deployment owns the ReplicaSet, etc., none of them ever reference the Application). To get cascade-on-delete behavior you have to opt in:

```yaml
metadata:
  finalizers:
    - resources-finalizer.argocd.argoproj.io
```

With that finalizer set, deleting the Application blocks until ArgoCD has pruned every tracked resource, then the finalizer releases. Without it, you're responsible for the cleanup.

**Fix (one-off cleanup)**
Use `kind/name` pairs to delete heterogeneous resources in one command (the bare-name form is a footgun — `kubectl delete deploy hello service hello ingress hello` is read as "delete deployments named `hello`, `service`, `hello`, `ingress`, `hello`"):

```bash
kubectl -n default delete deploy/hello svc/hello ingress/hello secret/hello-tls
# The hello-tls Certificate auto-deletes when the Ingress is gone (cert-manager owns it via ingress-shim).

# For the whole namespace including the PVC:
kubectl delete ns blog   # cascades everything in the ns
```

**Fix (going forward)**
Add the finalizer to every Application manifest in `apps/`. After committing the change, future Application removals from the repo will trigger a proper cascade prune. Verify on a test app first — once the finalizer is in place, force-deleting an Application requires `kubectl patch application <name> -n argocd -p '{"metadata":{"finalizers":null}}' --type=merge` first, which is good (it makes accidental deletes harder).

**Verify**
```bash
kubectl get all,pvc,ingress,secret -n <namespace>
# Should match what's currently in Git for that namespace, with no leftovers.
```

---

### hello-tls IncorrectIssuer
**First seen:** 2026-04-27 (during doc audit). **Resolved 2026-04-27** (commit `9f8b570`).

**Symptom**
```bash
$ kubectl get certificate -A
NAMESPACE   NAME         READY   SECRET       AGE
default     hello-tls    False   hello-tls    80d
```

**Evidence**
```bash
$ kubectl describe certificate hello-tls -n default | grep -A2 -E 'Issuer|Reason|Message'
  Issuer Ref:
    Group:      cert-manager.io
    Kind:       ClusterIssuer
    Name:       letsencrypt-cloudflare
  Reason:                      IncorrectIssuer
  Message:                     Issuing certificate as Secret was previously issued by "ClusterIssuer.cert-manager.io/letsencrypt-prod"

$ kubectl get clusterissuer
NAME               READY   AGE
letsencrypt-prod   True    80d
```

**Root cause**
`apps/hello/ingress.yaml` has the annotation `cert-manager.io/cluster-issuer: letsencrypt-cloudflare`, but the only `ClusterIssuer` in the cluster is `letsencrypt-prod`. cert-manager won't renew because the source-of-truth issuer name doesn't match.

**Fix**
1. Edit `apps/hello/ingress.yaml`, change `letsencrypt-cloudflare` → `letsencrypt-prod`.
2. Commit + push. ArgoCD reconciles (or `kubectl apply -f apps/hello/ingress.yaml` for an immediate fix).
3. Delete the stuck cert so cert-manager re-issues:
   ```bash
   kubectl delete certificate hello-tls -n default
   # The Ingress controller's annotation will recreate it.
   ```
4. Verify:
   ```bash
   kubectl get certificate hello-tls -n default
   # READY=True within ~2 minutes (DNS-01 propagation)
   ```

---

### ArgoCD repo-server stuck
**First seen:** 2026-04-20. **Resolved 2026-04-27** (deleted stuck pod; replacement came up clean).
**Recurred:** 2026-05-26. **Resolved again 2026-05-30** (same pod-delete fix; replacement clean in ~10 s).
**Recurred a third time & fixed at the root:** 2026-07-03.

> **RESOLVED (2026-07-03) — root-cause fix in place.** After a third occurrence,
> the `copyutil` init container was made idempotent: `ln -s` → `ln -sf`. Because
> the symlink lives on an emptyDir (survives *container* restarts), a kubelet
> hiccup that restarted the init in place hit an existing symlink and `ln -s`
> failed with `File exists`, wedging the pod. `ln -sf` replaces the symlink
> without error, so an in-place re-run now succeeds. The fix is applied live and
> pinned in Git at [`infrastructure/argocd/install/`](../infrastructure/argocd/install/)
> so it survives ArgoCD upgrades. The pod-delete steps below remain valid as an
> emergency unblock but should no longer be needed.

**Symptom**
```bash
$ kubectl get applications -n argocd
NAME                     SYNC STATUS   HEALTH STATUS
blog                     Unknown       Healthy
hello                    Unknown       Healthy
local-path-provisioner   Unknown       Healthy
root                     Unknown       Healthy
```

**Evidence**
```bash
$ kubectl get pods -n argocd -l app.kubernetes.io/name=argocd-repo-server
NAME                                 READY   STATUS    RESTARTS   AGE
argocd-repo-server-95686c97b-8gmkt   0/1     Unknown   1          19d

$ kubectl describe pod -n argocd argocd-repo-server-95686c97b-8gmkt | tail -5
Events:
  Type     Reason   Age                        From     Message
  Warning  BackOff  3m45s (x43551 over 6d13h)  kubelet  Back-off restarting failed container copyutil

$ kubectl logs -n argocd argocd-repo-server-95686c97b-8gmkt -c copyutil
/bin/ln: Already exists

# ArgoCD application controllers can't reach repo-server:
$ kubectl describe application root -n argocd | grep -i 'transport\|connection'
  Message: ... transport: Error while dialing: dial tcp 10.105.147.8:8081: connect: connection refused
```

**Root cause**
The `copyutil` init container is failing because a target file already exists from a previous run on the EmptyDir volume. The volume keeps state across restarts within the same pod, so the init keeps trying to recreate something that's already there. This usually happens after node pressure / partial eviction left the pod in `Unknown` status (kubelet lost contact).

**Fix**
```bash
# Force a clean recreation.
kubectl delete pod -n argocd -l app.kubernetes.io/name=argocd-repo-server
kubectl get pods -n argocd -l app.kubernetes.io/name=argocd-repo-server -w
# Wait until READY=1/1, STATUS=Running.

# Verify ArgoCD is back online:
kubectl get applications -n argocd
# Sync Status should transition Unknown → OutOfSync/Synced.
```

If the same `copyutil` error returns immediately, dump the pod spec — Bitnami/Argo upgrades occasionally change the init container args, and a stale Deployment can fight a new ConfigMap:
```bash
kubectl get deploy argocd-repo-server -n argocd -o yaml | grep -A20 initContainers
```

**Bonus (observed during 2026-04-27 recovery):** even after the new pod is Running, individual `Application` objects may still show `Sync Status: Unknown` for a few minutes because their `status.conditions` are cached. Force a re-evaluation:
```bash
for app in $(kubectl get application -n argocd -o name); do
  kubectl annotate $app -n argocd argocd.argoproj.io/refresh=hard --overwrite
done
```

---

### ArgoCD install large CRDs
**Date:** 2026-03-21.

**Symptom**
```
The CustomResourceDefinition "applicationsets.argoproj.io" is invalid:
metadata.annotations: Too long: may not be more than 262144 bytes
```

**Root cause**
Client-side `kubectl apply` stores the entire prior manifest in the `kubectl.kubernetes.io/last-applied-configuration` annotation. ArgoCD's ApplicationSet CRD has a huge OpenAPI schema that pushes the annotation past the 256 KB Kubernetes limit.

**Fix**
```bash
kubectl apply -n argocd \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml \
  --server-side --force-conflicts
```
Server-side apply uses managed-fields metadata (in `.metadata.managedFields`) instead of the size-limited annotation. `--force-conflicts` is needed *only* if a previous client-side apply already created the resources — otherwise it's not required.

**Generalization:** any operator with a large schema (Istio, Crossplane, some cert-manager versions) needs `--server-side` from the first apply.

---

### ArgoCD repo not found
**Date:** 2026-03-21.

**Symptom**
```
authentication required: Repository not found
```
ArgoCD Application shows `Sync Status: Unknown`.

**Root cause**
ArgoCD pods cannot use the host's SSH config. They need their own credentials in the `argocd` namespace. GitHub returns "Repository not found" for both missing and unauthorized repos (intentional — doesn't disclose private repo existence).

**Fix**
1. Create a dedicated Ed25519 keypair (no passphrase): `ssh-keygen -t ed25519 -N "" -f /tmp/argocd-deploy-key`.
2. Add the **public** key to GitHub as a deploy key on the homelab repo (read-only).
3. Create a Secret in the `argocd` namespace containing the private key:
   - Label: `argocd.argoproj.io/secret-type: repository`
   - Keys: `url`, `sshPrivateKey`, `type: git`
4. Set the Application's `spec.source.repoURL` to `git@github.com:onuj/homelab.git` (SSH form; must exactly match the URL in the Secret).
5. Delete `/tmp/argocd-deploy-key*` after the Secret is created.
6. Then seal the Secret as a SealedSecret so it can live in Git — see [sealed-secrets.md](sealed-secrets.md#how-to-seal-a-new-secret). The current state is already sealed at `infrastructure/argocd/repo-homelab-sealed.yaml`.

**Verify**
```bash
kubectl get applications -n argocd
# Sync Status should reach Synced; Health: Healthy.
```

---

### Sealed Secret drift
**First seen:** 2026-04-27. **Resolved 2026-04-27** (commit `814bad5`).

**Symptom**
A SealedSecret manifest is committed to Git, but `kubectl get sealedsecret -A` does not list it. The unwrapped `Secret` may or may not exist.

**Evidence (cloudflare-api-token-secret as the example)**
```bash
$ kubectl get sealedsecret -A
NAMESPACE   NAME           AGE
argocd      repo-homelab   36d
# (no row for cloudflare-api-token-secret)

$ kubectl get secret cloudflare-api-token-secret -n cert-manager
NAME                          TYPE     DATA   AGE
cloudflare-api-token-secret   Opaque   1      80d

$ kubectl get secret cloudflare-api-token-secret -n cert-manager -o jsonpath='{.metadata.ownerReferences}'
# (empty — not owned by a SealedSecret)

$ ls infrastructure/cert-manager/cloudflare-api-token-sealed.yaml
infrastructure/cert-manager/cloudflare-api-token-sealed.yaml
```

**Root cause**
The plain Secret was created out-of-band (during initial cert-manager bring-up) and the SealedSecret was generated later but never applied. ArgoCD does not currently include `infrastructure/` paths in any Application, so nothing drives this manifest into the cluster.

**Fix (recommended — re-seal from live, then adopt; what we actually did 2026-04-27)**

This avoids a downtime gap and verifies the live value is preserved exactly.

```bash
# 1. Save the current value's hash so we can prove the value never changed.
PRE=$(kubectl get secret cloudflare-api-token-secret -n cert-manager \
  -o jsonpath='{.data.api-token}' | sha256sum | awk '{print $1}')

# 2. Re-seal from the live Secret in one pipeline (token never touches disk).
TOKEN="$(kubectl get secret cloudflare-api-token-secret -n cert-manager \
  -o jsonpath='{.data.api-token}' | base64 -d)"
kubectl create secret generic cloudflare-api-token-secret \
    --namespace cert-manager \
    --from-literal=api-token="$TOKEN" \
    --dry-run=client -o yaml \
| kubeseal --controller-namespace=kube-system \
    --controller-name=sealed-secrets-controller \
    --format=yaml \
> /tmp/sealed.yaml
unset TOKEN

# 3. Add the managed annotation on the EXISTING Secret so the controller can adopt it.
kubectl annotate secret cloudflare-api-token-secret -n cert-manager \
  sealedsecrets.bitnami.com/managed=true --overwrite

# 4. Apply the SealedSecret. (If a previous SealedSecret with the same name
#    already exists in a failed state, delete it first so this applies cleanly.)
kubectl apply -f /tmp/sealed.yaml

# 5. Verify ownership and that the value is unchanged.
kubectl get sealedsecret cloudflare-api-token-secret -n cert-manager \
  -o jsonpath='{.status.conditions[0].type}={.status.conditions[0].status}{"\n"}'
# Expected: Synced=True

kubectl get secret cloudflare-api-token-secret -n cert-manager \
  -o jsonpath='{.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}{"\n"}'
# Expected: SealedSecret/cloudflare-api-token-secret

POST=$(kubectl get secret cloudflare-api-token-secret -n cert-manager \
  -o jsonpath='{.data.api-token}' | sha256sum | awk '{print $1}')
[ "$PRE" = "$POST" ] && echo "Value unchanged ✓"
```

**Footgun:** the `sealedsecrets.bitnami.com/managed: "true"` annotation must be on the **existing Secret**, not on the SealedSecret CR. Putting it on the SealedSecret will not allow adoption — the controller will retry until it gives up with `failed update: Resource ... already exists and is not managed by SealedSecret`.

After fixing, also consider adding `infrastructure/` to an ArgoCD Application path so future drift triggers a sync alert.

---

### DNS rebinding
**Date:** 2026-03-21.

**Symptom**
```bash
$ nslookup argocd.example.com
*** Can't find argocd.example.com: No answer

$ nslookup argocd.example.com 1.1.1.1
Name:   argocd.example.com
Address: <ingress-ip>      # works!
```

**Root cause**
Many consumer routers (including ISP's) implement DNS rebinding protection that drops responses containing RFC1918 addresses. Cloudflare correctly returns the ingress IP; the router silently strips it.

**Fix**

On Pi nodes — switch to Cloudflare directly:
```bash
# /etc/network/interfaces
#   uncomment dns-nameservers and set 1.1.1.1 8.8.8.8

# /etc/resolv.conf
#   set nameserver 1.1.1.1 / nameserver 8.8.8.8
```
Apply per-node. Currently only tpi-node01 has been switched; the other nodes inherit DNS from the router.

On Windows dev machine:
```
C:\Windows\System32\drivers\etc\hosts
<ingress-ip> argocd.example.com hello.example.com blog.example.com ...
```

**Verify**
```bash
dig +short argocd.example.com                  # should match @1.1.1.1
dig +short argocd.example.com @1.1.1.1
```

**Better long-term option:** run Pi-hole or CoreDNS in the cluster, point the router's DHCP DNS option at it. Then rebinding protection becomes irrelevant.

---

### Issuer name mismatch
**Date:** 2026-03-21 (root cause), 2026-04-27 (still partially unfixed).

**Symptom**
A `Certificate` stays not-Ready or fails to renew with `Reason: IncorrectIssuer`. Or — for never-issued certs — the ACME order never gets created and `kubectl describe certificate` shows a missing-issuer error.

**Evidence**
```bash
$ kubectl get clusterissuer
NAME               READY   AGE
letsencrypt-prod   True    80d

$ grep -r 'letsencrypt-cloudflare' apps/ infrastructure/
apps/hello/ingress.yaml:    cert-manager.io/cluster-issuer: letsencrypt-cloudflare
infrastructure/cert-manager/clusterissuer.yaml:  name: letsencrypt-cloudflare
infrastructure/cert-manager/wildcard-cert.yaml:    name: letsencrypt-cloudflare
```

**Root cause**
The repo's `ClusterIssuer` is named `letsencrypt-cloudflare`. The live cluster has `letsencrypt-prod` (created out-of-band, before the Git repo was authoritative). Anything that references the repo's name fails to find an issuer.

**Fix**
Pick **one** name and use it everywhere. The chosen name is `letsencrypt-prod` (it matches the live state and three of four references already use it). Action:
1. Update `infrastructure/cert-manager/clusterissuer.yaml` — rename to `letsencrypt-prod`, replace placeholder email with the real ACME email (which is in `.env.local` as `ACME_EMAIL`).
2. Update `infrastructure/cert-manager/wildcard-cert.yaml` — rename `issuerRef.name` to `letsencrypt-prod`.
3. Update `apps/hello/ingress.yaml` annotation.
4. Commit and let ArgoCD reconcile (or `kubectl apply` the manifests directly).

---

### Host key verification failed
**Date:** 2026-03-21.

**Symptom**
```
Host key verification failed.
fatal: Could not read from remote repository.
```

**Root cause**
First SSH connection from the Pi to GitHub. SSH refuses unknown servers to defend against MITM.

**Fix**
```bash
ssh-keyscan github.com >> ~/.ssh/known_hosts
ssh -T git@github.com   # should respond "Hi <user>! You've successfully authenticated..."
```

---

### gh auth 403
**Date:** 2026-03-21.

**Symptom**
```
HTTP 403: Resource not accessible by personal access token
(https://api.github.com/user/keys?per_page=100)
```
Happens after `gh auth login` finishes successfully, when `gh` tries to upload the local SSH key.

**Root cause**
The token used was a **fine-grained PAT**, not a classic token. Fine-grained PATs use granular per-resource permissions, not the broader `admin:public_key` scope. The "Git SSH keys" read+write permission must be explicitly enabled.

**Impact**
None when the SSH key was already added via the GitHub web UI — the auth itself succeeded; only the optional key upload failed.

---

### kubeseal download 404
**Date:** 2026-03-21.

**Symptom**
Hardcoded URL like `.../v0.29.0/kubeseal-0.29.0-linux-arm64.tar.gz` returns 404.

**Root cause**
GitHub's `latest` redirect doesn't substitute into asset filenames; you need the actual version string.

**Fix**
```bash
KS_VER=$(curl -sL https://api.github.com/repos/bitnami-labs/sealed-secrets/releases/latest \
  | jq -r .tag_name | sed 's/^v//')
curl -sL "https://github.com/bitnami-labs/sealed-secrets/releases/download/v${KS_VER}/kubeseal-${KS_VER}-linux-arm64.tar.gz" \
  | tar -xz -C /tmp kubeseal
sudo install /tmp/kubeseal /usr/local/bin/
kubeseal --version
```

---

## How to add a new entry

When you solve a new problem, copy this template into the file under [past incidents](#past-incidents). The rule: **every claim must be backed by a command and the (anonymized) output you actually saw.**

```markdown
### <short slug>
**Date:** YYYY-MM-DD. Status: open / resolved.

**Symptom**
```bash
$ <command that reproduces it>
<exact output you saw>
```

**Evidence**
```bash
$ <commands you ran to investigate>
<key output that pointed to the cause>
```

**Root cause**
<one paragraph — the *why*, not just the what>

**Fix**
1. ...
2. ...

**Verify the fix**
```bash
$ <command that proves it's fixed>
<expected output>
```
```

Then add a short pointer at the top of the file (in [currently open issues](#currently-open-issues) if still open, or in the table of contents otherwise) and append a dated entry to [discussion-log.md](discussion-log.md).
