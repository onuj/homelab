# Homelab Kubernetes Documentation

Knowledge base for the example.com Kubernetes cluster running on a 4-node Turing Pi (Raspberry Pi ARM64).

> **Doc principle:** every fact is anchored to a `kubectl`/`kubeseal` command you can copy, run, and read the output of. Never trust a doc claim — verify it.

## Documents

| Document | Description |
|----------|-------------|
| [Cluster Overview](cluster-overview.md) | Hardware, K8s version, networking summary, active endpoints, with verify commands |
| [Components](components.md) | Every deployed component, with the command that proves it's there |
| [Networking](networking.md) | Traffic flow, IP allocation, DNS, TLS pipeline, with verify commands |
| [Storage](storage.md) | Current StorageClass, PVCs, and the planned Longhorn migration |
| [Monitoring](monitoring.md) | Planned kube-prometheus-stack — prereqs and install command |
| [Secrets Reference](secrets-reference.md) | Every Secret/SealedSecret in the cluster (names + verify commands; no values) |
| [Sealed Secrets How-To](sealed-secrets.md) | Concepts, pros/cons, sealing/rotating/restoring step-by-step |
| [Troubleshooting Playbook](troubleshooting.md) | Open issues, generic diagnostic procedure, every past incident with evidence |
| [Deployment Order](deployment-order.md) | What's done, current open issues, recommended next steps |
| [Discussion Log](discussion-log.md) | Dated running log of decisions, audits, and incidents |

## Quick Reference

- **Domain:** example.com
- **Kubernetes:** v1.32.11 via kubeadm
- **Ingress:** ingress-nginx (first MetalLB IP)
- **Storage:** local-path-provisioner (Longhorn planned)
- **GitOps:** ArgoCD app-of-apps from `apps/root.yaml`
- **TLS:** cert-manager + Let's Encrypt + Cloudflare DNS-01 (ClusterIssuer `letsencrypt-prod`)
- **Secrets:** Sealed Secrets v0.36.1

## Where to start when something breaks
[Troubleshooting Playbook → Generic diagnostic procedure](troubleshooting.md#generic-diagnostic-procedure). Always.
