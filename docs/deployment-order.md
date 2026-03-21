# Deployment Order & Roadmap

> Last updated: 2026-03-21

## What's Done

1. **Kubernetes cluster** — 4-node kubeadm cluster on Turing Pi (tpi-node01–04)
2. **Calico CNI** — Pod networking
3. **MetalLB** — L2 load balancer with IP pool 192.0.2.50–60
4. **ingress-nginx** — Ingress controller on 192.0.2.50
5. **cert-manager** — TLS automation with Let's Encrypt + Cloudflare DNS
6. **Hello app** — Test deployment validating the full ingress + TLS pipeline

## What's Next (Recommended Order)

### Step 1: Fix Manifest Discrepancies
Before deploying anything else, the repo manifests need updates:
- [ ] Update `longhorn/longhorn-ingress.yaml` — change ingress class from Traefik to nginx
- [ ] Update `monitoring/prom-stack-values.yaml` — change ingress class from Traefik to nginx
- [ ] Reconcile ClusterIssuer name (`letsencrypt-cloudflare` in repo vs `letsencrypt-prod` in cluster)
- [ ] Change Grafana admin password from default "admin"

### Step 2: Deploy Longhorn
Storage must come before monitoring (Prometheus/Grafana need PVs).
- [ ] Install `open-iscsi` on all nodes
- [ ] Deploy Longhorn (Helm chart or manifest)
- [ ] Apply `longhorn/longhorn-ingress.yaml`
- [ ] Verify storage class is available
- [ ] Set up MinIO backup target
- [ ] Apply `longhorn/backup-schedule.yaml`
- [ ] Test backup/restore with test manifests

### Step 3: Deploy Monitoring Stack
- [ ] Install kube-prometheus-stack Helm chart with `monitoring/prom-stack-values.yaml`
- [ ] Verify Grafana, Prometheus, Alertmanager are accessible
- [ ] Configure alert routes in Alertmanager
- [ ] Set up key dashboards in Grafana

### Step 4: Future Considerations
- [ ] Install metrics-server (currently not available — `kubectl top` doesn't work)
- [ ] Add basic auth or OAuth to exposed UIs (Longhorn, Grafana, etc.)
- [ ] Consider backup strategy for etcd
- [ ] Evaluate whether wildcard cert or per-service certs is preferred approach
