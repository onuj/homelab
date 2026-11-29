# Hermes Agent on GMKtec EVO-X2 (Ryzen AI Max+ 395, 128 GB)

Researched 2026-11-29 from the Hermes docs and community Strix Halo benchmarks. Nothing here was run on your machine: check flags with `--help` and benchmark your own box before trusting the speeds.

## The stack

| Layer | Choice | Why |
|---|---|---|
| OS | Ubuntu Server 24.04 LTS + HWE kernel | The most-tested Strix Halo path; 26.04 is not yet qualified by the main community guide |
| Inference | llama.cpp `llama-server`, Vulkan (RADV) | Fastest token generation on this iGPU, per-slot context control, fewer surprises than Ollama |
| Model switching | llama-swap in front of llama-server | One OpenAI-compatible URL, several models |
| Agent | Hermes Agent + gateway as a system service | Slack, cron and Home Assistant all run through the gateway |
| Smart home | Home Assistant in Docker | Does the deterministic automations and the family dashboards |
| Remote access | Tailscale | Nothing exposed to the internet |

## 1. BIOS and kernel

1. BIOS: set **UMA Frame Buffer Size to 512 MB** (or the lowest offered). Memory is then given to the GPU dynamically. Leave IOMMU at default.
2. Install Ubuntu 24.04. If `uname -r` shows 6.8, install the newer kernel:
   ```bash
   sudo apt install -y linux-generic-hwe-24.04
   ```
3. Add to `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`:
   ```
   amdgpu.gttsize=131072 ttm.pages_limit=31457280 amdgpu.cwsr_enable=0
   ```
   Then `sudo update-grub`, reboot, and confirm with `cat /proc/cmdline`.
4. Use Mesa RADV, not AMDVLK. AMDVLK silently takes over and costs roughly 39% prompt speed. Remove it or always set `AMD_VULKAN_ICD=RADV`.

The community guide has a `setup.sh` that does steps 2 to 4, but it edits GRUB and has no rollback. Doing it by hand is safer.

## 2. Models

Dense models are slow on this hardware (a 70B dense model measured under 5 tok/s). Mixture-of-experts models are the ones that work well.

| Role | Model | Measured speed | Notes |
|---|---|---|---|
| **Hermes default** | Qwen3.6 35B-A3B, Q4_K_M | about 62 tok/s | Tool calls, vision, 256K context. Best speed and tool-use balance |
| Hard reasoning and coding | gpt-oss-120b, MXFP4 | about 55 tok/s | Top coding accuracy in one benchmark (9/10), but one tester found its tool calling weak. Use for questions, not as the agent brain |
| Coding agent | Qwen3-Coder-Next 80B-A3B | 27 to 40 tok/s | Text only |
| Fast helper | Qwen3-Coder 30B-A3B, Q4 | about 100 tok/s | Quick, but scored 5/10 on the same coding benchmark |

Qwen3.6 (roughly 22 GB) and gpt-oss-120b (roughly 63 GB) should fit in memory together, leaving room for the OS and Home Assistant. Those sizes are from memory, so check the file sizes when you download. Keeping both loaded matters because a large model can take 1 to 2 minutes to load.

The Hermes docs themselves recommend `gemma4:31b` for tool calling. It is a dense model, so expect it to be much slower here; try it if Qwen3.6 misfires on tools.

## 3. llama.cpp

```bash
sudo apt install -y git cmake build-essential libvulkan-dev glslc
git clone https://github.com/ggml-org/llama.cpp && cd llama.cpp
cmake -B build -DGGML_VULKAN=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build -j$(nproc)
```

Start with one model and get it stable before adding more:

```bash
AMD_VULKAN_ICD=RADV ./build/bin/llama-server \
  -m ~/models/qwen3.6-35b-a3b-Q4_K_M.gguf \
  --alias qwen3.6 --host 127.0.0.1 --port 8080 \
  -ngl 999 -fa on -c 131072 -np 1 --jinja
```

Three flags matter for Hermes:
- `--jinja` is required for tool calling.
- Hermes needs **at least 64K context per session** and rejects less.
- `-np 1`: context is divided across slots, so `-c 64000 -np 4` gives each slot only 16K and fails. Raise `-np` only if you raise `-c` to match.

Check the result at `http://127.0.0.1:8080/props`, then run it as a systemd service.

