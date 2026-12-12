import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { crossesHealthThreshold, type AlertRule } from "./alert-rules.ts";
import type { Address } from "./types.ts";

type Watch = { safe: Address; rule: AlertRule; since: number };
type Message = { id: string; safe: Address; rule: AlertRule; observedAt: number; text: string };
type Checkpoint = { block: number; hash: Address };

export function openAlerts(path = join(process.cwd(), "data", "alerts.sqlite")) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS watches (
      safe TEXT NOT NULL, rule TEXT NOT NULL, since INTEGER NOT NULL,
      observed_block INTEGER, health_factor TEXT, PRIMARY KEY (safe, rule)
    );
    CREATE TABLE IF NOT EXISTS alert_messages (
      id TEXT PRIMARY KEY, safe TEXT NOT NULL, rule TEXT NOT NULL, observed_at INTEGER NOT NULL,
      since INTEGER NOT NULL, text TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt INTEGER NOT NULL DEFAULT 0, delivered_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS alert_worker (
      id INTEGER PRIMARY KEY CHECK (id = 1), block INTEGER, hash TEXT,
      heartbeat INTEGER, error TEXT
    );
    INSERT OR IGNORE INTO alert_worker (id) VALUES (1);
  `);

  function transaction<T>(callback: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const enqueue = db.prepare(`
    INSERT OR IGNORE INTO alert_messages (id, safe, rule, observed_at, since, text)
    SELECT ?, safe, rule, ?, since, ? FROM watches WHERE safe = ? AND rule = ? AND since <= ?
  `);
  const worker = db.prepare("SELECT block, hash, heartbeat, error FROM alert_worker WHERE id = 1");

  function queue(message: Message) {
    enqueue.run(message.id, message.observedAt, message.text, message.safe, message.rule, message.observedAt);
  }

  return {
    watches(): Watch[] {
      return db.prepare("SELECT safe, rule, since FROM watches ORDER BY since DESC, safe, rule").all()
        .map(row => ({ safe: row.safe as Address, rule: row.rule as AlertRule, since: Number(row.since) }));
    },
    replaceRules(safe: Address, rules: AlertRule[], since: number) {
      transaction(() => {
        const existing = db.prepare("SELECT rule FROM watches WHERE safe = ?").all(safe);
        const remove = db.prepare("DELETE FROM watches WHERE safe = ? AND rule = ?");
        const add = db.prepare("INSERT OR IGNORE INTO watches (safe, rule, since) VALUES (?, ?, ?)");
        for (const row of existing) {
          if (!rules.includes(row.rule as AlertRule)) remove.run(safe, row.rule);
        }
        for (const rule of rules) add.run(safe, rule, since);
      });
    },
    status() {
      const row = worker.get();
      const checkpoint: Checkpoint | null = typeof row?.block === "number" && typeof row.hash === "string"
        ? { block: row.block, hash: row.hash as Address }
        : null;
      return { checkpoint, heartbeat: Number(row?.heartbeat ?? 0), error: typeof row?.error === "string" ? row.error : null };
    },
    heartbeat(time: number, error: string | null = null) {
      db.prepare("UPDATE alert_worker SET heartbeat = ?, error = ? WHERE id = 1").run(time, error);
    },
    advance(checkpoint: Checkpoint, messages: Message[]) {
      transaction(() => {
        for (const message of messages) queue(message);
        db.prepare("UPDATE alert_worker SET block = ?, hash = ? WHERE id = 1 AND (block IS NULL OR block < ?)")
          .run(checkpoint.block, checkpoint.hash, checkpoint.block);
      });
    },
    rewind(from: Checkpoint, to: Checkpoint) {
      transaction(() => {
        const changed = db.prepare("UPDATE alert_worker SET block = ?, hash = ? WHERE id = 1 AND block = ? AND hash = ?")
          .run(to.block, to.hash, from.block, from.hash).changes;
        if (changed) {
          db.prepare("UPDATE watches SET observed_block = NULL, health_factor = NULL WHERE observed_block > ?").run(to.block);
        }
      });
    },
    observeHealth(safe: Address, block: number, health: string | null, time: number, text: string) {
      transaction(() => {
        const watches = db.prepare("SELECT rule, observed_block, health_factor FROM watches WHERE safe = ? AND rule IN ('near','below') AND since <= ?")
          .all(safe, time);
        const update = db.prepare("UPDATE watches SET observed_block = ?, health_factor = ? WHERE safe = ? AND rule = ?");
        for (const watch of watches) {
          const rule = watch.rule as "near" | "below";
          if (typeof watch.observed_block === "number") {
            if (watch.observed_block >= block) continue;
            if (crossesHealthThreshold(watch.health_factor as string | null, health, rule)) {
              const threshold = rule === "near" ? "1.10" : "1.00";
              queue({ id: `${safe}:${rule}:${block}`, safe, rule, observedAt: time, text: `Health factor below ${threshold}\n${text}` });
            }
          }
          update.run(block, health, safe, rule);
        }
      });
    },
    claim(time: number) {
      const row = db.prepare(`
        UPDATE alert_messages SET attempts = attempts + 1, next_attempt = ?
        WHERE id = (
          SELECT alert_messages.id FROM alert_messages
          JOIN watches USING (safe, rule, since)
          WHERE delivered_at IS NULL AND next_attempt <= ?
          ORDER BY observed_at, id LIMIT 1
        ) RETURNING id, text, attempts
      `).get(time + 60, time);
      return row ? { id: String(row.id), text: String(row.text), attempts: Number(row.attempts) } : null;
    },
    delivered(id: string, time: number) {
      db.prepare("UPDATE alert_messages SET delivered_at = ? WHERE id = ?").run(time, id);
    },
    retry(id: string, time: number) {
      db.prepare("UPDATE alert_messages SET next_attempt = ? WHERE id = ?").run(time, id);
    },
    close() { db.close(); },
  };
}
