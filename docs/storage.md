# Storage

> Last updated: 2026-03-21

## Current State

No persistent storage solution is deployed yet. There are no StorageClasses, PersistentVolumes, or PersistentVolumeClaims in the cluster.

## Planned: Longhorn

Longhorn is a distributed block storage system designed for Kubernetes. Manifests are prepared in the `longhorn/` directory but have not been applied.

### What Longhorn Will Provide
- Distributed replicated storage across all 4 nodes
- Automatic volume replication (3 replicas by default)
- Snapshot and backup capabilities
- Web UI for volume management

### Backup Strategy (Planned)
- **Schedule:** Daily at 2:00 AM UTC
- **Backend:** MinIO (S3-compatible object storage)
- **Retention:** 7 daily backups
- **Scope:** All volumes in the "default" group
- **Manifest:** `longhorn/backup-schedule.yaml`

### Prepared Manifests

| File | Purpose |
|------|---------|
| `longhorn/longhorn-ingress.yaml` | Web UI ingress at longhorn.example.com |
| `longhorn/backup-schedule.yaml` | Daily backup RecurringJob |
| `longhorn/longhorn-backup-test-pvc.yaml` | Test PVC for backup validation |
| `longhorn/longhorn-backup-test-pod.yaml` | Test pod that writes data to validate backups |
| `longhorn/longhorn-restore-backup.yaml` | PV + PVC + Pod to test restoring from backup |

### Prerequisites Before Deploying
1. Install Longhorn (via Helm or kubectl apply)
2. Verify all nodes have `open-iscsi` installed (required for Longhorn)
3. Fix ingress class in `longhorn-ingress.yaml` — currently references Traefik but cluster uses ingress-nginx
4. Ensure MinIO is set up and configured as the Longhorn backup target

### Storage Budget
Each node has ~234 GB of ephemeral storage. With 3 workers + 1 control-plane, total raw storage is ~936 GB. With 3x replication, effective usable storage is ~312 GB.
