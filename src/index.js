import http from "node:http";
import { Client } from "discord.js-selfbot-v13";
import { parseCommand, HELP_TEXT } from "./parser.js";
import { RuleStore } from "./store.js";

const PORT = Number(process.env.PORT || 8080);
const REACT_DELAY_MS = Number(process.env.REACT_DELAY_MS || 1200);
// Only this Discord username may control auto-react rules (the owner's main account).
const COMMAND_USERNAME = (process.env.COMMAND_USERNAME || "p4xg").trim().toLowerCase();
const COMMAND_USER_ID = (process.env.COMMAND_USER_ID || "").trim();

function normalizeToken(raw) {
  let token = (raw || "").trim();
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    token = token.slice(1, -1).trim();
  }
  if (/^bot\s+/i.test(token)) token = token.replace(/^bot\s+/i, "").trim();
  return token;
}

async function validateToken(token) {
  if (token.split(".").length !== 3 || token.length < 50) {
    return "Token format looks wrong: expected a 3-part user token.";
  }
  try {
    const res = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: token },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return null;
    if (res.status === 401) return "Discord rejected this token (401). It was revoked/rotated or the account is locked. Get a fresh token; do not log out or change password after copying it.";
    if (res.status === 403) return "Discord blocked this token (403). Account may need verification, or this server IP is blocked.";
    if (res.status === 429) return "Discord rate-limited the token check (429). Wait a few minutes.";
    return `Discord token check failed with HTTP ${res.status}.`;
  } catch {
    return null; // network hiccup: let gateway login decide
  }
}

const store = new RuleStore();
let status = { connected: false, username: null, lastError: null, startedAt: new Date().toISOString() };

const server = http.createServer((req, res) => {
  if (req.url === "/healthz" || req.url === "/") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, ...status, rules: store.list().length }));
    return;
  }
  res.writeHead(404);
  res.end("not found");
});
server.listen(PORT, () => console.log(`Health server listening on port ${PORT}`));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function resolveEmoji(client, emoji) {
  const nameMatch = emoji.match(/^:(\w{2,32}):$/);
  if (!nameMatch) return emoji;
  const found = client.emojis.cache.find((e) => e.name === nameMatch[1]);
  return found ? `<${found.animated ? "a" : ""}:${found.name}:${found.id}>` : null;
}

async function handleCommand(client, message, command) {
  const reply = async (text) => {
    try {
      await message.channel.send(text);
    } catch (err) {
      console.warn("Could not send command reply:", err.message);
    }
  };

  switch (command.action) {
    case "help":
      return reply(HELP_TEXT);
    case "error":
      return reply(command.message);
    case "list": {
      const rules = store.list();
      if (rules.length === 0) return reply("Auto-react list is empty. Add one: xar add 🔥 @user");
      const lines = rules.map(
        (r) => `<@${r.userId}> → ${r.emojis.map((e) => e.emoji + (e.super ? " (super)" : "")).join(" ")}`,
      );
      return reply(["Auto-react list:", ...lines].join("\n"));
    }
    case "clear": {
      const count = await store.clear();
      return reply(`Cleared ${count} auto-react rule(s).`);
    }
    case "add": {
      const emoji = resolveEmoji(client, command.emoji);
      if (!emoji) return reply(`Server emoji ${command.emoji} not found in servers this account is in.`);
      const added = await store.add(command.userId, emoji, command.super);
      const label = emoji + (command.super ? " SUPER" : "");
      return reply(
        added
          ? `Auto-react ON: ${label} on every message from <@${command.userId}>`
          : `Already set: ${label} on <@${command.userId}>`,
      );
    }
    case "remove": {
      const emoji = command.emoji ? resolveEmoji(client, command.emoji) ?? command.emoji : null;
      const removed = await store.remove(command.userId, emoji, command.super);
      return reply(
        removed
          ? command.emoji
            ? `Removed ${command.emoji} from <@${command.userId}>`
            : `Auto-react OFF for <@${command.userId}>`
          : `No auto-react rule found for <@${command.userId}>`,
      );
    }
  }
}

