# family-hub: status and plan

Last updated 2026-12-07. Real addresses, names and credentials are deliberately left out of this file.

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
| Hermes `family` profile | Reached at `/p/family/v1` on port 8642. Every tool disabled. Model thinking off (`providers.halo-llama.extra_body`), so replies take about 1 second |
| Speech-to-text | whisper.cpp (Vulkan) with `small.en`, user service `whisper-server.service`, `127.0.0.1:8090`. About 0.1 seconds per phrase. Transcribed computer-spoken "Hey Sephiroth" clips correctly or closely enough to match |
| HTTPS front door | Running since 2026-12-02: Caddy as `caddy-halo.service`, port 8443, Let's Encrypt certificates through Cloudflare DNS. `halo.YOUR_DOMAIN` passes on only the `family` agent, transcription (with a key) and the model API. `hub.YOUR_DOMAIN` passes the dashboard to the hub pod's HTTPS port for tablets. Each route was tested from the halo |
| The voice | Piper text-to-speech as `piper-tts.service` on `127.0.0.1:8091` since 2026-12-02, four male voices, about 0.3 seconds per reply, reached through the front door at `/tts` with the speech key. Replaced the tablets' own voices, which sounded poor. Chosen per tablet in the panel's Voice menu. Not yet heard on a tablet |
| Firewall | Port 8443 is open to the hub's node only. Tablets cannot reach it until a rule for the home network is added (sudo) |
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
| Chores | Deployed 2026-12-07. A Chores card per child with today's chores, and a weekly sheet to tick days and add or remove chores. Stored in two new tables in the same database. Tested in a browser; no chores have been entered on the real dashboard yet |
| Children | Three since 2026-12-07; the third was added with no grade, school or teachers, so school emails cannot be matched to him until those are filled in in `config.json` |
| Tablet layout | Deployed 2026-12-02. Swipe and tap navigation, home-screen install. Checked in a browser at iPad 10 and Galaxy Tab S10 sizes, both orientations, on sample data; not yet on a real tablet |
| "Hey Sephiroth" | Deployed 2026-12-02 and used by voice on a tablet. Wake phrase, tap to talk and typed questions, relayed by `hub.py` over HTTPS to the halo. The agent speaks in a configurable character (`assistant.persona`) and the panel shows an animated orb while it listens, thinks and speaks. Replies take about 1 second since model thinking was switched off for the `family` profile (6 to 28 seconds before) |
| Dashboard over HTTPS | The pod also serves HTTPS on NodePort 30443 with an internal certificate (Secret `hub-tls`); tablets use `https://hub.YOUR_DOMAIN:8443` through the halo |
| Name lookup | The home router's DNS returns nothing for the new names (it answers for NewsClues' name, apparently from a local entry). The pod uses the `hosts` block in `config.json`. Tablets using the router for DNS will need a router entry |
| First real run | 2 forwarded newsletters produced 4 items with no failures. Dates used the original message date correctly |
| Deploy flow | Push to GitHub, `git pull` on the control-plane node with a read-only deploy key, `kubectl apply -k family-hub` |

## Known problems

- **Multi-day events are stored as one day.** Winter break appeared only on its first day.
- **School-wide events get filed under one child** when they came from that child's newsletter.
- **Each email is read in isolation.** No awareness of items already stored, so updates and corrections can duplicate, and a series end date mentioned weeks earlier is forgotten.
- **Extraction may be missing items.** Four items from two newsletters looked low. Not yet compared against the emails by a person.
- **Items cannot be corrected in place.** Since 2026-12-07 they can be added and removed by touch on the dashboard, but not edited; remove and add again.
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
10. **Certificate for HTTPS.** Decided 2026-12-02: Let's Encrypt certificates under your own domain, proved through Cloudflare DNS, for both the halo (`halo.YOUR_DOMAIN`) and the dashboard (`hub.YOUR_DOMAIN`), both issued by Caddy on the halo. cert-manager was considered for the dashboard and not used: it needed a second Cloudflare token and a cluster-wide install.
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
4. **Write interface.** Done 2026-12-07, without protection: add, mark done and remove items by touch, with undo; tap a device card to switch it. No passcode, so anyone on the home network can do the same (decision 6). Still to do: editing an item in place, and letting the assistant add items by voice.
5. **Apple Calendar** as a second source, if approved in decision 5.
6. **Chat front end** through the Hermes `family` profile. Done 2026-12-02 (read-only).
7. **Voice.** Deployed 2026-12-02. To do:
   - Open port 8443 on the halo to the home network, and make `hub.YOUR_DOMAIN` resolve on the tablets.
   - Watch false and missed wake-ups in daily use (the wake phrase worked on a tablet on 2026-12-02).
   - Spoken read-back of what was understood, with a spoken cancel (needed once the agent can edit items).
   - Optional: Raspberry Pi with a far-field microphone.
