# Monitoring

> Last updated: 2026-03-21

## Current State

No monitoring is deployed. The Helm values file exists at `infrastructure/monitoring/prom-stack-values.yaml` but has not been installed.

## Planned: kube-prometheus-stack

The monitoring stack will be deployed via the `kube-prometheus-stack` Helm chart, which bundles Prometheus, Grafana, and Alertmanager.

### Grafana
- **URL:** https://grafana.example.com
- **Admin password:** Currently set to a default value in Helm values — **must be changed before deployment**
- **Storage:** 10 GB PersistentVolume (requires Longhorn or another StorageClass)
- **Purpose:** Dashboards and visualization

### Prometheus
- **URL:** https://prometheus.example.com
- **Retention:** 30 days
- **Storage:** 50 GB PersistentVolume
- **Resources:** 500m–2000m CPU, 2–4 GB RAM
- **Purpose:** Metrics collection and storage

### Alertmanager
- **URL:** https://alertmanager.example.com
- **Storage:** 10 GB PersistentVolume
- **Purpose:** Alert routing and notification

### Total Storage Requirement
70 GB of persistent storage (50 GB Prometheus + 10 GB Grafana + 10 GB Alertmanager). With 3x Longhorn replication, this requires ~210 GB of raw disk space.

### Prerequisites Before Deploying
1. **Longhorn must be deployed first** — the monitoring stack needs PersistentVolumes
2. Fix ingress annotations — values file references Traefik but cluster uses ingress-nginx
3. Change Grafana admin password from default value
4. Install the Helm chart:
   ```bash
   helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
   helm repo update
   helm install kube-prometheus-stack prometheus-community/kube-prometheus-stack \
     -f infrastructure/monitoring/prom-stack-values.yaml \
     -n monitoring --create-namespace
   ```

### Resource Impact on Cluster
The monitoring stack is the heaviest planned workload:
- **CPU:** 500m request (2000m limit) — 12.5% of cluster capacity at request level
- **RAM:** 2 GB request (4 GB limit) — 6.25% of cluster capacity at request level
- **Disk:** 70 GB effective (210 GB raw with replication) — 22% of total cluster storage

This should be comfortable for the 4-node cluster, but worth watching during initial deployment.
