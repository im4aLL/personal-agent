# Personal Agent

A local-first desktop AI workspace for chats, research, and notes. Bring any OpenAI-compatible provider and keep every conversation in one searchable place.

- Website: https://personal-agent.habibhadi.com/
- Downloads: [GitHub Releases](https://github.com/im4aLL/personal-agent/releases)
- Setup guide: [docs/SETUP.md](docs/SETUP.md)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

## Why

Multiple AI subscriptions and local models normally mean scattered history and inconsistent output. Personal Agent gives you one searchable store on your disk (optional Turso sync), global instructions, reusable skills, named agents, and tags and pins instead of a flat list of untitled chats.

## Screenshots

![Chat interface](screenshots/chat.png)

![Custom agent editor](screenshots/custom-agent.png)

![Provider and agent settings](screenshots/settings.png)

![Turso database configuration](screenshots/remote-db.png)

## Installation

Download the latest release from [GitHub](https://github.com/im4aLL/personal-agent/releases) or the [website](https://personal-agent.habibhadi.com/): `.dmg` for macOS, `.msi` for Windows, and `.AppImage`, `.deb`, `.rpm`, or Arch `.pkg.tar.zst` for Linux.

```sh
# AppImage (any distro, no install)
chmod +x "Personal Agent_x.y.z_amd64.AppImage"
./"Personal Agent_x.y.z_amd64.AppImage"

# Debian / Ubuntu
sudo apt install ./Personal\ Agent_x.y.z_amd64.deb

# Fedora / RHEL / openSUSE
sudo dnf install ./Personal\ Agent-x.y.z-1.x86_64.rpm

# Arch Linux
sudo pacman -U personal-agent-x.y.z-1-x86_64.pkg.tar.zst
```

No official AUR package is published; see [AUR.md](AUR.md) to build one.

### Build from source

Requires Node.js 20+, Rust, and Tauri v2 system dependencies.

```bash
git clone https://github.com/im4aLL/personal-agent.git
cd personal-agent
npm install
npm run tauri build # or: npm run tauri dev
```

## Features

- **Chat** - Any OpenAI-compatible provider, streaming with stop, edit and regenerate, fork from any message, Markdown export, auto titles, search, tags, pins, and attachments (images, PDFs, text and code files).
- **Context management** - Live context-usage indicator, automatic and manual summarization with stale-summary invalidation, and token-usage metering.
- **Agent tools** - Web search, URL fetching, PDF creation, opt-in memory, and subagent delegation, each gated in Settings > Tool.
- **Customization** - Global custom instructions, per-conversation skills, and named agents, activated with slash commands. See [docs/SETUP.md](docs/SETUP.md#custom-instructions-skills-and-agents).
- **Data** - Local-first Turso storage with optional cloud sync, offline detection, settings export without keys, and masked API keys.
- **Appearance** - Dark, light, and system themes, fixed or fluid chat width.

## Technology Stack

Tauri v2 (Rust) + React 19 + TypeScript + Tailwind CSS/shadcn + Vercel AI SDK + Turso. See [ARCHITECTURE.md](ARCHITECTURE.md).

## License

MIT
