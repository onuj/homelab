# family-hub: status and plan

Last updated 2026-12-02. Real addresses, names and credentials are deliberately left out of this file.

## Where things stand

**Working end to end, in a basic form.** A school email forwarded to the dedicated mailbox is read by the app in the cluster, turned into structured items by the local model, stored, and shown on the dashboard.

### Model server (halo)

| Piece | State |
|---|---|
| GPU memory | BIOS fixed allocation set to the 2 GB minimum; driver limit raised to about 108 GB with `ttm.pages_limit` |
| Inference | llama.cpp built from source with Vulkan (RADV); runs as the `llama-server` systemd service |
| Model | Qwen3.6 35B-A3B, Q4_K_M, 131K context, about 63 tokens per second |
| Access | Port 8080, home network only (ufw), API key required |
| Hermes Agent | v0.23.5 installed. Default profile is a local terminal assistant. Telemetry is off in config and the telemetry hosts are blocked in `/etc/hosts` |
| Hermes API server | Switched on 2026-12-02 on the shared gateway, `127.0.0.1:8642` (reachable from the halo only). Each profile has its own key. `platform_toolsets.api_server` is `[]` on the default and `family` profiles, so no tools are available over HTTP; checked with `/v1/toolsets` and a failed attempt to run a command |
| Hermes `family` profile | Reached at `/p/family/v1` on port 8642. Every tool disabled. Answered test questions from the hub's relay on 2026-12-02 in 6 to 12 seconds |
| Speech-to-text | whisper.cpp (Vulkan) with `small.en`, user service `whisper-server.service`, `127.0.0.1:8090`. About 0.1 seconds per phrase. Transcribed computer-spoken "Hey Sephiroth" clips correctly or closely enough to match |
| HTTPS front door | Written 2026-12-02, not started. Caddy as `caddy-halo.service` will serve `https://halo.YOUR_DOMAIN:8443` with a Let's Encrypt certificate (Cloudflare DNS), passing on only the `family` agent, transcription (with a key) and the model API. Caddy is not installed: the script `halo-https-setup` on the halo installs it, takes the Cloudflare token, sets the DNS record and starts it. The Caddyfile has not been validated |
| Firewall | Port 8443 is not open in ufw. One rule for the hub's node is needed (sudo) |
| Backups of changed files | `.env.bak-20261202-095513` and `config.yaml.bak-20261202-095513` in `~/.hermes` and `~/.hermes/profiles/family` |
| Docker, Home Assistant | Installed on the halo; Home Assistant is set up with a local calendar but is not used by family-hub |

### family-hub

| Piece | State |
|---|---|
| Mailbox | Dedicated Gmail account. A filter in the main account forwards school senders to it. Read with an app password |
| App | `hub.py`, standard library only. One pod in namespace `family-hub`, pinned to one worker node, data in a host folder, served on NodePort 30088 |
| Secrets | Kubernetes Secret `hub-secrets` (mailbox login, model key), created by hand |
| Config | `config.json` on the control-plane node's clone of this repo, gitignored |
| Dashboard | Family page (greeting, today, this week) and one page per child (homework, projects, learned this week, looking ahead), fading between pages every 10 minutes |
| Tablet layout | Written 2026-12-02, not deployed. Swipe and tap navigation, home-screen install. Checked in a browser at iPad 10 and Galaxy Tab S10 sizes, both orientations, on sample data; not yet on a real tablet |
| "Hey Sephiroth" | Written 2026-12-02, not deployed. Wake phrase, tap to talk and typed questions, relayed by `hub.py`. Tested from a workstation against the real Hermes profile and `whisper-server` through an SSH tunnel. Left to do: start the HTTPS front door, one firewall rule, two keys in the Secret, the settings block, roll-out, and a certificate for the dashboard (see README) |
| First real run | 2 forwarded newsletters produced 4 items with no failures. Dates used the original message date correctly |
| Deploy flow | Push to GitHub, `git pull` on the control-plane node with a read-only deploy key, `kubectl apply -k family-hub` |

## Known problems

- **Multi-day events are stored as one day.** Winter break appeared only on its first day.
- **School-wide events get filed under one child** when they came from that child's newsletter.
- **Each email is read in isolation.** No awareness of items already stored, so updates and corrections can duplicate, and a series end date mentioned weeks earlier is forgotten.
- **Extraction may be missing items.** Four items from two newsletters looked low. Not yet compared against the emails by a person.
- **No way to add, correct or dismiss an item** except a command inside the pod.
- **The family page has no written highlights**; only child pages have model-written text.
- **Mail from "log in to view" systems** (grade portals and similar) carries no content to extract.

