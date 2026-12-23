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

  if (action === "add") {
    const [, emoji, userToken] = parts;
    const userId = parseUserRef(userToken);
    if (!emoji || !isEmojiToken(emoji)) {
      return { action: "error", message: "Usage: xar add (emoji) @user — example: xar add 🔥 @user" };
    }
    if (!userId) {
      return { action: "error", message: "Mention the user or paste their user ID. Example: xar add 🔥 @user" };
    }
    return { action: "add", emoji, userId };
  }

  if (action === "remove" || action === "del" || action === "delete") {
    const rest = parts.slice(1);
    if (rest.length === 1) {
      const userId = parseUserRef(rest[0]);
      if (!userId) return { action: "error", message: "Usage: xar remove @user" };
      return { action: "remove", userId, emoji: null };
    }
    if (rest.length >= 2) {
      const [emoji, userToken] = rest;
      const userId = parseUserRef(userToken);
      if (!isEmojiToken(emoji) || !userId) {
        return { action: "error", message: "Usage: xar remove (emoji) @user" };
      }
      return { action: "remove", userId, emoji };
    }
    return { action: "error", message: "Usage: xar remove @user" };
  }

  return { action: "error", message: "Unknown command. Try: xar help" };
}

export const HELP_TEXT = [
  "Auto-react commands:",
  "xar add 🔥 @user — react 🔥 to every message from that user",
  "xar remove @user — stop reacting to that user",
  "xar remove 🔥 @user — remove only that emoji for that user",
  "xar list — show auto-react list",
  "xar clear — clear the whole list",
].join("\n");
