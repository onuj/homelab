# homelab

A home lab run as a small production environment: a Kubernetes cluster, a local
LLM inference server, and the applications that run on them. Everything here runs
on hardware at home.

## What is in here

| Directory | What it is |
|---|---|
| [`family-hub/`](family-hub/README.md) | A family wall dashboard. Reads school email from a dedicated mailbox, has a local model extract events and homework as schema-validated JSON, stores them in SQLite and serves a touch dashboard with a voice assistant. Runs as a hardened pod in the cluster. |
| [`docs/halo-setup.md`](docs/halo-setup.md) | Setup notes for the model server: llama.cpp with Vulkan on a Ryzen AI Max+ 395 (128 GB), model choices and agent gateway. |

## family-hub at a glance

```mermaid
flowchart LR
    mail[Dedicated mailbox] -->|read-only IMAP| hub
    subgraph cluster[Kubernetes cluster]
        hub[hub.py pod<br/>SQLite on node storage]
    end
    subgraph halo[Model server]
        caddy[Caddy HTTPS front door] --> llm[llama.cpp<br/>Qwen3.6 35B]
        caddy --> agent[Hermes agent<br/>tools disabled]
        caddy --> stt[whisper.cpp]
        caddy --> tts[Piper TTS]
        caddy --> ha[Home Assistant<br/>allow-listed routes]
    end
    hub -->|HTTPS, per-service keys| caddy
    tablet[Wall tablets] -->|HTTPS| hub
```

Points of interest:

- **Untrusted input is treated as untrusted.** Email text goes to a model that has
  no tools and holds no credentials; its reply must match a JSON schema and is
  validated before anything is stored.
- **The model never decides a device action.** For "turn off the TV", `hub.py`
  checks the device is allow-listed and that the person's own words contain the
  command. Three layers (app config, a scoped key on the front door, the real
  Home Assistant token never leaving the model server) limit what can go wrong.
- **Locked-down pod.** Non-root, read-only root filesystem, all capabilities
  dropped, no service-account token, resource limits, readiness and liveness probes.
  See [`family-hub/k8s/deployment.yaml`](family-hub/k8s/deployment.yaml).
- **No dependencies.** `hub.py` is standard-library Python; the page is plain
  JavaScript. Deployed with Kustomize, with a content-hashed ConfigMap so any
  change rolls the pod.
- **Local and private.** Inference, speech-to-text and text-to-speech all run on
  the home network; nothing is exposed to the internet. TLS is Let's Encrypt via
  Cloudflare DNS-01.

[`family-hub/STATUS.md`](family-hub/STATUS.md) is the working log: what is deployed,
known problems, open decisions and the hardening backlog.

## Earlier work: Turing Pi GitOps cluster

Before 2026-11-29 this repo held the configuration for a four-node Turing Pi
cluster, since rebuilt. It is in the git history: kubeadm with Calico, MetalLB,
ingress-nginx, cert-manager with a wildcard certificate over Cloudflare DNS-01,
ArgoCD in an app-of-apps layout, Sealed Secrets, kube-prometheus-stack, and
troubleshooting write-ups (for example a chronic `argocd-repo-server` CrashLoop
traced to its root cause).

## Conventions

Real addresses, names and credentials are kept out of this repo. Committed config
files are examples with placeholders; the real ones are gitignored and secrets
are created in the cluster by hand.