8. **Hardening.**
   - Database backup and a restore test.
   - Alert when emails fail to process or the model server is unreachable.
   - Pin the container image by digest; consider a network policy limiting the pod to the mailbox and the model server.
   - Encrypt Kubernetes Secrets at rest, or accept the current exposure knowingly.
   - Remove the leftover `~/family-hub` folder on the halo, which still holds the mailbox password.
   - Reserve the halo's address in the router so it cannot change (it is now in a DNS record and in `config.json`).
   - Move the mail pipeline's model calls to the HTTPS front door and close plain port 8080.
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

## Home Assistant

Started 2026-12-02. Home Assistant 2026.11.3 runs in Docker on the halo (host networking, port 8123, config in `~/homeassistant/config`). It has the weather (`weather.home`), one Nest Hub, a shopping list, and since 2026-12-02 an Apple TV 4K and a Wemo 3-way light switch. The Apple TV paired once its current address was entered by hand (the first attempt used an address that did not answer). The Wemo switch appeared after the halo's firewall was opened to it and the integration reloaded.

| Piece | State |
|---|---|
| Route on the halo | Done. With the hub's key: read screens, switches, lights, weather, to-do lists; switch a screen, switch or light on or off; ask for a forecast. Everything else is refused (tested: other entities, other services, no key) |
| `hub.py` | Done and deployed. `/api/home` feeds the cards; each question carries weather and device states; on/off is checked by `hub.py`, not left to the model |
| Dashboard cards | Done and deployed: weather and one card per device on the family page. Hidden while Home Assistant does not answer |
| Tests | Against the real agent with a stand-in Home Assistant: weather, umbrella, what is playing, is the light on, on and off for lights and screens all worked. Found and fixed on the way: the on/off marker leaking into the spoken reply, a question ("is the light on?") flipping the light, a device with unknown state being switched, and the model saying "off" when asked for "on" |
| Home Assistant token | Stored on the halo 2026-12-02. Live: the cards show the real weather and both Nest Hubs, and the deployed assistant answered weather and "is it on" questions from real data. Switching a real device on or off has not been tried yet |
| Forecast | The assistant gets the next five days, so "what is the weather tomorrow?" and "will it rain this weekend?" work (checked on real data 2026-12-02). The weather card shows tomorrow |
| Proxy headers | Home Assistant refused requests arriving through Caddy until the forwarded headers were stripped on that route |
| Cluster | `HA_API_KEY` is in `hub-secrets`; `config.json` lists `weather.home`, the Apple TV, the Wemo switch and the Nest Hub, with control on |
| Stale Nest Hub entry | Home Assistant lists two Nest Hubs but only one exists (192.0.2.210, entity `media_player.nest_hub`). `media_player.living_room_display` is a leftover from before the hub got a new identity; it is not on the dashboard and can be deleted in Home Assistant |

Next: try on/off by voice on the real Apple TV and Wemo switch; reserve both devices' addresses in the router. Later: a Nest thermostat (needs Google's paid Device Access setup, or Matter if the model supports it), shopping list card, where Home Assistant should live (decision 2), and HTTPS for its own page.
