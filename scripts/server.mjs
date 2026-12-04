#!/usr/bin/env node
/**
 * ask-chat-mcp: Zero-dependency MCP stdio server for browsing, searching,
 * and reading local Google Antigravity conversation transcripts & artifacts.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_INFO = {
  name: "ask-chat-mcp",
  version: "0.1.0",
};

const DEFAULT_SURFACES = [
  { surface: "antigravity", dir: path.join(os.homedir(), ".gemini", "antigravity", "brain") },
  { surface: "antigravity-ide", dir: path.join(os.homedir(), ".gemini", "antigravity-ide", "brain") },
  { surface: "antigravity-cli", dir: path.join(os.homedir(), ".gemini", "antigravity-cli", "brain") },
];

function getBrainRoots() {
  const custom = process.env.ANTIGRAVITY_BRAIN_DIRS;
  if (custom && custom.trim()) {
    return custom
      .split(path.delimiter)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((dir, i) => ({ surface: `custom-${i}`, dir }));
  }
  return DEFAULT_SURFACES;
}

function cleanUserContent(raw) {
  if (!raw || typeof raw !== "string") return "";
  const match = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const text = match ? match[1] : raw;
  return text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
    .trim();
}

function truncate(str, maxLen) {
  if (!str) return "";
  const clean = str.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(0, maxLen - 1)) + "…";
}

function extractPathsFromToolCalls(toolCalls, pathSet) {
  if (!Array.isArray(toolCalls)) return;
  const pathKeys = ["Path", "path", "TargetFile", "DirectoryPath", "SearchPath", "AbsolutePath", "FilePath", "cwd"];
  for (const call of toolCalls) {
    const args = call?.args || call?.arguments;
    if (!args || typeof args !== "object") continue;
    for (const key of pathKeys) {
      const val = args[key];
      if (typeof val === "string" && val.trim() && !val.includes("/.gemini/antigravity/builtin/")) {
        pathSet.add(val.trim());
      }
    }
  }
}

function listArtifacts(convDir) {
  try {
    const entries = fs.readdirSync(convDir, { withFileTypes: true });
    const artifacts = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "scratch") continue;
      if (entry.isFile()) {
        artifacts.push(entry.name);
      }
    }
    return artifacts.sort();
  } catch {
    return [];
  }
}

function discoverConversations() {
  const results = [];
  const seenIds = new Set();

  for (const { surface, dir } of getBrainRoots()) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const convId = entry.name;
      if (seenIds.has(convId)) continue;

      const convDir = path.join(dir, convId);
      const compactPath = path.join(convDir, ".system_generated", "logs", "transcript.jsonl");
      const fullPath = path.join(convDir, ".system_generated", "logs", "transcript_full.jsonl");
      const transcriptPath = fs.existsSync(compactPath)
        ? compactPath
        : fs.existsSync(fullPath)
          ? fullPath
          : null;

      if (!transcriptPath) continue;

      try {
        const stat = fs.statSync(transcriptPath);
        seenIds.add(convId);
        results.push({
          conversation_id: convId,
          surface,
          convDir,
          transcriptPath,
          fullTranscriptPath: fs.existsSync(fullPath) ? fullPath : transcriptPath,
          mtimeMs: stat.mtimeMs,
          updated_at: stat.mtime.toISOString(),
        });
      } catch {
        continue;
      }
    }
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

function parseTranscriptSteps(transcriptPath, { relevantOnly = false } = {}) {
  let raw;
  try {
    raw = fs.readFileSync(transcriptPath, "utf8");
  } catch {
    return [];
  }
  const steps = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      relevantOnly &&
      !trimmed.includes('"USER_INPUT"') &&
      !trimmed.includes('"PLANNER_RESPONSE"')
    ) {
      continue;
    }
    try {
      steps.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed/partial trailing line if a chat is actively writing
    }
  }
  return steps;
}

function summarizeConversationMeta(conv) {
  const steps = parseTranscriptSteps(conv.transcriptPath, { relevantOnly: true });
  const userMessages = [];
  const pathSet = new Set();

  for (const step of steps) {
    if (step.type === "USER_INPUT") {
      const cleaned = cleanUserContent(step.content);
      if (cleaned) userMessages.push(cleaned);
    }
    if (step.tool_calls) {
      extractPathsFromToolCalls(step.tool_calls, pathSet);
    }
  }

  const artifacts = listArtifacts(conv.convDir);
  return {
    conversation_id: conv.conversation_id,
    surface: conv.surface,
    updated_at: conv.updated_at,
    turn_count: userMessages.length,
    first_user_message: truncate(userMessages[0] || "", 220),
    last_user_message: truncate(userMessages[userMessages.length - 1] || "", 220),
    detected_paths: Array.from(pathSet).slice(0, 15),
    artifacts,
  };
}

function handleListChats(args = {}) {
  const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 50);
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const excludeId = typeof args.exclude_conversation_id === "string" ? args.exclude_conversation_id.trim() : "";

  const convs = discoverConversations();
  const out = [];

  for (const conv of convs) {
    if (excludeId && conv.conversation_id === excludeId) continue;
    const meta = summarizeConversationMeta(conv);
    if (meta.turn_count === 0) continue;

    if (query) {
      const haystack = [
        meta.conversation_id,
        meta.first_user_message,
        meta.last_user_message,
        ...meta.detected_paths,
        ...meta.artifacts,
      ]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(query)) continue;
    }

    out.push(meta);
    if (out.length >= limit) break;
  }

  return {
    count: out.length,
    chats: out,
  };
}

function handleSearchChats(args = {}) {
  const rawQuery = typeof args.query === "string" ? args.query.trim() : "";
  if (!rawQuery) {
    throw new Error("Missing required parameter: query");
  }
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);
  const excludeId = typeof args.exclude_conversation_id === "string" ? args.exclude_conversation_id.trim() : "";
  const terms = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (terms.length === 0) {
    throw new Error("Query must contain at least one search term (2+ characters)");
  }

  const convs = discoverConversations();
  const scored = [];

  for (const conv of convs) {
    if (excludeId && conv.conversation_id === excludeId) continue;
    let rawLower;
    try {
      rawLower = fs.readFileSync(conv.transcriptPath, "utf8").toLowerCase();
    } catch {
      continue;
    }
    if (!terms.some((t) => rawLower.includes(t))) continue;

    const steps = parseTranscriptSteps(conv.transcriptPath, { relevantOnly: true });
    if (steps.length === 0) continue;

    let score = 0;
    const matchedTerms = new Set();
    const snippets = [];
    const userMessages = [];
    const pathSet = new Set();

    for (const step of steps) {
      if (step.tool_calls) {
        extractPathsFromToolCalls(step.tool_calls, pathSet);
      }

      let text = "";
      let role = "";
      if (step.type === "USER_INPUT") {
        text = cleanUserContent(step.content);
        if (text) userMessages.push(text);
        role = "user";
      } else if (step.type === "PLANNER_RESPONSE" && typeof step.content === "string") {
        text = step.content.trim();
        role = "assistant";
      } else {
        continue;
      }

      if (!text) continue;
      const lower = text.toLowerCase();
      let stepHits = 0;

      for (const term of terms) {
        if (lower.includes(term)) {
          matchedTerms.add(term);
          stepHits += role === "user" ? 3 : 1;
        }
      }

      if (stepHits > 0) {
        score += stepHits;
        if (snippets.length < 3) {
          const firstTerm = terms.find((t) => lower.includes(t));
          const idx = firstTerm ? lower.indexOf(firstTerm) : 0;
          const start = Math.max(0, idx - 80);
          const end = Math.min(text.length, idx + 180);
          const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
          snippets.push({
            role,
            step_index: step.step_index,
            excerpt: (start > 0 ? "…" : "") + slice + (end < text.length ? "…" : ""),
          });
        }
      }
    }

    // Also match detected paths and artifact names
    const pathBlob = Array.from(pathSet).join("\n").toLowerCase();
    for (const term of terms) {
      if (pathBlob.includes(term)) {
        matchedTerms.add(term);
        score += 2;
      }
    }

    if (score > 0) {
      // Bonus for matching all terms
      if (matchedTerms.size === terms.length) score += 10;
      scored.push({
        score,
        matched_terms: Array.from(matchedTerms),
        conversation_id: conv.conversation_id,
        surface: conv.surface,
        updated_at: conv.updated_at,
        turn_count: userMessages.length,
        first_user_message: truncate(userMessages[0] || "", 180),
        detected_paths: Array.from(pathSet).slice(0, 15),
        artifacts: listArtifacts(conv.convDir),
        snippets,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || (a.updated_at < b.updated_at ? 1 : -1));
  const top = scored.slice(0, limit);

  return {
    query: rawQuery,
    count: top.length,
    matches: top,
  };
}

function findConversationById(conversationId) {
  if (!conversationId || typeof conversationId !== "string") {
    throw new Error("Missing required parameter: conversation_id");
  }
  const needle = conversationId.trim();
  const convs = discoverConversations();
  const exact = convs.find((c) => c.conversation_id === needle);
  if (exact) return exact;

  // Support unique prefix lookup
  const prefixMatches = convs.filter((c) => c.conversation_id.startsWith(needle));
  if (prefixMatches.length === 1) return prefixMatches[0];
  if (prefixMatches.length > 1) {
    throw new Error(
      `Ambiguous conversation_id prefix "${needle}". Matches: ${prefixMatches
        .slice(0, 5)
        .map((c) => c.conversation_id)
        .join(", ")}`
    );
  }
  throw new Error(`Conversation not found: ${needle}`);
}

function handleReadChat(args = {}) {
  const conv = findConversationById(args.conversation_id);
  const mode = ["summary", "recent", "full"].includes(args.mode) ? args.mode : "summary";
  const maxChars = Math.min(Math.max(Number(args.max_chars) || 12000, 1000), 60000);
  const includeToolCalls = Boolean(args.include_tool_calls);

  const steps = parseTranscriptSteps(conv.transcriptPath, { relevantOnly: true });
  const pathSet = new Set();
  const messages = [];

  for (const step of steps) {
    if (step.tool_calls) {
      extractPathsFromToolCalls(step.tool_calls, pathSet);
    }

    if (step.type === "USER_INPUT") {
      const text = cleanUserContent(step.content);
      if (text) {
        messages.push({
          step_index: step.step_index,
          role: "user",
          created_at: step.created_at,
          content: text,
        });
      }
    } else if (step.type === "PLANNER_RESPONSE") {
      const content = typeof step.content === "string" ? step.content.trim() : "";
      const toolSummary =
        includeToolCalls && Array.isArray(step.tool_calls) && step.tool_calls.length > 0
          ? step.tool_calls.map((tc) => ({
              name: tc.name,
              args: tc.args || tc.arguments,
            }))
          : undefined;

      if (content || toolSummary) {
        const entry = {
          step_index: step.step_index,
          role: "assistant",
          created_at: step.created_at,
        };
        if (content) entry.content = content;
        if (toolSummary) entry.tool_calls = toolSummary;
        messages.push(entry);
      }
    }
  }

  let selected = messages;
  if (mode === "recent" && messages.length > 12) {
    selected = messages.slice(-12);
  } else if (mode === "summary" && messages.length > 16) {
    // Keep opening context + most recent exchanges
    selected = [...messages.slice(0, 4), { role: "system", content: `... (${messages.length - 14} earlier messages omitted) ...` }, ...messages.slice(-10)];
  }

  // Enforce character budget cleanly
  let usedChars = 0;
  const trimmedMessages = [];
  let truncatedOutput = false;

  for (const msg of selected) {
    const serialized = JSON.stringify(msg);
    if (usedChars + serialized.length > maxChars) {
      const remaining = maxChars - usedChars;
      if (remaining > 300 && typeof msg.content === "string") {
        trimmedMessages.push({
          ...msg,
          content: msg.content.slice(0, remaining - 150) + "… [truncated]",
        });
      }
      truncatedOutput = true;
      break;
    }
    usedChars += serialized.length;
    trimmedMessages.push(msg);
  }

  return {
    conversation_id: conv.conversation_id,
    surface: conv.surface,
    updated_at: conv.updated_at,
    total_messages: messages.length,
    mode,
    truncated: truncatedOutput,
    detected_paths: Array.from(pathSet).slice(0, 30),
    artifacts: listArtifacts(conv.convDir),
    messages: trimmedMessages,
  };
}

function handleReadChatArtifact(args = {}) {
  const conv = findConversationById(args.conversation_id);
  const filename = typeof args.filename === "string" ? args.filename.trim() : "";
  if (!filename) {
    throw new Error("Missing required parameter: filename");
  }
  const maxChars = Math.min(Math.max(Number(args.max_chars) || 16000, 1000), 60000);

  const resolvedRoot = path.resolve(conv.convDir);
  const resolvedTarget = path.resolve(conv.convDir, filename);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Invalid artifact filename: path traversal is not allowed");
  }
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    throw new Error(`Artifact not found: ${filename}`);
  }

  const content = fs.readFileSync(resolvedTarget, "utf8");
  const isTruncated = content.length > maxChars;
  return {
    conversation_id: conv.conversation_id,
    filename,
    truncated: isTruncated,
    content: isTruncated ? content.slice(0, maxChars) + "\n… [truncated]" : content,
  };
}

const TOOLS = [
  {
    name: "list_chats",
    description:
      "List recent local Antigravity conversations (most recent first) with their first/last user prompts, detected workspace/file paths, and artifacts.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional case-insensitive substring filter on prompts, paths, or artifact names.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of chats to return (default 15, max 50).",
        },
        exclude_conversation_id: {
          type: "string",
          description: "Optional conversation ID to exclude (e.g., the current chat).",
        },
      },
    },
  },
  {
    name: "search_chats",
    description:
      "Full-text keyword search across local Antigravity conversation transcripts and file paths. Returns ranked chats with matching excerpts.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keywords describing the target conversation (e.g., 'website animation hero').",
        },
        limit: {
          type: "integer",
          description: "Maximum number of matching chats to return (default 10, max 30).",
        },
        exclude_conversation_id: {
          type: "string",
          description: "Optional conversation ID to exclude (e.g., the current chat).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "read_chat",
    description:
      "Read messages, detected file/project paths, and artifact list from a specific Antigravity conversation by ID (or unique ID prefix).",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: {
          type: "string",
          description: "Conversation UUID (or unique prefix) from list_chats or search_chats.",
        },
        mode: {
          type: "string",
          enum: ["summary", "recent", "full"],
          description: "summary (opening + recent messages, default), recent (last 12 messages), or full.",
        },
        max_chars: {
          type: "integer",
          description: "Maximum character budget for returned messages (default 12000, max 60000).",
        },
        include_tool_calls: {
          type: "boolean",
          description: "Include tool call names and arguments in assistant steps (default false).",
        },
      },
      required: ["conversation_id"],
    },
  },
  {
    name: "read_chat_artifact",
    description: "Read a specific markdown/text artifact file saved inside a conversation's brain directory.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: {
          type: "string",
          description: "Conversation UUID (or unique prefix).",
        },
        filename: {
          type: "string",
          description: "Artifact filename from the conversation's artifacts list.",
        },
        max_chars: {
          type: "integer",
          description: "Maximum characters to return (default 16000, max 60000).",
        },
      },
      required: ["conversation_id", "filename"],
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function handleRequest(req) {
  const { id, method, params } = req;

  // Notifications have no id and must not receive a response
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      let result;

      if (toolName === "list_chats") {
        result = handleListChats(toolArgs);
      } else if (toolName === "search_chats") {
        result = handleSearchChats(toolArgs);
      } else if (toolName === "read_chat") {
        result = handleReadChat(toolArgs);
      } else if (toolName === "read_chat_artifact") {
        result = handleReadChatArtifact(toolArgs);
      } else {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
            isError: true,
          },
        });
        return;
      }

      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      });
      return;
    }

    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    if (method === "tools/call") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }],
          isError: true,
        },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err?.message || String(err) },
      });
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req);
  } catch (err) {
    process.stderr.write(`[ask-chat-mcp] Failed to parse JSON-RPC line: ${err?.message}\n`);
  }
});
