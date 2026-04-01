# Codex App Patcher

Unlock hidden features in OpenAI Codex Desktop (Electron) with one click.

## Features

- **DevTools** — Enable Chromium DevTools in all build channels (including Prod/PublicBeta)
- **Edit Any User Message** — Remove the "last message only" restriction, edit any user message in the conversation history
- **Edit Assistant Messages** — Directly modify assistant response text in-place (persisted to JSONL), with native UI integrated next to the copy button
- **Multi-turn Rollback** — Edit an earlier user message and rollback N turns instead of just 1

## How It Works

1. Extracts `app.asar` from the Codex WindowsApps installation
2. Applies patches to the extracted source (frontend, backend, preload, main process)
3. Repacks into a portable copy with Electron fuses flipped (bypasses asar integrity checks)
4. Launches the patched version via a local launcher script

The original installation is **never modified** — all changes live in a local `codex-portable/` directory.

## Requirements

- Windows 10/11
- [Node.js](https://nodejs.org/) (v18+)
- OpenAI Codex Desktop installed from Microsoft Store

## Quick Start

### Option A: One-Click

Double-click **`patch-and-launch.bat`** — it patches and launches automatically.

### Option B: Manual

```bash
# Patch (auto-detects Codex install path)
node patch-codex.js

# Launch
launch-codex-patched.bat
```

### Options

```bash
node patch-codex.js --dry-run        # Preview only, no files written
node patch-codex.js --asar <path>    # Specify app.asar path manually
```

## After Codex Updates

Just re-run the patcher:

```bash
node patch-codex.js
```

It will detect the new version and rebuild the portable copy.

## Files

| File | Description |
|------|-------------|
| `patch-codex.js` | Main patcher script — extracts, patches, repacks |
| `patch-and-launch.bat` | One-click: patch + launch |
| `launch-codex-patched.bat` | Launch the patched version only |

## Patches Applied

| # | Target | Description |
|---|--------|-------------|
| 1 | `product-name-*.js` | Enable DevTools for all channels |
| 2 | `main*.js` | Enable DevTools (fallback pattern) |
| 3 | `index-*.js` | Remove user message edit restrictions |
| 4 | `app-server-manager-hooks-*.js` | Multi-turn rollback for user edits |
| 5 | `app-server-manager-hooks-*.js` | Expose conversation manager globally |
| 6 | `main*.js` | IPC handler for assistant message editing |
| 7 | `preload.js` | Expose assistant edit IPC to renderer |
| 8 | `index-*.js` | Assistant edit inline UI component |
| 9 | `index-*.js` | Pencil icon next to copy button |

## Disclaimer

This tool is for personal use and educational purposes. Use at your own risk. Not affiliated with OpenAI.

## License

MIT
