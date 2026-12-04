# Ask Chat — Antigravity Plugin

Bridge context and hand off tasks across your local Google Antigravity conversations using `/ask-chat`.

## What it does

When you're in **Chat B** (for example, figuring out optimal video specs for an animated wallpaper) and want to act on something from **Chat A** (for example, a website animation you built earlier), just type:

```text
/ask-chat tell the website animation chat to export an MP4 with these specs
```

`ask-chat` will:
1. Search your local Antigravity conversation transcripts (`~/.gemini/antigravity/brain/`, `antigravity-ide/brain/`, `antigravity-cli/brain/`).
2. Extract Chat A's project directory, files, artifacts, and key decisions.
3. Either answer directly (for read-only questions) or launch a built-in subagent seeded with **Chat A's context + Chat B's requirements** to complete the task and return the output to you in Chat B.

## Requirements

- **Node.js** (18+) — zero external npm dependencies.
- Works on Linux, macOS, and Windows across Antigravity 2.0, Antigravity IDE, and Antigravity CLI.

## Installation

### Option 1: Antigravity CLI
```bash
agy plugin install https://github.com/xarv0/ask-chat
```

### Option 2: Manual install (Antigravity 2.0 / IDE)
Clone or copy this folder into your global Antigravity plugins directory:

```bash
git clone https://github.com/xarv0/ask-chat.git ~/.gemini/config/plugins/ask-chat
```

Then **restart Antigravity** so the new plugin is discovered.

## Bundled Components

- **Slash Command / Skill:** `/ask-chat` (`skills/ask-chat/SKILL.md`)
- **MCP Server:** `ask-chat-mcp` (`scripts/server.mjs`) exposing:
  - `list_chats` — list recent conversations with prompts, detected paths, and artifacts
  - `search_chats` — keyword search across transcripts and file paths
  - `read_chat` — read a conversation (`summary`, `recent`, or `full`)
  - `read_chat_artifact` — read an artifact file from a conversation's brain directory

## Notes

- **Privacy:** Everything runs 100% locally via stdio; no data leaves your machine.
- **Cross-workspace permissions:** If Chat A's project directory is outside Chat B's active workspace, Antigravity's **Non-Workspace File Access** setting (`allow` / `ask` / `deny`) applies when editing or running commands there.
- **Custom brain paths:** Set `ANTIGRAVITY_BRAIN_DIRS` (path-delimiter separated) in `mcp_config.json` env if your Antigravity brain directories live in a non-standard location.