**Adding the other models:** put [llama-swap](https://github.com/mostlygeek/llama-swap) on port 8080 and let it launch one `llama-server` per model. Use its `groups` feature to keep Qwen3.6 and gpt-oss-120b loaded together, and `ttl` to unload the occasional ones. Follow its README for the config format.

## 4. Hermes Agent

```bash
curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash
```

`~/.hermes/config.yaml`:
```yaml
model:
  default: "qwen3.6"
  provider: "custom"
  base_url: "http://localhost:8080/v1"
```

`~/.hermes/.env`:
```
HERMES_API_TIMEOUT=1800
```

Optional: add a `fallback_providers:` entry (for example OpenRouter) so a cloud model takes over when the local one fails. Leave it out for a fully offline box.

Run the gateway at boot. Cron jobs only fire while it is running:
```bash
sudo hermes gateway install --system
```

## 5. Slack and scheduled messages

Slack uses Socket Mode, so no public URL or port forwarding is needed.

1. `hermes slack manifest --agent-view --write` creates `~/.hermes/slack-manifest.json`. Create a Slack app from it at api.slack.com.
2. Put the tokens in `~/.hermes/.env`:
   ```
   SLACK_BOT_TOKEN=xoxb-...
   SLACK_APP_TOKEN=xapp-...
   SLACK_ALLOWED_USERS=U01ABC2DEF3
   SLACK_HOME_CHANNEL=C01234567890
   ```
   `SLACK_ALLOWED_USERS` (member IDs) is mandatory; the gateway denies everyone without it.
3. Invite the bot to the channel, restart the gateway.

Scheduled jobs:
```bash
hermes cron create "0 7 * * 1-5" "Summarise today's family calendar, school events and appointments. List anything needing action." --deliver slack --name morning-brief
hermes cron list
hermes cron run morning-brief
```
Each job runs in a fresh session with no memory of earlier chats, so write prompts that stand alone. `--deliver slack` posts to the home channel.

## 6. Home automation

- Run Home Assistant in Docker on the same box.
- `hermes plugins install homeassistant` connects Hermes over WebSocket. It can receive device state changes and send notifications back.
- Keep the split clear: **Home Assistant runs the rules** (lights, schedules, sensors), which must work even if the model is down. **Hermes handles the fuzzy part**: "is anything left on?", summaries, deciding what is worth a Slack message.

## 7. Family dashboard

Build it in Home Assistant rather than a separate app:
- Add each family calendar with the Google Calendar or CalDAV integration. Most school calendars offer an iCal link that the Remote Calendar integration can subscribe to.
- Make a dashboard with calendar, weather and to-do cards, and show it on a wall tablet in kiosk mode.
- Have Hermes add to it: a cron job that reads school emails and creates calendar events, plus the morning Slack brief above.

## 8. Keeping it stable

- Bind llama-server and llama-swap to `127.0.0.1`. Neither has authentication. Use Tailscale to reach them from other devices.
- Pin the llama.cpp build that works, and update on purpose after re-benchmarking. Builds change speed in both directions.
- Hold kernel updates until you have checked them; a kernel update has been reported to break fan control on some Strix Halo boxes.
- Back up `~/.hermes/` (config, memory, skills, cron jobs).

## Build order

1. BIOS, Ubuntu, kernel parameters, RADV.
2. llama.cpp with Qwen3.6 only; benchmark it.
3. Hermes in the terminal until tool calls are reliable.
4. Gateway, Slack, one cron job.
5. llama-swap and the other models.
6. Home Assistant, the plugin, dashboards.

## Sources

- [Hermes: local Ollama setup](https://hermes-agent.nousresearch.com/docs/guides/local-ollama-setup)
- [Hermes: messaging gateway](https://hermes-agent.nousresearch.com/docs/user-guide/messaging/)
- [Hermes: Slack](https://hermes-agent.nousresearch.com/docs/user-guide/messaging/slack)
- [Hermes: cron](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron)
- [Hermes: Home Assistant](https://hermes-agent.nousresearch.com/docs/user-guide/messaging/homeassistant)
- [Strix Halo guide (hogeheer499)](https://github.com/hogeheer499-commits/strix-halo-guide/blob/main/README.md)
- [Strix Halo local agents (Shoresh613)](https://github.com/Shoresh613/strix-halo-local-agents)
- [Coding benchmark on Strix Halo (soothill.io)](https://www.soothill.io/blog/2026/08/14/coding-model-benchmark-strix-halo/)
- [Best models for 128 GB (kingy.ai)](https://kingy.ai/blog/best-local-ai-models-128gb/)
- [llama.cpp on Strix Halo: ROCm and Vulkan](https://howquant.dev/guides/llama-cpp-strix-halo/)
