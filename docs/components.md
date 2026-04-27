# Installed Components

> Last verified: 2026-04-27. Run the verify commands to confirm — do not assume.

## Inventory at a glance

```bash
# One-liner that lists every component this doc claims is deployed:
kubectl get pods -A
kubectl get svc -A
kubectl get ingress -A
kubectl get applications -n argocd
```

---

## Deployed & Running

### Calico (CNI)
- **Namespace:** kube-system
- **Type:** DaemonSet (one `calico-node` pod per node, plus `calico-kube-controllers`)
- **Pod subnet:** 192.168.0.0/16
- **Verify:**
  ```bash
  kubectl get pods -n kube-system -l k8s-app=calico-node -o wide
  # Expect 4 pods, all Running, one per node.
  ```

### MetalLB (Load Balancer)
- **Namespace:** metallb-system
- **Components:** `controller` (Deployment, 1 replica) + `speaker` (DaemonSet on all 4 nodes)
- **Mode:** Layer 2 (ARP-based)
- **IP pool:** 11 IPs (range in `infrastructure/metallb/metallb-config.yaml`; not duplicated here to avoid leaking real network addresses)
- **Verify pool & advertisement:**
  ```bash
  kubectl get ipaddresspool -n metallb-system
  kubectl get l2advertisement -n metallb-system
  ```

### ingress-nginx (Ingress Controller)
- **Namespace:** ingress-nginx
- **Service type:** LoadBalancer (assigned the **first** IP from the MetalLB pool)
- **NodePorts:** 80 → 31315, 443 → 32663 (only relevant for direct-to-node bypass debugging)
- **Verify:**
  ```bash
  kubectl get svc -n ingress-nginx ingress-nginx-controller
  # Confirm TYPE=LoadBalancer, EXTERNAL-IP=<your-ingress-ip>
  kubectl get pods -n ingress-nginx
  ```

### cert-manager (TLS Automation)
- **Namespace:** cert-manager
- **Components:** `cert-manager`, `cert-manager-cainjector`, `cert-manager-webhook`
- **ClusterIssuer (live):** `letsencrypt-prod` only
- **Verify:**
  ```bash
  kubectl get pods -n cert-manager
  kubectl get clusterissuer
  kubectl get certificate -A
  ```
- **Active certs (per `kubectl get certificate -A` on 2026-04-27):**
  | Namespace | Name | Ready | Issuer used |
  |-----------|------|-------|-------------|
  | argocd | argocd-tls | True | letsencrypt-prod |
  | blog | blog-tls | True | letsencrypt-prod |
  | default | hello-tls | **False** | letsencrypt-cloudflare *(missing)* |

### ArgoCD (GitOps)
- **Namespace:** argocd
- **Components:** application-controller, repo-server, server, dex-server, redis, applicationset-controller, notifications-controller
- **Ingress:** argocd.example.com (class: nginx, TLS via cert-manager, no SSL passthrough — terminates at nginx)
- **Auth:** Admin user; initial password lives in Secret `argocd-initial-admin-secret`
- **Repo URL:** `git@github.com:onuj/homelab.git` (branch: `main`) — credentials in SealedSecret `argocd/repo-homelab`
- **App-of-apps root:** `apps/root.yaml` watches `apps/` (excludes `root.yaml` itself)
- **Verify:**
  ```bash
  kubectl get pods -n argocd
  kubectl get applications -n argocd
  ```
- **Initial admin password:**
  ```bash
  kubectl -n argocd get secret argocd-initial-admin-secret \
    -o jsonpath='{.data.password}' | base64 -d; echo
  ```
- **Install command (for re-creation / DR):**
  ```bash
  kubectl create ns argocd
  kubectl apply -n argocd \
    -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml \
    --server-side --force-conflicts
  ```
  `--server-side --force-conflicts` is required because ArgoCD's CRDs exceed the 256 KB last-applied-configuration annotation limit. See [troubleshooting.md](troubleshooting.md#argocd-install-large-crds).

### Sealed Secrets (Secret Encryption)
- **Namespace:** kube-system
- **Controller image:** `docker.io/bitnami/sealed-secrets-controller:0.36.1`
- **CLI:** `kubeseal` v0.36.1 on tpi-node01
- **Sealing keys present (rotated):**
  ```bash
  kubectl get secret -n kube-system -l sealedsecrets.bitnami.com/sealed-secrets-key
  ```
  As of 2026-04-27 there are **two** active sealing keys (the controller rotates and keeps old keys to decrypt old SealedSecrets).
