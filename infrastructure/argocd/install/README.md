# ArgoCD core install

ArgoCD is the one component that cannot manage itself from Git (chicken-and-egg:
it must already be running to reconcile anything). It is therefore **bootstrapped
imperatively** from this pinned kustomize overlay rather than by an `Application`.

```bash
kubectl create namespace argocd          # first time only
kubectl apply -k infrastructure/argocd/install/
```

`kustomization.yaml` pins the upstream `install.yaml` to a specific version and
layers local patches on top, so the install is version-controlled and our fixes
survive upgrades. To upgrade ArgoCD, bump the version tag in the `resources:` URL
and re-apply.

## Local patches

- **repo-server `copyutil` idempotency (`ln -sf`)** — the upstream `copyutil`
  init container symlinks the argocd binary with `ln -s` (no `-f`) onto the
  `var-files` emptyDir. emptyDir survives *container* restarts, so a kubelet
  hiccup that restarts the init container in place hits an already-existing
  symlink → `ln: File exists` → the pod wedges in `CrashLoopBackOff`, which
  silently stalls **all** ArgoCD syncs. This recurred three times (2026-04-20,
  2026-05-26, 2026-07-03) before being fixed at the root. `ln -sf` makes the
  step idempotent. See `docs/troubleshooting.md` → "ArgoCD repo-server stuck".

## Note on the rest of `infrastructure/argocd/`

`ingress.yaml` and `repo-homelab-sealed.yaml` are applied by the `root`
Application like everything else — only the core install (this directory) is
bootstrapped out-of-band.
