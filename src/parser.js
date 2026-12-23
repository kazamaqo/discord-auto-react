// Command parser for xar (auto-react) commands.
// Examples:
//   xar add 🔥 @user
//   xar add ❤️ <@123456789012345678>
//   xar add <:custom:123456789012345678> 123456789012345678
//   xar remove @user
//   xar remove 🔥 @user
//   xar list
//   xar clear
//   xar help

const MENTION_RE = /^<@!?(\d{15,22})>$/;
const ID_RE = /^\d{15,22}$/;
const CUSTOM_EMOJI_RE = /^<a?:\w+:(\d{15,22})>$/;

export function parseUserRef(token) {
  if (!token) return null;
  const mention = token.match(MENTION_RE);
  if (mention) return mention[1];
  if (ID_RE.test(token)) return token;
  return null;
}

export function isEmojiToken(token) {
  if (!token) return false;
  if (CUSTOM_EMOJI_RE.test(token)) return true;
  if (/^:\w{2,32}:$/.test(token)) return true; // :server_emoji_name: resolved at runtime
  // Unicode emoji (including ZWJ sequences / variation selectors), not plain text.
  return /\p{Extended_Pictographic}/u.test(token) && !/[A-Za-z0-9]/.test(token.replace(/️/g, ""));
}

// Split a run of emojis like 😇🥹💔🐵 into individual emojis (grapheme-aware).
export function splitEmojis(token) {
  if (CUSTOM_EMOJI_RE.test(token) || /^:\w{2,32}:$/.test(token)) return [token];
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return [...segmenter.segment(token)].map((part) => part.segment).filter((part) => isEmojiToken(part));
}

export function parseCommand(content) {
  if (typeof content !== "string") return null;
  const trimmed = content.trim();
  if (!/^xar(\s|$)/i.test(trimmed)) return null;

  const parts = trimmed.split(/\s+/).slice(1);
  const action = (parts[0] || "help").toLowerCase();

  if (action === "help") return { action: "help" };
  if (action === "list") return { action: "list" };
  if (action === "clear") return { action: "clear" };

  if (action === "add" || action === "remove" || action === "del" || action === "delete") {
    let rest = parts.slice(1);
    let isSuper = false;
    let scope = "all"; // all = every channel + DMs, server = guild channels only, dm = DMs only
    const joined = rest.join(" ").toLowerCase();
    if (/\b(whole\s*(sv|server)|all\s*channels|everywhere)\b/.test(joined)) scope = "server";
    if (/\bdm(\s*only)?\b/.test(joined)) scope = "dm";
    rest = rest.filter(
      (token) => !/^(super|burst|whole|sv|server|all|channels|everywhere|dm|only)$/i.test(token),
    );
    if (/\b(super|burst)\b/.test(joined)) isSuper = true;
    // Accept both orders and many emojis at once:
    // xar add @user 😇🥹💔 super whole sv
    const emojis = [];
    let userId = null;
    for (const token of rest) {
      // Mention and emojis may be glued together: @jin😇🥹💔
      const glued = token.match(/<@!?(\d{15,22})>(.*)/);
      if (glued) {
        if (!userId) userId = glued[1];
        if (glued[2] && isEmojiToken(glued[2])) emojis.push(...splitEmojis(glued[2]));
      } else if (!userId && parseUserRef(token)) userId = parseUserRef(token);
      else if (isEmojiToken(token)) emojis.push(...splitEmojis(token));
    }
    if (action === "add") {
      if (emojis.length === 0 || !userId) {
        return { action: "error", message: "Usage: xar add @user (emojis) [super] [whole sv] — example: xar add @jin 😇🥹💔 super whole sv" };
      }
      return { action: "add", emojis, emoji: emojis[0], userId, super: isSuper, scope };
    }
    if (!userId) return { action: "error", message: "Usage: xar remove @user [(emojis)] [super]" };
    return { action: "remove", userId, emojis, emoji: emojis[0] ?? null, super: emojis.length ? isSuper : null, scope };
  }

  return { action: "error", message: "Unknown command. Try: xar help" };
}

export const HELP_TEXT = [
  "Auto-react commands:",
  "xar add @user 🔥 — react 🔥 to every message from that user",
  "xar add @user 🔥 super — SUPER react (Nitro) instead",
  "Server emojis work too: xar add @user <:emoji:123> super",
  "Many emojis at once: xar add @user 😇🥹💔🐵 super",
  "Whole server, all channels: xar add @user 🔥 whole sv (default: everywhere incl. DMs; add 'dm' for DMs only)",
  "xar remove @user — stop reacting to that user",
  "xar remove @user 🔥 — remove only that emoji for that user",
  "xar list — show auto-react list",
  "xar clear — clear the whole list",
].join("\n");
