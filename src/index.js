import http from "node:http";
import { Client } from "discord.js-selfbot-v13";
import { parseCommand, HELP_TEXT } from "./parser.js";
import { RuleStore } from "./store.js";

const PORT = Number(process.env.PORT || 8080);
const REACT_DELAY_MS = Number(process.env.REACT_DELAY_MS || 0); // instant by default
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
        (r) =>
          `<@${r.userId}> → ${r.emojis.map((e) => e.emoji + (e.super ? " (super)" : "") + (e.scope && e.scope !== "all" ? ` [${e.scope}]` : "")).join(" ")}`,
      );
      return reply(["Auto-react list:", ...lines].join("\n"));
    }
    case "clear": {
      const count = await store.clear();
      return reply(`Cleared ${count} auto-react rule(s).`);
    }
    case "add": {
      const resolved = [];
      for (const raw of command.emojis) {
        const emoji = resolveEmoji(client, raw);
        if (emoji) resolved.push(emoji);
      }
      if (resolved.length === 0) return reply("Those server emojis were not found in servers this account is in.");
      let addedCount = 0;
      for (const emoji of [...new Set(resolved)]) {
        if (await store.add(command.userId, emoji, command.super, command.scope)) addedCount += 1;
      }
      const scopeLabel = command.scope === "server" ? "whole server, all channels" : command.scope === "dm" ? "DMs only" : "everywhere";
      return reply(
        `alright ✅ Auto-react ON (${scopeLabel}): ${resolved.join("")}${command.super ? " SUPER" : ""} on every message from <@${command.userId}> (${addedCount} new rule(s))`,
      );
    }
    case "remove": {
      let removed = false;
      if (command.emojis?.length) {
        for (const raw of command.emojis) {
          const emoji = resolveEmoji(client, raw) ?? raw;
          if (await store.remove(command.userId, emoji, command.super)) removed = true;
        }
      } else {
        removed = await store.remove(command.userId, null, null);
      }
      return reply(
        removed
          ? command.emojis?.length
            ? `Removed ${command.emojis.join("")} from <@${command.userId}>`
            : `Auto-react OFF for <@${command.userId}>`
          : `No auto-react rule found for <@${command.userId}>`,
      );
    }
  }
}

// Concurrency gate so 100+ targets reacting at once do not burst Discord
// into rate limits or drop reactions. Excess work queues, never drops.
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_REACTS || 20);
let activeReacts = 0;
const reactQueue = [];
function runQueued(task) {
  return new Promise((resolve) => {
    const run = async () => {
      activeReacts += 1;
      try { resolve(await task()); }
      finally {
        activeReacts -= 1;
        const next = reactQueue.shift();
        if (next) next();
      }
    };
    if (activeReacts < MAX_CONCURRENT) run();
    else reactQueue.push(run);
  });
}

async function reactWithRetry(message, rule) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await message.react(rule.emoji, rule.super);
      return { ok: true };
    } catch (err) {
      lastError = err;
      const retryAfter = err.retryAfter ?? err.rawError?.retry_after;
      const isRateLimit = err.status === 429 || err.code === 429 || retryAfter;
      if (isRateLimit && attempt < 4) {
        await sleep(Math.min(10_000, (Number(retryAfter) || 1) * 1000 + 250));
        continue;
      }
      break;
    }
  }
  if (rule.super) {
    // No burst credits / Nitro issue: fall back to a normal reaction once.
    try {
      await message.react(rule.emoji, false);
      return { ok: true, fellBack: true };
    } catch { /* report original error below */ }
  }
  return { ok: false, error: lastError?.message || "unknown error" };
}

