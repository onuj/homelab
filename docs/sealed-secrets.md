# Sealed Secrets — Concepts and How-To

> Last verified: 2026-04-27. Controller `bitnami/sealed-secrets-controller:0.36.1`, CLI `kubeseal v0.36.1`.

This doc has two halves:

- **[Concepts](#concepts)** — what Sealed Secrets are, the trust model, pros/cons, alternatives.
- **[How-to](#how-to)** — every operational task, with a copy-pasteable command and the output you should see.

---

## Concepts

### What Sealed Secrets are
A `SealedSecret` is a Kubernetes Custom Resource (kind: `SealedSecret`, group: `bitnami.com/v1alpha1`) that contains an **encrypted** version of a normal `Secret`. The encrypted form is safe to commit to Git. A controller running inside the cluster watches for `SealedSecret` resources and decrypts each one into a real `Secret` that workloads can mount as usual.

You should think of a SealedSecret as the Git-friendly *source-of-truth*; the unwrapped Secret is a derived artifact owned by the controller.

### The trust model — asymmetric encryption
1. On install, the controller generates an RSA keypair and stores it as a Kubernetes Secret in `kube-system`, labeled `sealedsecrets.bitnami.com/sealed-secrets-key`.
2. The **public certificate** (containing the public key) is exposed to anyone who can reach the controller. `kubeseal` uses it to encrypt.
3. The **private key** never leaves the cluster. Only the controller can decrypt.

This means:
- Anyone who can read the repo or query the controller can encrypt new secrets — but cannot decrypt existing ones.
- Anyone who steals the encrypted blob from Git cannot decrypt it without also stealing the private key from the cluster.
- If you lose the private key, every existing SealedSecret becomes permanently undecryptable.

**Verify the keypair is present:**
```bash
kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key
# Expect one or more rows like sealed-secrets-keyXXXXX (controller rotates and keeps old ones).
```

### Scope (what's inside the encrypted blob)
Sealed Secrets bind the ciphertext to a **specific namespace + name** by default. This prevents an attacker who steals a sealed blob from re-applying it to a different namespace they control. You can opt into looser scopes:

| Scope | Flag | Trade-off |
|-------|------|-----------|
| `strict` (default) | none | Most secure. Renaming or moving namespaces invalidates the seal — re-encrypt. |
| `namespace-wide` | `--scope namespace-wide` | Same secret name can be moved within a namespace. Anyone with write access to that namespace can re-target. |
| `cluster-wide` | `--scope cluster-wide` | Movable anywhere. Use only for genuinely cluster-global secrets. |

### Pros
- **Secrets-in-Git, safely.** GitOps for everything — disaster recovery is "re-apply Git".
- **No external dependency.** Unlike Vault or External Secrets, the controller is self-contained.
- **Tiny CPU/RAM footprint.** Single Deployment, ~50 MB RAM in this cluster.
- **PR-reviewable diffs of secret *changes*** — you see *that* a secret changed (different ciphertext) without seeing the value.
- **Bound by namespace + name** — defense in depth against blob-stealing.
- **Mature tooling** — Bitnami maintained, used widely in production.

### Cons / things to watch
- **Disaster recovery requires the private key, off-cluster.** If you lose the key and the cluster, no amount of Git history will help. Backup is mandatory.
- **Key rotation churn.** The controller rotates the active sealing key periodically (default 30 days). Old keys are kept so old SealedSecrets keep working — but **your backups must capture every key, not just the original**.
- **Re-sealing on environment change.** Default `strict` scope binds to a name+namespace; renaming a Secret means re-running `kubeseal`.
- **Secrets are still plain `Secret` resources at runtime** — they're base64, not encrypted at rest in etcd unless you also enable [Kubernetes encryption-at-rest](https://kubernetes.io/docs/tasks/administer-cluster/encrypt-data/) on the API server. SealedSecrets protect Git, not etcd.
- **No granular RBAC over decryption.** Anyone with `get secret` in the target namespace can read the unwrapped Secret. SealedSecrets are not a substitute for Kubernetes RBAC.
- **Single point of trust per cluster.** All secrets share one keypair. A controller compromise = all secrets compromised.

### When NOT to use Sealed Secrets
- You need cross-cluster secret sync — use **External Secrets Operator** with a backing store (AWS SSM, Vault, GCP Secret Manager).
- You need fine-grained RBAC over which humans can read which secret values — use **Vault** with policies.
- You're using OpenShift and want native integration — use **OpenShift's built-in encrypted secrets**.
- You only ever set secrets via `kubectl create secret` and never want them in Git — plain Secrets + etcd encryption-at-rest is enough.

### Comparison cheat-sheet

| Concern | Plain Secrets | Sealed Secrets | SOPS + age | External Secrets | Vault |
|---------|---------------|----------------|------------|------------------|-------|
| In Git? | No | **Yes (encrypted)** | **Yes (encrypted)** | Reference only | Reference only |
| External system needed? | No | No | No | Yes (backing store) | Yes (Vault) |
| Decryption key location | n/a | In-cluster | Local + CI | n/a | Vault |
| Multi-cluster sync | No | No | Manual | **Yes** | **Yes** |
| Per-user RBAC on read | RBAC on Secret | RBAC on Secret | File ACLs | RBAC on Secret | **Vault policies** |
| Setup complexity | Trivial | Low | Low | Medium | High |
| Best fit | Throwaway dev | **Single-cluster GitOps (us)** | Pure-Git, no controller | Multi-cluster prod | Enterprise |

For this homelab, Sealed Secrets is the right choice: single cluster, GitOps-first, low operational overhead.

---

## How-to

### Verify the controller and CLI
```bash
kubectl get deploy -n kube-system sealed-secrets-controller -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
# Expected: docker.io/bitnami/sealed-secrets-controller:0.36.1

kubeseal --version
# Expected: kubeseal version: 0.36.1
```

The CLI version should match the controller version (or at least be compatible — minor mismatches usually work; major mismatches don't).

### Install the controller (only needed for new clusters)
```bash
KS_VER=$(curl -sL https://api.github.com/repos/bitnami-labs/sealed-secrets/releases/latest \
  | jq -r .tag_name | sed 's/^v//')

kubectl apply -f \
  "https://github.com/bitnami-labs/sealed-secrets/releases/download/v${KS_VER}/controller.yaml"

kubectl rollout status -n kube-system deploy/sealed-secrets-controller
```

### Install `kubeseal` CLI
```bash
KS_VER=$(curl -sL https://api.github.com/repos/bitnami-labs/sealed-secrets/releases/latest \
  | jq -r .tag_name | sed 's/^v//')

curl -sL "https://github.com/bitnami-labs/sealed-secrets/releases/download/v${KS_VER}/kubeseal-${KS_VER}-linux-arm64.tar.gz" \
  | tar -xz -C /tmp kubeseal
sudo install /tmp/kubeseal /usr/local/bin/
kubeseal --version
```

### How to seal a new secret

The flow is always: build a plain `Secret` YAML in memory → pipe through `kubeseal` → save the SealedSecret YAML to Git → never let the plain Secret hit disk.

**Generic recipe (Cloudflare API token example):**
```bash
# 1. Build the plain Secret in memory and pipe it straight into kubeseal.
#    --dry-run + -o yaml gives YAML without applying anything.
kubectl create secret generic cloudflare-api-token-secret \
    --namespace cert-manager \
    --from-literal=api-token='REDACTED-TOKEN-VALUE' \
    --dry-run=client -o yaml \
| kubeseal \
    --controller-namespace=kube-system \
    --controller-name=sealed-secrets-controller \
    --format=yaml \
> infrastructure/cert-manager/cloudflare-api-token-sealed.yaml

# 2. Sanity-check what landed on disk: there must be NO plaintext value, only ciphertext.
grep -i 'token\|password\|key' infrastructure/cert-manager/cloudflare-api-token-sealed.yaml
# Expect long base64-looking blobs under spec.encryptedData, never the original token.

# 3. Apply it (or commit + let ArgoCD apply).
kubectl apply -f infrastructure/cert-manager/cloudflare-api-token-sealed.yaml

# 4. Verify the controller unwrapped it.
kubectl get sealedsecret -n cert-manager cloudflare-api-token-secret
kubectl get secret -n cert-manager cloudflare-api-token-secret
```

**Two safety rules:**
1. **Never write the plaintext Secret to disk first** — pipe directly. If you accidentally save it, treat the value as compromised and rotate it.
2. **Confirm the cluster context before sealing.** `kubeseal` uses your current `kubeconfig` to fetch the public cert. Sealing against the wrong cluster's cert produces a SealedSecret that *only that cluster* can decrypt. Verify with `kubectl config current-context` first.

### Offline sealing (e.g., from a CI runner with no cluster access)

Fetch the public cert once, commit it, then seal offline:
```bash
kubeseal --fetch-cert \
  --controller-namespace=kube-system \
  --controller-name=sealed-secrets-controller \
  > /tmp/sealed-secrets-pub.pem

# Later, with no cluster reachable:
cat plain-secret.yaml | kubeseal --cert /tmp/sealed-secrets-pub.pem --format=yaml > sealed.yaml
```

### How to update an existing sealed secret
You cannot edit ciphertext. Re-run the seal:
```bash
kubectl create secret generic NAME --namespace NS \
    --from-literal=KEY='NEW-VALUE' \
    --dry-run=client -o yaml \
| kubeseal --controller-namespace=kube-system --controller-name=sealed-secrets-controller \
    --format=yaml \
> path/to/NAME-sealed.yaml

kubectl apply -f path/to/NAME-sealed.yaml
```
The controller replaces the Secret in place. Pods that mount the Secret as a file pick up the change after kubelet's mount sync (~1 minute); pods that read it via env var need a restart.

### Backup and rotation

The controller rotates the active sealing key every 30 days by default (`--key-renew-period`). It keeps old keys so old SealedSecrets keep working. **Your backup must include every key**, not just the latest.

**Verify how many keys exist:**
```bash
kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key
```

**Backup all keys to a single file:**
```bash
mkdir -p ~/backups
kubectl get secret -n kube-system \
  -l sealedsecrets.bitnami.com/sealed-secrets-key \
  -o yaml \
> ~/backups/sealed-secrets-keys-$(date +%Y%m%d).yaml

# IMPORTANT: this file contains private keys. Move it to encrypted offline storage.
chmod 600 ~/backups/sealed-secrets-keys-*.yaml
```

**Then copy the backup off the cluster** (e.g., `scp` to the Windows Surface, then to encrypted external storage). The current backup file `/home/dietpi/backups/sealed-secrets-key.yaml` was written 2026-03-21 — **before the most recent rotation** — so it does not contain the latest key. Re-export.

**Restore on a new cluster:**
```bash
# Apply the backup BEFORE installing the controller (or the controller will generate a new keypair):
kubectl apply -f ~/backups/sealed-secrets-keys-YYYYMMDD.yaml

# Then install (or restart) the controller — it will pick up the existing keys.
kubectl rollout restart -n kube-system deploy/sealed-secrets-controller
```

### How to rotate (re-encrypt) all SealedSecrets to a new key

If you suspect a key was exposed, generate a new active key and re-seal everything:
```bash
# Trigger key rotation immediately (controller picks up next reconcile):
kubectl delete secret -n kube-system <oldest-key-secret-name>   # only if compromised
# or just wait for natural rotation, then:

# Re-seal each SealedSecret in Git (still works because the controller keeps old keys for decryption,
# but you want new objects bound to the new public key):
for f in $(grep -rl 'kind: SealedSecret' infrastructure/ apps/); do
  echo "Re-sealing $f"
  kubectl get secret $(yq '.spec.template.metadata.name' "$f") \
    -n $(yq '.metadata.namespace' "$f") -o yaml \
  | kubeseal --controller-namespace=kube-system --controller-name=sealed-secrets-controller \
      --format=yaml \
  > "$f.new"
  mv "$f.new" "$f"
done
git diff   # review, commit, push
```
The controller can't re-encrypt by itself; rotation is your job.

### How to recover when you've lost the key
You can't decrypt existing SealedSecrets. Your options, in order of pain:

1. **You have a backup of an old key that *can* decrypt the SealedSecrets:** apply it (see [restore](#backup-and-rotation)).
2. **You still have the underlying credentials elsewhere** (e.g., the Cloudflare token is in your password manager): re-seal them against the new keypair.
3. **You don't have either:** rotate every credential at the source (Cloudflare, GitHub, etc.), then re-seal. Anything you can't rotate is lost.

This is why the off-cluster backup is mandatory.

### Common pitfalls (and how to spot them)

| Pitfall | Symptom | How to detect |
|---------|---------|---------------|
| Wrong cluster context when sealing | Apply succeeds in cluster A, fails to decrypt in cluster B with `Couldn't decrypt at all` | `kubectl logs -n kube-system deploy/sealed-secrets-controller \| tail -30` |
| Strict-scope mismatch (renamed namespace or secret) | Same error as above after a rename | Re-seal with the new name/namespace |
| Pod still sees old value after re-seal | Pod started before Secret was updated | `kubectl rollout restart deploy/<name>` for env-var consumers; file-mount consumers refresh automatically (~1 min) |
| Drift: SealedSecret in Git but no resource in cluster | `kubectl get sealedsecret -A` is missing the entry; only the unwrapped Secret exists | `diff <(kubectl get sealedsecret -A -o name) <(grep -rl 'kind: SealedSecret' apps/ infrastructure/)` |
| Adopting an existing un-owned Secret | Controller logs `Resource X already exists and is not managed by SealedSecret`. Annotation goes on the **Secret** (not the SealedSecret) | `kubectl annotate secret <name> -n <ns> sealedsecrets.bitnami.com/managed=true --overwrite`, then re-apply the SealedSecret |
| `kubeseal` fails with `Error: cannot fetch certificate` | Wrong controller namespace/name flags, or kubeconfig points to wrong cluster | `kubeseal --fetch-cert --controller-namespace=kube-system --controller-name=sealed-secrets-controller \| head -1` |
| Plaintext Secret accidentally saved before sealing | grep finds the value in Git history | Treat as a leak: rotate the credential, force-rewrite history with `git filter-repo` if not yet pushed; otherwise rotate is enough |

### Verification checklist (run any time you want to know "is this healthy?")
```bash
# Controller running?
kubectl get pods -n kube-system -l name=sealed-secrets-controller

# How many keys does it hold?
kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key

# Public cert reachable?
kubeseal --fetch-cert --controller-namespace=kube-system \
  --controller-name=sealed-secrets-controller | head -1
# Expected: -----BEGIN CERTIFICATE-----

# Every SealedSecret in cluster:
kubectl get sealedsecret -A

# Every SealedSecret manifest in Git:
grep -rl 'kind: SealedSecret' apps/ infrastructure/

# Drift check (manifests in Git but missing from cluster):
diff \
  <(kubectl get sealedsecret -A -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{"\n"}{end}' | sort) \
  <(grep -rl 'kind: SealedSecret' apps/ infrastructure/ | xargs -I{} sh -c "yq -r '.metadata.namespace + \"/\" + .metadata.name' {}" | sort)
```
