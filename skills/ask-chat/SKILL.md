---
name: ask-chat
description: >-
  Search and read another Antigravity conversation and optionally delegate a
  task using that conversation's context, files, and decisions combined with the
  current conversation's constraints. Use when the user invokes /ask-chat or
  asks to pull context from, link, or hand off work to another chat.
---

# Ask Chat (`/ask-chat`)

Bridge context and delegate tasks across Antigravity conversations without
leaving the current chat.

## Workflow

### Step 1: Understand the Request
Identify three things from the user's prompt and the current conversation:
1. **Target chat (Chat A):** Topic, keywords, project name, or conversation ID
   the user is referring to.
2. **Current context (Chat B):** Any specs, constraints, decisions, or outputs
   from the *current* chat that need to be passed along (e.g., hardware limits,
   target resolution/FPS/codec, API schema, bug details).
3. **Intent:**
   * **Read-only** — the user just wants information, a summary, or file paths
     from Chat A.
   * **Action / Handoff** — the user wants work performed using Chat A's project
     files and decisions (e.g., *"tell the website animation chat to export an
     MP4 matching these specs"*).

### Step 2: Locate Chat A
Use the `ask-chat-mcp` tools to find the target conversation:
* Call `search_chats` with descriptive keywords from the user's request, passing
  your current conversation ID as `exclude_conversation_id` when known.
* If the user says *"my previous chat"* or *"list my chats"*, call `list_chats`
  instead.
* If multiple conversations are plausible matches and it is ambiguous which one
  the user means, stop and ask the user to pick one, linking each candidate as
  `[<short label>](conversation://<conversation-id>)`.

### Step 3: Read Chat A's Context
Call `read_chat` on the matched `conversation_id`:
* Start with `mode: "summary"` and `include_tool_calls: true` so you capture the
  project directory, edited files, and key decisions without flooding context.
* If specific details are missing, call `read_chat` with `mode: "full"` or
  `read_chat_artifact` for relevant artifacts listed in `artifacts`.

### Step 4: Answer or Delegate
* **If Read-Only:**
  Answer the user directly using Chat A's context, citing the conversation as
  `[<label>](conversation://<conversation-id>)` and linking relevant files with
  `file://` links.
* **If Action / Handoff:**
  1. Launch a subagent using `invoke_subagent` (`TypeName: "self"`, with a clear
     `Role` like `"Website Animation Exporter"`).
  2. Write a self-contained `Prompt` for the subagent that includes:
     * The exact **project directory and file paths** discovered from Chat A.
     * The relevant **decisions and context** from Chat A (e.g., which animation
       or component the user liked).
     * The exact **requirements and constraints** from the current chat (Chat B).
     * Clear verification criteria and instructions to return the final output
       paths and a brief summary.
  3. Do not poll — wait for the subagent's completion message, then report the
     result to the user with clickable `file://` links to created/modified files
     and a reference to `[<label>](conversation://<conversation-id>)`.