async function main() {
  await store.init();

  const token = normalizeToken(process.env.DISCORD_TOKEN || process.env.DISCORD_ACCOUNT_1_TOKEN);
  if (!token) {
    status.lastError = "DISCORD_TOKEN variable is not set.";
    console.error(status.lastError);
    return; // health server stays up so Railway does not crash-loop
  }

  // NOTE: no REST pre-validation call. An extra /users/@me request from a
  // datacenter IP before gateway login appears to get tokens revoked.
  // Go straight to gateway login, like a normal client.

  // Optional PH login route: set PROXY_URL in Railway to a Philippines
  // residential proxy (http://user:pass@host:port or socks5://...) and all
  // Discord gateway + REST traffic exits from that PH IP, like logging in
  // from home. Without it, login comes from the Railway region (Singapore).
  let proxyAgent;
  if (process.env.PROXY_URL) {
    const url = process.env.PROXY_URL.trim();
    if (url.startsWith("socks")) {
      const { SocksProxyAgent } = await import("socks-proxy-agent");
      proxyAgent = new SocksProxyAgent(url);
    } else {
      const { HttpsProxyAgent } = await import("https-proxy-agent");
      proxyAgent = new HttpsProxyAgent(url);
    }
    console.log("Discord traffic routed through PROXY_URL (PH login route)");
  }
  // Dec 18 2026 Discord update: tokens die when client identity does not
  // match the client that created the token. Present a current Chrome web
  // identity (token must come from desktop Chrome) with a live build number
  // instead of the library's stale desktop-app identity.
  let buildNumber = Number(process.env.DISCORD_BUILD_NUMBER || 698700);
  try {
    const versionRes = await fetch("https://discord.com/assets/version.stable.json", {
      signal: AbortSignal.timeout(5000),
    });
    if (versionRes.ok) {
      const versionData = await versionRes.json();
      const found = JSON.stringify(versionData).match(/\b(6\d{5}|7\d{5})\b/);
      if (found) buildNumber = Number(found[1]);
    }
  } catch { /* keep fallback build number */ }
  // Token source is Kiwi Browser on Android: identity must match that
  // (Android + Chromium), not Windows desktop. Override with USER_AGENT /
  // CHROME_VERSION / CLIENT_OS env vars to match kiwi://version exactly.
  const chromeVersion = process.env.CHROME_VERSION || "137.0.7337.0"; // Kiwi Browser 137
  const clientOs = process.env.CLIENT_OS || "Android";
  const userAgent =
    process.env.USER_AGENT ||
    `Mozilla/5.0 (Linux; Android 17; 25078RA3EA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Mobile Safari/537.36`;
  console.log(`Client identity: ${clientOs} Chrome ${chromeVersion} (Kiwi), build ${buildNumber}`);
  const client = new Client({
    checkUpdate: false,
    ws: {
      ...(proxyAgent ? { agent: proxyAgent } : {}),
      properties: {
        os: clientOs,
        browser: "Chrome",
        device: "",
        system_locale: "en-US",
        browser_user_agent: userAgent,
        browser_version: chromeVersion,
        os_version: process.env.CLIENT_OS_VERSION || "17",
        referrer: "",
        referring_domain: "",
        referrer_current: "",
        referring_domain_current: "",
        release_channel: "stable",
        client_build_number: buildNumber,
        client_event_source: null,
      },
    },
    http: {
      ...(proxyAgent ? { agent: proxyAgent } : {}),
      headers: { "User-Agent": userAgent },
    },
  });
  let hasConnectedOnce = false;
  let reconnectAttempts = 0;

  client.on("ready", () => {
    hasConnectedOnce = true;
    reconnectAttempts = 0;
    status = { ...status, connected: true, username: client.user?.username ?? null, lastError: null };
    console.log(`Logged in as ${status.username}; auto-react rules: ${store.list().length}; commands only from @${COMMAND_USERNAME}`);
    try { client.user?.setPresence({ status: "online" }); } catch { /* presence optional */ }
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

    const rules = store
      .rulesFor(message.author?.id)
      .filter((rule) => rule.scope === "all" || (rule.scope === "server" ? Boolean(message.guild) : !message.guild));
    if (rules.length === 0) return;

    if (REACT_DELAY_MS > 0) await sleep(REACT_DELAY_MS);
    // All emojis for this message fire in parallel through the queue:
    // instant, and safe when 100 people are being reacted to at once.
    await Promise.all(
      rules.map((rule) =>
        runQueued(async () => {
          const result = await reactWithRetry(message, rule);
          await store.logReaction({
            userId: message.author.id,
            username: message.author.username,
            emoji: rule.emoji,
            super: rule.super,
            messageId: message.id,
            channelId: message.channel?.id ?? null,
            guildId: message.guild?.id ?? null,
            status: result.ok ? (result.fellBack ? "ok-fallback-normal" : "ok") : "failed",
            error: result.error || null,
          });
        }),
      ),
    );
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
