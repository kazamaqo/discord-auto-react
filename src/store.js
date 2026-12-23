import { readFile, writeFile } from "node:fs/promises";

// Auto-react rules: Map<userId, Set<emoji>>
// Persistence: Postgres when DATABASE_URL is set (Railway), else ./data.json.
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
        "CREATE TABLE IF NOT EXISTS auto_react_rules (user_id TEXT NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (user_id, emoji))",
      );
      const { rows } = await this.pool.query("SELECT user_id, emoji FROM auto_react_rules");
      for (const row of rows) this.#addLocal(row.user_id, row.emoji);
      console.log(`Loaded ${rows.length} auto-react rule(s) from database`);
      return;
    }
    try {
      const raw = await readFile(this.file, "utf8");
      const data = JSON.parse(raw);
      for (const [userId, emojis] of Object.entries(data)) {
        for (const emoji of emojis) this.#addLocal(userId, emoji);
      }
      console.log(`Loaded auto-react rules from ${this.file}`);
    } catch {
      console.log("No saved auto-react rules yet; starting empty");
    }
  }

  #addLocal(userId, emoji) {
    if (!this.rules.has(userId)) this.rules.set(userId, new Set());
    this.rules.get(userId).add(emoji);
  }

  async #saveFile() {
    const data = {};
    for (const [userId, emojis] of this.rules) data[userId] = [...emojis];
    await writeFile(this.file, JSON.stringify(data, null, 2));
  }

  emojisFor(userId) {
    return [...(this.rules.get(userId) ?? [])];
  }

  list() {
    return [...this.rules.entries()].map(([userId, emojis]) => ({ userId, emojis: [...emojis] }));
  }

  async add(userId, emoji) {
    const existed = this.rules.get(userId)?.has(emoji) ?? false;
    this.#addLocal(userId, emoji);
    if (this.pool) {
      await this.pool.query(
        "INSERT INTO auto_react_rules (user_id, emoji) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [userId, emoji],
      );
    } else {
      await this.#saveFile();
    }
    return !existed;
  }

  async remove(userId, emoji = null) {
    if (!this.rules.has(userId)) return false;
    if (emoji) {
      const removed = this.rules.get(userId).delete(emoji);
      if (this.rules.get(userId).size === 0) this.rules.delete(userId);
      if (this.pool) {
        await this.pool.query("DELETE FROM auto_react_rules WHERE user_id = $1 AND emoji = $2", [userId, emoji]);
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
