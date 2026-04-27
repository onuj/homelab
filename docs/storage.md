# Storage

> Last verified: 2026-04-27.

## Current State (verified)

```bash
kubectl get storageclass
kubectl get pv
kubectl get pvc -A
```

| What's deployed | Detail |
|-----------------|--------|
| StorageClass | `local-path` (default) — provisioner `rancher.io/local-path` |
| Provisioner pod | `local-path-provisioner` Deployment in namespace `local-path-storage` |
| Volume binding mode | `WaitForFirstConsumer` |
| Reclaim policy | `Delete` |
| Volume expansion | Not supported |
| Active PVCs | `blog/ghost-content` — 5 Gi, RWO, Bound |

**Implication:** PVs are pinned to the node where they were first scheduled. If that node is offline, the workload using the PVC cannot be rescheduled. This is acceptable for a single-replica blog; it is **not** acceptable for HA workloads or stateful clusters that need volume mobility.

## Planned: Longhorn

Longhorn is the planned upgrade for distributed, replicated block storage. Manifests are prepared in `infrastructure/longhorn/` but **have not been applied**.

**Verify the absence:**
```bash
kubectl get ns longhorn-system    # Expected: Error from server (NotFound)
helm list -A | grep -i longhorn   # Expected: empty
```

### What Longhorn will provide
- Replicated block storage (default 3 replicas) across all 4 nodes — survives single-node failure
- Snapshots and backups (S3-compatible target, e.g., MinIO)
- Web UI at longhorn.example.com

### Backup strategy (planned)
- **Schedule:** Daily 02:00 UTC
- **Backend:** MinIO (S3-compatible) — must be set up first
- **Retention:** 7 daily backups
- **Manifest:** `infrastructure/longhorn/backup-schedule.yaml`

### Prepared manifests

| File | Purpose |
|------|---------|
| `infrastructure/longhorn/longhorn-ingress.yaml` | Web UI ingress (currently references Traefik — must be changed to nginx before applying) |
| `infrastructure/longhorn/backup-schedule.yaml` | Daily backup RecurringJob |
| `infrastructure/longhorn/longhorn-backup-test-pvc.yaml` | Test PVC for backup validation |
| `infrastructure/longhorn/longhorn-backup-test-pod.yaml` | Test pod that writes data into the test PVC |
| `infrastructure/longhorn/longhorn-restore-backup.yaml` | PV+PVC+Pod for restore validation |

### Prerequisites before deploying

| Prereq | Verify |
|--------|--------|
| `open-iscsi` on every node | SSH into each node and run `which iscsiadm` (already present on tpi-node01) |
| Ingress class fixed in `longhorn-ingress.yaml` | `grep ingressClassName infrastructure/longhorn/longhorn-ingress.yaml` |
| MinIO target configured | Out of scope — set up MinIO first |
| Issuer reference matches `letsencrypt-prod` | `grep cluster-issuer infrastructure/longhorn/longhorn-ingress.yaml` |

### Storage budget (with Longhorn)
Each node has ~234 GB ephemeral storage. With 3 workers + 1 control-plane, raw total is ~936 GB. With 3× replication, effective usable is ~312 GB. Reserve at least 70 GB for the planned Prometheus stack. See [monitoring.md](monitoring.md) for the breakdown.

### Migration plan (local-path → Longhorn)
1. Deploy Longhorn (validate UI and a test PVC first).
2. Snapshot or `kubectl cp` data out of any PVC currently on `local-path`.
3. Re-create the PVC pinned to the `longhorn` StorageClass; restore data; switch the workload to the new PVC.
4. Keep `local-path` available as a non-default fallback for ephemeral workloads.