- **Active SealedSecrets in repo:**
  | Namespace | Name | Repo path | In cluster? |
  |-----------|------|-----------|-------------|
  | argocd | repo-homelab | `infrastructure/argocd/repo-homelab-sealed.yaml` | Yes (verify `kubectl get sealedsecret -n argocd`) |
  | cert-manager | cloudflare-api-token-secret | `infrastructure/cert-manager/cloudflare-api-token-sealed.yaml` | **No** SealedSecret resource present; only the unwrapped `Secret` exists. See [troubleshooting.md](troubleshooting.md#sealed-secret-drift). |
- **Backup of sealing key:** `/home/dietpi/backups/sealed-secrets-key.yaml`. **Warning:** this backup pre-dates the last key rotation. See [sealed-secrets.md](sealed-secrets.md#backup-and-rotation).
- Full how-to: [sealed-secrets.md](sealed-secrets.md).

### local-path-provisioner (Storage)
- **Namespace:** local-path-storage
- **Provisioner:** `rancher.io/local-path`
- **StorageClass:** `local-path` (marked as **default**)
- **Volume binding mode:** `WaitForFirstConsumer`
- **Reclaim policy:** `Delete`
- **Volume expansion:** `false`
- **Verify:**
  ```bash
  kubectl get storageclass
  kubectl get pods -n local-path-storage
  kubectl get pvc -A
  ```

### Hello App (Test Deployment)
- **Namespace:** default
- **Image:** `nginx:alpine`
- **Replicas:** 1
- **Ingress:** hello.example.com
- **Status (2026-04-27):** Pod is Running, but the certificate `hello-tls` is **not Ready** because it references the missing `letsencrypt-cloudflare` ClusterIssuer. See [troubleshooting.md](troubleshooting.md#hello-tls-incorrectissuer).

### Blog (Ghost)
- **Namespace:** blog
- **Storage:** PVC `ghost-content` (5 Gi, `local-path` StorageClass)
- **Ingress:** blog.example.com with `whitelist-source-range: 192.0.2.0/24` (LAN-only) and `proxy-body-size: 10m`
- **Verify:**
  ```bash
  kubectl get all,pvc,ingress -n blog
  ```

### CoreDNS
- **Namespace:** kube-system
- **Replicas:** 2
- **Verify:**
  ```bash
  kubectl get pods -n kube-system -l k8s-app=kube-dns
  ```

---

## Planned / Not Yet Deployed

### Longhorn (Distributed Storage)
- **Status:** Manifests exist in `infrastructure/longhorn/`. **Not applied.**
- **Verify absence:**
  ```bash
  kubectl get ns longhorn-system
  # Expected: Error from server (NotFound)
  ```
- **Prereq check:** `open-iscsi` is **already installed** on tpi-node01 (`which iscsiadm` → `/usr/bin/iscsiadm`). Confirm on the other three nodes before deploying.

### kube-prometheus-stack (Monitoring)
- **Status:** Helm values at `infrastructure/monitoring/prom-stack-values.yaml`. **Not deployed.**
- **Verify absence:**
  ```bash
  kubectl get ns monitoring
  helm list -A
  ```

---

## Repo vs Live Cluster Discrepancies (verified 2026-04-27)

Each row links to a verification command and to the troubleshooting playbook entry that explains the impact and fix.

| # | Item | Repo says | Live cluster has | Verify |
|---|------|-----------|------------------|--------|
| 1 | ClusterIssuer name | `letsencrypt-cloudflare` (in `infrastructure/cert-manager/clusterissuer.yaml`) | `letsencrypt-prod` | `kubectl get clusterissuer; grep name infrastructure/cert-manager/clusterissuer.yaml` |
| 2 | Hello ingress issuer ref | `letsencrypt-cloudflare` (in `apps/hello/ingress.yaml`) | Cert blocked with `IncorrectIssuer` | `kubectl describe certificate hello-tls -n default \| grep -A2 Conditions` |
| 3 | ACME email in clusterissuer manifest | `your-email@example.com` placeholder | Real email used by live `letsencrypt-prod` | `grep email infrastructure/cert-manager/clusterissuer.yaml` |
| 4 | Wildcard cert | `wildcard-example-cert` manifest exists | Not created; per-service certs only | `kubectl get certificate -n cert-manager` |
| 5 | Cloudflare token sealed manifest | Present at `infrastructure/cert-manager/cloudflare-api-token-sealed.yaml` | Only the unwrapped `Secret` exists; no `SealedSecret` resource | `kubectl get sealedsecret -A` |
| 6 | Storage class assumed by Longhorn manifests | `longhorn` | Only `local-path` exists | `kubectl get storageclass` |

These should be resolved before deploying additional workloads. See [deployment-order.md](deployment-order.md) for the recommended sequence.
