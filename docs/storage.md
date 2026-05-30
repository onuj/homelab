# Storage

> Last verified: 2026-05-30.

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
| Active PVCs | `monitoring/kps-grafana` 5Gi · `monitoring/alertmanager-kps-alertmanager-db-…-0` 5Gi · `monitoring/prometheus-kps-prometheus-db-…-0` 20Gi |

**Implication:** PVs are pinned to the node where they were first scheduled. If that node is offline, the workload using the PVC cannot be rescheduled — and on `reclaimPolicy: Delete`, reimaging the node deletes the data. This is fine for monitoring (Prometheus can lose history; Grafana can re-import dashboards from Git), but **not** for production stateful workloads. Migrate stateful PVCs to Longhorn once it's deployed.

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
2. For Prometheus: simplest path is to accept the gap and re-provision on Longhorn (history before the migration is lost). For Grafana: PVC just holds the SQLite DB; export dashboards JSON, recreate PVC on Longhorn, re-import.
3. For Alertmanager: silences are the only state — accept loss.
4. Keep `local-path` available as a non-default fallback for ephemeral workloads.
