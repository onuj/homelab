# family-hub

A wall dashboard for the family: today's and this week's events, and a page per
child with homework, projects, what was learned at school and a short look ahead.

## How it works

1. `hub.py` fetches new mail from a dedicated mailbox (read-only IMAP).
2. Each email's text goes to a local model, which must reply with JSON in a fixed shape.
3. The script validates that reply and stores the items in SQLite.
4. It writes `api/dashboard.json`, which `web/index.html` reads once a minute.

The model has no tools and holds no credentials. Standard library only; no dependencies.

## Tablets

The page is built for a 10 to 11 inch touch tablet (iPad, Galaxy Tab S10) in either orientation:
swipe sideways or tap the dots to change page, and the layout fits 1180x820, 820x1180, 1280x800
and 800x1280 without scrolling on the sample data. To run it full screen, open the address in Safari
(iPad: Share, then Add to Home Screen) or Chrome (Android: menu, then Add to Home screen / Install).
The screen is kept awake only on the HTTPS address; otherwise set the tablet's own screen timeout.

## "Hey Sephiroth"

The round button at the bottom right opens the assistant: type a question, tap the microphone to
ask one aloud, or switch on **Listen for "Hey Sephiroth"** to wake it by voice. Answers are shown
and, when the question was spoken, read aloud with the tablet's own voice.

How a spoken question travels:

1. The page watches the microphone level and cuts out each spoken phrase (pure JavaScript, no libraries).
2. It posts the phrase to `hub.py` (`/api/listen`), which has it transcribed by a `whisper-server`
   on the model server and checks whether it began with the wake phrase. Spellings such as
   "Sefirot" or "Seph Roth" count. Phrases that do not are dropped; nothing is stored.
3. The question goes to `/api/ask`. `hub.py` adds today's dashboard data and forwards it to the
   Hermes `family` profile's API server. The reply comes back the same way.

The page only ever talks to the hub; the hub holds the agent's key. Audio stays on the home network.
The agent can read the dashboard data it is handed and nothing else: keep every tool in the `family`
profile disabled. It cannot add or change items yet.

While the wake phrase is on, **every phrase spoken near the tablet is sent to the model server to be
transcribed.** The button's dot is coloured whenever the microphone is on.

Status (2026-12-02): Hermes and `whisper-server` are running on the model server, and `hub.py`,
run on a workstation through an SSH tunnel, transcribed spoken test clips, recognised the wake
phrase and got answers from the `family` profile. The HTTPS front door on the model server is
written but not started (Caddy is not installed yet), so the cluster cannot reach either service.
Not yet deployed, and not yet tried on a tablet's microphone. A reply takes 6 to 12 seconds;
transcription about 0.1 seconds.

### What is set up on the model server

- **Hermes API server.** The one Hermes gateway serves every profile on a shared listener,
  `127.0.0.1:8642`. The `family` profile is reached at `/p/family/v1` with its own key
  (`API_SERVER_KEY` in `~/.hermes/profiles/family/.env`); the default profile's key is refused there.
- **No tools over HTTP.** The API server gives an agent terminal and file tools unless told
  otherwise. `platform_toolsets.api_server` is set to `[]` on both the default and the `family`
  profile, and `terminal`, `file`, `skills`, `vision` and `homeassistant` were added to the
  `family` profile's `agent.disabled_toolsets`. `GET /v1/toolsets` reports none enabled on either,
  and a request to run a command created no file (the model still *claimed* it had). Keep it this
  way: the agent is handed text that came from emails.
- **Speech-to-text.** whisper.cpp built with Vulkan in `~/whisper.cpp`, model `small.en`, running
  as the user service `whisper-server.service` on `127.0.0.1:8090`.
- **HTTPS front door (written, not started).** Caddy, as the user service `caddy-halo.service`,
  will serve `https://halo.YOUR_DOMAIN:8443` with a Let's Encrypt certificate proved through
  Cloudflare DNS, the way NewsClues does. Nothing is opened to the internet. Config in
  `~/.config/caddy/Caddyfile`, secrets in `~/.config/caddy/env`. It passes on three things only:
  `/p/family/*` to Hermes (the default profile is not reachable), `POST /inference` to
  `whisper-server` and only with the speech key, and `/v1/*` to the model server. The Caddyfile
  has not been checked by Caddy yet; the setup script validates it before starting.

### What is left

1. **Cloudflare token.** Create one as in the NewsClues README (Edit zone DNS, your own domain only).
2. **Start the front door.** On the model server run `halo-https-setup`
   (`ssh -t halo@halo halo-https-setup`). It downloads Caddy with the Cloudflare DNS plugin from
   caddyserver.com if missing, asks for the token without showing it, points `halo.YOUR_DOMAIN`
   at the machine, and starts the service.
3. **Firewall** (needs sudo on the model server). One rule, for the node that runs the hub:
   ```bash
   sudo ufw allow from NODE_IP to any port 8443 proto tcp
   ```
4. **Keys.** Add two entries to the cluster Secret `hub-secrets`: `ASSISTANT_API_KEY` (the
   `family` profile's `API_SERVER_KEY`) and `STT_API_KEY` (from `~/.config/caddy/env`).
5. **Settings.** Add the `assistant` block from `config.example.json` to `config.json`, using
   `halo.YOUR_DOMAIN`. Leave out `stt_url` to offer typing only; leave out the whole block to hide
   the button. If the cluster cannot look up the model server's name (some home routers will not
   answer for a public name that points at a private address), give its address in a `hosts`
   block: `"hosts": {"halo.YOUR_DOMAIN": "MODEL_SERVER_IP"}`. `llm.base_url` can move to `https://halo.YOUR_DOMAIN:8443/v1` too; plain port 8080
   can then be closed in ufw.
6. **Roll out:** push, pull on the control-plane node, `kubectl apply -k .`
7. **A certificate for the dashboard.** Tablets refuse microphone access on a plain `http://`
   address. Plan: cert-manager in the cluster with the same kind of Cloudflare token, issuing
   `hub.YOUR_DOMAIN` into the Secret `hub-tls`; the page is then served on
   `https://hub.YOUR_DOMAIN:30443`. `hub.py` reads the certificate at start, so the pod must be
   restarted after each renewal. Typing works without this.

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