async function main() {
  await store.init();

  const token = normalizeToken(process.env.DISCORD_TOKEN || process.env.DISCORD_ACCOUNT_1_TOKEN);
  if (!token) {
    status.lastError = "DISCORD_TOKEN variable is not set.";
    console.error(status.lastError);
    return; // health server stays up so Railway does not crash-loop
  }

  const validationError = await validateToken(token);
  if (validationError) {
    status.lastError = validationError;
    console.error("Token validation failed; staying offline:", validationError);
    return;
  }

  const client = new Client({ checkUpdate: false });
  let hasConnectedOnce = false;
  let reconnectAttempts = 0;

  client.on("ready", () => {
    hasConnectedOnce = true;
    reconnectAttempts = 0;
    status = { ...status, connected: true, username: client.user?.username ?? null, lastError: null };
    console.log(`Logged in as ${status.username}; auto-react rules: ${store.list().length}; commands only from @${COMMAND_USERNAME}`);
  });

  client.on("messageCreate", async (message) => {
    if (/^xar(\s|$)/i.test(message.content || "")) {
      console.log(
        `xar command seen from username=${message.author?.username} id=${message.author?.id} guild=${message.guild?.name ?? "DM"} content=${JSON.stringify(message.content)}`,
      );
    }
    // Commands: only from the bot account itself or the owner's main account.
    const isCommander =
      message.author?.id === client.user?.id ||
      (COMMAND_USER_ID && message.author?.id === COMMAND_USER_ID) ||
      message.author?.username?.toLowerCase() === COMMAND_USERNAME;
    if (isCommander) {
      const command = parseCommand(message.content);
      if (command) {
        // Delete the command message quietly, then reply with confirmation.
        message.delete().catch(() => {});
        await handleCommand(client, message, command);
      }
      return;
    }

    const rules = store.rulesFor(message.author?.id);
    if (rules.length === 0) return;

    await sleep(REACT_DELAY_MS + Math.floor(Math.random() * 800));
    for (const rule of rules) {
      try {
        await message.react(rule.emoji, rule.super);
        console.log(`Reacted ${rule.emoji}${rule.super ? " SUPER" : ""} to ${message.author.username}`);
      } catch (err) {
        console.warn(`React failed (${rule.emoji} super=${rule.super} on message ${message.id}):`, err.message);
        if (rule.super) {
          // No burst credits / Nitro issue: fall back to a normal reaction.
          await message.react(rule.emoji, false).catch(() => {});
        }
      }
      await sleep(400);
    }
  });

  const onDrop = (label) => async () => {
    status.connected = false;
    console.warn(`Gateway ${label}`);
    if (!hasConnectedOnce) return; // never loop on a token that never worked
    if (reconnectAttempts >= 10) {
      status.lastError = "Reconnect gave up after 10 attempts.";
      console.error(status.lastError);
      return;
    }
    reconnectAttempts += 1;
    const backoff = Math.min(60_000, 5_000 * 2 ** (reconnectAttempts - 1));
    console.warn(`Reconnecting in ${Math.round(backoff / 1000)}s (attempt ${reconnectAttempts}/10)`);
    await sleep(backoff);
    client.login(token).catch((err) => {
      status.lastError = err.message;
      console.error("Reconnect login failed:", err.message);
    });
  };
  client.on("disconnect", onDrop("disconnect"));
  client.on("invalidated", onDrop("invalidated"));

  try {
    await client.login(token);
  } catch (err) {
    status.lastError = err.message;
    console.error("Login failed; staying offline (no retry loop):", err.message);
    try { client.destroy(); } catch { /* already gone */ }
  }
}

main().catch((err) => {
  status.lastError = err.message;
  console.error("Fatal startup error; health server stays up:", err);
});
