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
    if (rest.length && /^(super|burst)$/i.test(rest[rest.length - 1])) {
      isSuper = true;
      rest = rest.slice(0, -1);
    }
    // Accept both orders: xar add (emoji) @user [super]  |  xar add @user (emoji) [super]
    let emoji = null;
    let userId = null;
    for (const token of rest) {
      if (!userId && parseUserRef(token)) userId = parseUserRef(token);
      else if (!emoji && isEmojiToken(token)) emoji = token;
    }
    if (action === "add") {
      if (!emoji || !userId) {
        return { action: "error", message: "Usage: xar add @user (emoji) [super] — example: xar add @jin 🔥 super" };
      }
      return { action: "add", emoji, userId, super: isSuper };
    }
    if (!userId) return { action: "error", message: "Usage: xar remove @user [(emoji)] [super]" };
    return { action: "remove", userId, emoji, super: emoji ? isSuper : null };
  }

  return { action: "error", message: "Unknown command. Try: xar help" };
}

export const HELP_TEXT = [
  "Auto-react commands:",
  "xar add @user 🔥 — react 🔥 to every message from that user",
  "xar add @user 🔥 super — SUPER react (Nitro) instead",
  "Server emojis work too: xar add @user <:emoji:123> super",
  "xar remove @user — stop reacting to that user",
  "xar remove @user 🔥 — remove only that emoji for that user",
  "xar list — show auto-react list",
  "xar clear — clear the whole list",
].join("\n");
