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

Status (2026-12-02): deployed. In the cluster, `hub.py` transcribed spoken test clips, recognised
the wake phrase and got answers from the `family` profile about real dashboard data, all over
HTTPS. A reply takes about 1 second; transcription about 0.1 seconds. The wake phrase has been
used on a tablet.

### What is on the screens (Home Assistant)

With a `home_assistant` block in `config.json`, each question also carries what the listed
screens are showing, read from Home Assistant at that moment: app, series, season, episode and
title, as far as the playing app reports them. So "what are the kids watching?" gets an answer.
The agent is told it knows what a screen shows but never who is in front of it.

It is read-only by construction. `hub.py` holds a key that the HTTPS front door accepts only for
`GET /ha/states/media_player.*`; Caddy swaps in the real Home Assistant token, which never leaves
the model server. The agent gets the result as text and has no Home Assistant tools.

To set it up: add the device in Home Assistant (for an Apple TV: Settings, Devices & services,
Add integration, Apple TV, then the PINs shown on the TV). Create a long-lived access token
(your profile, Security) and store it with `halo-ha-token` on the model server, which lists the
screens it can now see. Put `HA_API_KEY` (`HA_READ_KEY` from `~/.config/caddy/env`) in
`hub-secrets`, and list the screens to read in `config.json` as in `config.example.json`.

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
- **Thinking is off for the `family` profile.** With it on, almost all of a reply's 6 to 28
  seconds was the model reasoning before a two-sentence answer. The profile has a
  `providers.halo-llama` entry for the local model server with
  `extra_body.chat_template_kwargs.enable_thinking: false`; replies now take about 1 second.
  `reasoning_effort` did not switch it off on llama.cpp.
- **Speech-to-text.** whisper.cpp built with Vulkan in `~/whisper.cpp`, model `small.en`, running
  as the user service `whisper-server.service` on `127.0.0.1:8090`.
- **HTTPS front door.** Caddy, as the user service `caddy-halo.service`, serves port 8443 with
  Let's Encrypt certificates proved through Cloudflare DNS, the way NewsClues does. Nothing is
  opened to the internet. Config in `~/.config/caddy/Caddyfile`, secrets in `~/.config/caddy/env`;
  `halo-https-setup` in `~/.local/bin` installed it. Two names:
  - `halo.YOUR_DOMAIN`, used by `hub.py`. It passes on three things only: `/p/family/*` to Hermes
    (the default profile is not reachable), `POST /inference` to `whisper-server` and only with the
    speech key, `GET /ha/states/media_player.*` to Home Assistant with the hub's read key, and
    `/v1/*` to the model server.
  - `hub.YOUR_DOMAIN`, for tablets. It passes everything to the hub pod's own HTTPS port (30443).
    The pod uses an internal ten-year certificate (Secret `hub-tls`), whose public half Caddy is
    told to trust (`hub-ca.pem`), so that leg is encrypted and checked as well.

### What is set up in the cluster

- Secret `hub-secrets` holds `ASSISTANT_API_KEY` (the `family` profile's key) and `STT_API_KEY`.
- `config.json` on the control-plane node has the `assistant` block (see `config.example.json`)
  and a `hosts` block giving the model server's address: the home router's DNS will not answer
  for a public name that points at a private address, so the pod cannot look the name up.
- `assistant.persona` is a sentence or two of character for the agent's replies; leave it out for a
  plain voice. Schedule facts still come only from the dashboard data.
- Leave out `stt_url` to offer typing only; leave out the whole `assistant` block to hide the button.

### What is left

1. **Firewall for tablets** (needs sudo on the model server). Port 8443 is open to the hub's node
   only. Tablets need it too:
   ```bash
   sudo ufw allow from HOME_NETWORK/24 to any port 8443 proto tcp
   ```
2. **DNS for tablets.** A tablet that uses the router for DNS cannot look up `hub.YOUR_DOMAIN`
   for the reason above. Add a local DNS entry for it on the router, or point the tablet at a
   DNS server that answers.
3. **Keep an eye on false and missed wake-ups** on each tablet in daily use.
4. **Optional:** move `llm.base_url` to `https://halo.YOUR_DOMAIN:8443/v1` and close plain port
   8080 in ufw, so the mail pipeline's model calls are encrypted too.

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
