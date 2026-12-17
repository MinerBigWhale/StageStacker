# Stage Stacker

[![Build and test status](https://github.com/MinerBigWhale/StageStacker/actions/workflows/node.js.yml/badge.svg)](https://github.com/MinerBigWhale/StageStacker/actions/workflows/node.js.yml)

**Stage Stacker** is a multimedia show-control system for live performance and technical production. It organizes audio and video cues into a dynamic timeline, manages automatic cue transitions, and plays media in full screen using **MPV**.

---

## Key Features

### Stacks and Media
- **`.stack` format**: A complete ZIP archive containing `show.json` and its associated media for easy sharing .
- **Automatic pruning**: When saving, only media used by cues is included to keep stack files smaller.
- **File picker**: Upload media files through the UI into the stack's media folder.
- **Network streams and online video**: `StreamPlugin` plays URLs supported by MPV, including YouTube videos through yt-dlp.

### Playback Engine
- **Cue chaining**:
  - **Manually**: Waits for a user action.
  - **With Previous**: Starts at the same time as the previous cue (optionally after a delay).
  - **After Previous**: Starts when the previous media finishes (optionally after a delay).
- **Automatic metadata extraction**: Reads media duration, codec, and resolution through FFmpeg/FFprobe.

### Output and Blackout
- **Full-screen mode**: Globally enables the "ON AIR" mode and selects an output display (1–4).
- **Persistent blackout**: An MPV black screen covers the output between videos to hide the desktop.
- **Dynamic state propagation**: The engine propagates full-screen state to each plugin.

### User Interface
- **Waterfall timeline**: Visualizes cue timing based on actual media durations.
- **Dynamic editing**: Plugin-generated configuration panels are organized into tabs.
- **Grid layout**: A responsive interface built with CSS Grid.

![Stage Stacker control interface showing the cue timeline and media controls](docs/images/stage-stacker-ui.png)
---
## System Requirements

Stage Stacker requires the following system tools to be available on `PATH`:

- **Node.js 16 or newer** and npm, to run the server and install its dependencies.
- **MPV**, to play media.
- **FFmpeg and FFprobe**, to read media metadata.
- **yt-dlp**, used by MPV to play online videos, including YouTube.
- **Git**, only needed to clone the repository using the commands below.

### Windows

Run these commands in PowerShell to install the tools with WinGet:

```powershell
winget install --id Git.Git --exact --accept-source-agreements --accept-package-agreements
winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
winget install --id shinchiro.mpv --exact --accept-source-agreements --accept-package-agreements
winget install --id Gyan.FFmpeg --exact --accept-source-agreements --accept-package-agreements
winget install --id yt-dlp.yt-dlp --exact --accept-source-agreements --accept-package-agreements
```

Close and reopen the terminal so it reloads `PATH`.

#### Allow access from other computers on a private or domain network

The server listens on port `3000` by default. To allow inbound connections on private and domain networks, open **PowerShell as Administrator** and run:

```powershell
New-NetFirewallRule -DisplayName "Stage Stacker" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 -Profile Domain,Private
```

This rule does not allow access through the Public network profile. To remove it later, run:

```powershell
Remove-NetFirewallRule -DisplayName "Stage Stacker"
```

Start Stage Stacker, then open `http://<server-ip>:3000` from another computer on the allowed network. If you set a custom `PORT`, use that port in the firewall rule and URL. Media is played on the server, not on the client.

### Linux (Debian / Ubuntu)

Run these commands in a terminal to install the tools with APT:

```bash
sudo apt update
sudo apt install -y git nodejs npm mpv ffmpeg yt-dlp
```

Check that `node --version` reports Node.js 16 or newer. If your distribution provides an older version, install a newer Node.js version from an APT source suitable for your distribution before continuing.

---

## Install and Run

```bash
# Clone the repository
git clone https://github.com/MinerBigWhale/StageStacker.git
cd StageStacker

# Install JavaScript dependencies from the lockfile
npm ci

# Start the server
npm start
```

Before starting, verify that the required commands are available: `node --version`, `npm --version`, `mpv --version`, `ffmpeg -version`, `ffprobe -version`, and `yt-dlp --version`.

Open the UI at `http://localhost:3000`.

## Tests

Run the test suite with `npm test`. MPV processes and FFprobe calls are simulated; API routes and UI rendering are tested locally. No media or external services are required.

---

## Project Structure

```text
├── src/
│   ├── plugins/       # Cue plugins (audio, video, streams, and more)
│   ├── public/        # Web UI assets
│   ├── BasePlugin.js  # Base class for cues
│   ├── PlaybackEngine.js
│   ├── StackManager.js
│   └── index.js       # Express API and WebSocket server
├── stacks/            # .stack show files
├── test/              # Automated tests
└── package.json
```

---

## Creating Your Own Plugin

Plugins are CommonJS classes that extend `BasePlugin`. Create a file under `src/plugins/`, implement the cue lifecycle, and expose any plugin-specific settings through `getUiConfig()`.

For example, `src/plugins/MessagePlugin.js`:

```js
const BasePlugin = require('../BasePlugin');

class MessagePlugin extends BasePlugin {
  constructor(config = {}) {
    super(config);
    this.message = config.message ?? 'Hello from a custom cue';
  }

  async start() {
    console.log(`[${this.name}] ${this.message}`);
    this.onComplete();
  }

  async stop() {}
  async pause() {}
  async resume() {}

  serialize() {
    return {
      ...super.serialize(),
      type: 'MessagePlugin',
      message: this.message,
    };
  }

  getUiColor() {
    return '#6a4c93';
  }

  getUiIcon() {
    return '💬';
  }

  getUiConfig() {
    return {
      tabs: [
        ...super.getUiConfig().tabs,
        {
          label: 'Content',
          fields: [
            { key: 'message', label: 'Message', type: 'text' },
          ],
        },
      ],
    };
  }
}

module.exports = MessagePlugin;
```

Register the class in the `StackManager.registerCueClasses()` object in `src/index.js`:

```js
MessagePlugin: require('./plugins/MessagePlugin'),
```

The plugin will then appear in the UI's add-cue buttons. `start()` should call `this.onComplete()` when the cue has finished; plugins that keep running should stop their process in `stop()` and implement `pause()` and `resume()` if they support those controls. Add plugin tests and run them with `npm test`.