import { readFile, writeFile } from "node:fs/promises";

// Auto-react rules: Map<userId, Map<key, {emoji, super}>>
// Persistence: Postgres when DATABASE_URL is set (Railway), else ./data.json.
const keyOf = (emoji, isSuper, scope = "all") => `${emoji}|${isSuper ? "super" : "normal"}|${scope}`;

export class RuleStore {
  constructor() {
    this.rules = new Map();
    this.pool = null;
    this.file = process.env.DATA_FILE || "./data.json";
  }

  async init() {
    if (process.env.DATABASE_URL) {
      const { default: pg } = await import("pg");
      this.pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DATABASE_URL.includes("railway.internal")
          ? false
          : { rejectUnauthorized: false },
      });
      await this.pool.query(
        "CREATE TABLE IF NOT EXISTS auto_react_rules (user_id TEXT NOT NULL, emoji TEXT NOT NULL, is_super BOOLEAN NOT NULL DEFAULT FALSE, scope TEXT NOT NULL DEFAULT 'all', PRIMARY KEY (user_id, emoji, is_super, scope))",
      );
      await this.pool.query(
        "ALTER TABLE auto_react_rules ADD COLUMN IF NOT EXISTS is_super BOOLEAN NOT NULL DEFAULT FALSE",
      );
      await this.pool.query(
        "ALTER TABLE auto_react_rules ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'all'",
      );
      await this.pool.query(
        "CREATE TABLE IF NOT EXISTS auto_react_log (id BIGSERIAL PRIMARY KEY, user_id TEXT, username TEXT, emoji TEXT, is_super BOOLEAN, message_id TEXT, channel_id TEXT, guild_id TEXT, status TEXT, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
      );
      const { rows } = await this.pool.query("SELECT user_id, emoji, is_super, scope FROM auto_react_rules");
      for (const row of rows) this.#addLocal(row.user_id, row.emoji, row.is_super, row.scope || "all");
      console.log(`Loaded ${rows.length} auto-react rule(s) from database`);
      return;
    }
    try {
      const raw = await readFile(this.file, "utf8");
      const data = JSON.parse(raw);
      for (const [userId, entries] of Object.entries(data)) {
        for (const entry of entries) {
          if (typeof entry === "string") this.#addLocal(userId, entry, false);
          else this.#addLocal(userId, entry.emoji, entry.super, entry.scope || "all");
        }
      }
      console.log(`Loaded auto-react rules from ${this.file}`);
    } catch {
      console.log("No saved auto-react rules yet; starting empty");
    }
  }

  #addLocal(userId, emoji, isSuper = false, scope = "all") {
    if (!this.rules.has(userId)) this.rules.set(userId, new Map());
    this.rules.get(userId).set(keyOf(emoji, isSuper, scope), { emoji, super: Boolean(isSuper), scope });
  }

  async #saveFile() {
    const data = {};
    for (const [userId, entries] of this.rules) data[userId] = [...entries.values()];
    await writeFile(this.file, JSON.stringify(data, null, 2));
  }

  rulesFor(userId) {
    return [...(this.rules.get(userId)?.values() ?? [])];
  }

  list() {
    return [...this.rules.entries()].map(([userId, entries]) => ({
      userId,
      emojis: [...entries.values()],
    }));
  }

  async add(userId, emoji, isSuper = false, scope = "all") {
    const existed = this.rules.get(userId)?.has(keyOf(emoji, isSuper, scope)) ?? false;
    this.#addLocal(userId, emoji, isSuper, scope);
    if (this.pool) {
      await this.pool.query(
        "INSERT INTO auto_react_rules (user_id, emoji, is_super, scope) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        [userId, emoji, Boolean(isSuper), scope],
      );
    } else {
      await this.#saveFile();
    }
    return !existed;
  }

  async remove(userId, emoji = null, isSuper = null) {
    if (!this.rules.has(userId)) return false;
    if (emoji) {
      let removed = false;
      for (const [key, entry] of [...this.rules.get(userId)]) {
        if (entry.emoji === emoji && (isSuper === null || entry.super === isSuper)) {
          this.rules.get(userId).delete(key);
          removed = true;
        }
      }
      if (this.rules.get(userId).size === 0) this.rules.delete(userId);
      if (this.pool) {
        if (isSuper === null) {
          await this.pool.query("DELETE FROM auto_react_rules WHERE user_id = $1 AND emoji = $2", [userId, emoji]);
        } else {
          await this.pool.query(
            "DELETE FROM auto_react_rules WHERE user_id = $1 AND emoji = $2 AND is_super = $3",
            [userId, emoji, Boolean(isSuper)],
          );
        }
      } else {
        await this.#saveFile();
      }
      return removed;
    }
    this.rules.delete(userId);
    if (this.pool) {
      await this.pool.query("DELETE FROM auto_react_rules WHERE user_id = $1", [userId]);
    } else {
      await this.#saveFile();
    }
    return true;
  }

  async logReaction(entry) {
    console.log(
      `REACT ${entry.status} user=${entry.username} (${entry.userId}) emoji=${entry.emoji}${entry.super ? " SUPER" : ""} msg=${entry.messageId}${entry.error ? " error=" + entry.error : ""}`,
    );
    if (!this.pool) return;
    try {
      await this.pool.query(
        "INSERT INTO auto_react_log (user_id, username, emoji, is_super, message_id, channel_id, guild_id, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [entry.userId, entry.username, entry.emoji, Boolean(entry.super), entry.messageId, entry.channelId, entry.guildId, entry.status, entry.error || null],
      );
    } catch (err) {
      console.warn("Could not save reaction log:", err.message);
    }
  }

  async clear() {
    const count = this.list().reduce((sum, r) => sum + r.emojis.length, 0);
    this.rules.clear();
    if (this.pool) {
      await this.pool.query("DELETE FROM auto_react_rules");
    } else {
      await this.#saveFile();
    }
    return count;
  }
}