## Decisions needed

1. **Deployment style.** Keep manual `kubectl apply -k`, or bring back ArgoCD GitOps as in the previous cluster? This changes how the folder and secrets are laid out.
2. **Where Home Assistant and Docker live.** They are on the halo now. Move them to the cluster or a VM so the halo holds only models and agents?
3. **The Hermes `family` profile.** Decided 2026-12-02: connect it as the dashboard's "Sephiroth" assistant, read-only.
4. **The display.** Which screen, and landscape or portrait. The layout has only been checked in a small preview.
5. **Apple Calendar.** Whether to give the app an app-specific password to read iCloud calendars for one-off events.
6. **Who can open the dashboard.** Open to anyone on the home network today. Add a passcode, or move guests to a separate network?
7. **Voice route.** The tablet's own microphone now talks to the hub (wake phrase checked on the model server by transcription). Still open: whether to add the Pi with a far-field microphone, or Home Assistant's voice feature, for rooms without a tablet.
10. **Certificate for HTTPS.** Decided 2026-12-02: Let's Encrypt certificates under your own domain, proved through Cloudflare DNS, for both the halo (`halo.YOUR_DOMAIN`, by Caddy) and the dashboard (`hub.YOUR_DOMAIN`, planned with cert-manager).
8. **Storage and backup.** Data is a folder on one node with no backup. Install a storage class, and decide where backups go.
9. **Trust in the filter.** School mail is marked read and skips the inbox in the main account, so the dashboard is the only place it surfaces until someone opens that label.

## Steps to finish

In order. Each step is useful without the ones after it.

1. **Check the first run by hand.** Compare the dashboard with the two newsletters: accuracy of summaries, right child, anything missed or invented.
2. **Extraction update.**
   - End dates and repeating series (fixes multi-day events and "last week of" cases).
   - School-wide items filed as family items.
   - Give the model the already-stored items so it can update instead of duplicate.
   - Tighten the instructions based on step 1.
3. **Family-page highlights.** A daily model-written line or two about the coming week: last sessions, first days, deadlines.
4. **Protected write interface.** Add, correct and dismiss items, with a token. A simple typed form first. Voice and chat both depend on this.
5. **Apple Calendar** as a second source, if approved in decision 5.
6. **Chat front end** through the Hermes `family` profile. The page and the hub relay are written (read-only) and the profile's API server is on. To do: start the HTTPS front door on the halo, open port 8443 to the hub's node, add the keys to the Secret, add the settings block, roll out.
7. **Voice.** The page and the hub relay are written. To do:
   - Whisper is installed and running; it is reached through the HTTPS front door.
   - A certificate for the dashboard so the tablets can use HTTPS: cert-manager with Cloudflare DNS, name `hub.YOUR_DOMAIN`.
   - Try the wake phrase on each tablet in the real room: false wake-ups, missed wake-ups, distance.
   - Spoken read-back of what was understood, with a spoken cancel (needed once the agent can edit items).
   - Optional: Raspberry Pi with a far-field microphone.
8. **Hardening.**
   - Database backup and a restore test.
   - Alert when emails fail to process or the model server is unreachable.
   - Pin the container image by digest; consider a network policy limiting the pod to the mailbox and the model server.
   - Encrypt Kubernetes Secrets at rest, or accept the current exposure knowingly.
   - Remove the leftover `~/family-hub` folder on the halo, which still holds the mailbox password.
   - Reserve the halo's address in the router so it cannot change.
9. **Wall display.** Kiosk mode on the chosen screen, layout tuned to its size, light and dark behaviour by time of day.
10. **Two-week trial.** Run it on real mail, review mistakes weekly, adjust the instructions, then stop reading the school label by hand.

## Outside family-hub, not started

- A second, larger model on the halo with model switching (llama-swap).
- Slack connection and scheduled messages through a separate Hermes profile.
- Image input for the model (needs its vision file loaded).
- Moving the Hermes terminal into a container sandbox.

## Handy commands

On the control-plane node:

```bash
kubectl -n family-hub logs deploy/family-hub
```

```bash
kubectl -n family-hub exec deploy/family-hub -- python /app/hub.py list
```

```bash
kubectl -n family-hub exec deploy/family-hub -- python /app/hub.py run
```

To roll out a change: push from the workstation, then on the control-plane node run `git -C ~/homelab pull` and `kubectl apply -k ~/homelab/family-hub`.

## After the assistant is deployed

- Home Assistant deep dive, starting with the Apple TV integration so the assistant can answer "what are the kids watching?". Plan: `hub.py` reads the now-playing state from Home Assistant and hands it to the agent as data; the agent gets no Home Assistant tools.
