# family-hub

A wall dashboard for the family: today's and this week's events, and a page per
child with homework, projects, what was learned at school and a short look ahead.

## How it works

1. `hub.py` fetches new mail from a dedicated mailbox (read-only IMAP).
2. Each email's text goes to a local model, which must reply with JSON in a fixed shape.
3. The script validates that reply and stores the items in SQLite.
4. It writes `api/dashboard.json`, which `web/index.html` reads once a minute.

The model has no tools and holds no credentials. Standard library only; no dependencies.

## Deploy to Kubernetes

```bash
cp config.example.json config.json    # then fill in real values; config.json is gitignored
kubectl create namespace family-hub
kubectl -n family-hub create secret generic hub-secrets \
  --from-literal=MAIL_USER=... --from-literal=MAIL_PASS=... --from-literal=LLM_API_KEY=...
kubectl apply -k .
```

The page is served on NodePort 30088. Data lives in `/var/lib/family-hub` on the
node named in `k8s/deployment.yaml`.

## Commands

`python3 hub.py list` shows stored items, `dismiss ID` hides one, `retry` re-queues failed emails.
Inside the cluster: `kubectl -n family-hub exec deploy/family-hub -- python /app/hub.py list`
