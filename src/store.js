import { readFile, writeFile } from "node:fs/promises";

// Auto-react rules: Map<userId, Map<key, {emoji, super}>>
// Persistence: Postgres when DATABASE_URL is set (Railway), else ./data.json.
const keyOf = (emoji, isSuper) => `${emoji}|${isSuper ? "super" : "normal"}`;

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
        "CREATE TABLE IF NOT EXISTS auto_react_rules (user_id TEXT NOT NULL, emoji TEXT NOT NULL, is_super BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (user_id, emoji, is_super))",
      );
      await this.pool.query(
        "ALTER TABLE auto_react_rules ADD COLUMN IF NOT EXISTS is_super BOOLEAN NOT NULL DEFAULT FALSE",
      );
      const { rows } = await this.pool.query("SELECT user_id, emoji, is_super FROM auto_react_rules");
      for (const row of rows) this.#addLocal(row.user_id, row.emoji, row.is_super);
      console.log(`Loaded ${rows.length} auto-react rule(s) from database`);
      return;
    }
    try {
      const raw = await readFile(this.file, "utf8");
      const data = JSON.parse(raw);
      for (const [userId, entries] of Object.entries(data)) {
        for (const entry of entries) {
          if (typeof entry === "string") this.#addLocal(userId, entry, false);
          else this.#addLocal(userId, entry.emoji, entry.super);
        }
      }
      console.log(`Loaded auto-react rules from ${this.file}`);
    } catch {
      console.log("No saved auto-react rules yet; starting empty");
    }
  }

  #addLocal(userId, emoji, isSuper = false) {
    if (!this.rules.has(userId)) this.rules.set(userId, new Map());
    this.rules.get(userId).set(keyOf(emoji, isSuper), { emoji, super: Boolean(isSuper) });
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

  async add(userId, emoji, isSuper = false) {
    const existed = this.rules.get(userId)?.has(keyOf(emoji, isSuper)) ?? false;
    this.#addLocal(userId, emoji, isSuper);
    if (this.pool) {
      await this.pool.query(
        "INSERT INTO auto_react_rules (user_id, emoji, is_super) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [userId, emoji, Boolean(isSuper)],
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
