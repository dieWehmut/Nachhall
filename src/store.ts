import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { changes } from './delta.ts'
import { fragments, page } from './fragment.ts'
import { validateSnapshot } from './snapshot.ts'
import { makeEvent } from './event.ts'
import { sign } from './sign.ts'
import type { Delivery, Snapshot, Transport } from './types.ts'

export type Binding = Delivery & {
  owner: string
  account: string
  expires: number
  rotateUntil: number
  verified: number
}
type Batch = {
  id: string
  subscription: string
  account: string
  created: number
  count: number
  chats: number
  attempts: number
  progress: number
  state: string
}
export class Archive {
  db: DatabaseSync
  constructor(filename: string) {
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS targets(
        account TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, binding TEXT, approved INTEGER NOT NULL DEFAULT 0,
        lastSent INTEGER);
      CREATE TABLE IF NOT EXISTS batches(
        id TEXT PRIMARY KEY, subscription TEXT NOT NULL, account TEXT NOT NULL, created INTEGER NOT NULL,
        count INTEGER NOT NULL, chats INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, progress INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS revisions(
        seq INTEGER PRIMARY KEY, account TEXT NOT NULL, chat TEXT NOT NULL, revision INTEGER NOT NULL,
        snapshot TEXT NOT NULL, created INTEGER NOT NULL, count INTEGER NOT NULL, batch TEXT REFERENCES batches(id),
        UNIQUE(account,chat,revision));
      CREATE INDEX IF NOT EXISTS pending ON revisions(account,batch,seq);
      CREATE TABLE IF NOT EXISTS pieces(
        seq INTEGER NOT NULL REFERENCES revisions(seq), ordinal INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(seq,ordinal));
    `)
  }
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  capture(input: unknown, mode: 'export' | 'page' = 'export', expected?: number) {
    const s = validateSnapshot(input)
    return this.transaction(() => {
      const prev = this.db
        .prepare(
          'SELECT revision,snapshot FROM revisions WHERE account=? AND chat=? ORDER BY revision DESC LIMIT 1',
        )
        .get(s.account, s.chatId) as { revision: number; snapshot: string } | undefined
      const old: Snapshot | undefined = prev && JSON.parse(prev.snapshot)
      const delta = changes(old?.turns ?? [], s.turns)
      if (!delta.length) return { revision: prev!.revision, changed: 0 }
      if (expected !== undefined && expected !== (prev?.revision ?? 0))
        throw Error('stale_revision')
      // A virtualized or still-loading web view must never truncate the archive.
      if (
        mode === 'page' &&
        old &&
        (s.turns.length < old.turns.length ||
          (s.turns.length > old.turns.length && delta.some((c) => c.op !== 'add')) ||
          (s.turns.length === old.turns.length && delta.length === old.turns.length))
      )
        throw Error('partial_view')
      const revision = (prev?.revision ?? 0) + 1
      const seq = this.db
        .prepare(
          'INSERT INTO revisions(account,chat,revision,snapshot,created,count) VALUES(?,?,?,?,?,?)',
        )
        .run(
          s.account,
          s.chatId,
          revision,
          JSON.stringify(s),
          Date.now(),
          delta.length,
        ).lastInsertRowid
      const insert = this.db.prepare('INSERT INTO pieces(seq,ordinal,body) VALUES(?,?,?)')
      let ordinal = 0
      for (const c of delta) {
        const parts = fragments(c.turn?.text ?? '', 3000)
        for (const [part, text] of parts.entries()) {
          insert.run(
            seq,
            ordinal++,
            JSON.stringify({
              chat_id: s.chatId,
              url: s.url,
              title: s.title,
              revision,
              index: c.index,
              op: c.op,
              role: c.turn?.role,
              part,
              parts: parts.length,
              text: c.turn ? text : undefined,
            }),
          )
        }
      }
      return { revision, changed: delta.length }
    })
  }
  target(account: string) {
    const row = this.db.prepare('SELECT * FROM targets WHERE account=?').get(account)
    return (
      row && {
        id: String(row.id),
        approved: !!row.approved,
        lastSent: row.lastSent as number | null,
        binding: row.binding ? (JSON.parse(String(row.binding)) as Binding) : undefined,
      }
    )
  }
  bind(b: Binding) {
    this.transaction(() => {
      const old = this.target(b.account)
      if (old && old.id !== b.id) throw Error('destination_pinned')
      this.db
        .prepare(
          `INSERT INTO targets(account,id,binding) VALUES(?,?,?)
        ON CONFLICT(account) DO UPDATE SET binding=excluded.binding`,
        )
        .run(b.account, b.id, JSON.stringify(b))
    })
  }
  approve(id: string) {
    if (
      !this.db.prepare('UPDATE targets SET approved=1 WHERE id=? AND binding IS NOT NULL').run(id)
        .changes
    )
      throw Error('unknown_destination')
  }
  revoke(id: string) {
    this.transaction(() => {
      this.db.prepare('UPDATE targets SET approved=0,binding=NULL WHERE id=?').run(id)
      this.db
        .prepare(
          "UPDATE batches SET state='cancelled' WHERE subscription=? AND state IN ('queued','sending')",
        )
        .run(id)
    })
  }
  status(account: string) {
    const target = this.target(account)
    return {
      account,
      destination: target?.id ?? null,
      approved: target?.approved ?? false,
      expires: target?.binding?.expires ?? null,
      ...(this.db
        .prepare(
          'SELECT count(*) revisions,count(DISTINCT chat) chats,count(*) FILTER(WHERE batch IS NULL) waiting FROM revisions WHERE account=?',
        )
        .get(account) as { revisions: number; chats: number; waiting: number }),
      batches: this.db
        .prepare('SELECT state,count(*) AS total FROM batches WHERE account=? GROUP BY state')
        .all(account),
    }
  }
  read(owner: string, account: string, id: string, offset: number, now = Date.now()) {
    return this.transaction(() => {
      const t = this.target(account)
      const batch = this.db
        .prepare(
          "SELECT * FROM batches WHERE id=? AND account=? AND state IN ('accepted','retrieved')",
        )
        .get(id, account) as Batch | undefined
      if (
        !t?.approved ||
        t.binding?.owner !== owner ||
        t.binding.expires <= now ||
        !batch ||
        t.id !== batch.subscription
      )
        throw Error('unavailable')
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > batch.progress)
        throw Error('invalid_offset')
      const rows = this.db
        .prepare(
          `SELECT p.body FROM revisions r JOIN pieces p ON p.seq=r.seq
        WHERE r.account=? AND r.batch=? ORDER BY r.seq,p.ordinal LIMIT 101 OFFSET ?`,
        )
        .all(account, id, offset)
      if (!rows.length) throw Error('invalid_offset')
      const packed = page(
        rows.map((r) => JSON.parse(String(r.body))),
        0,
        24000,
      )
      const end = offset + packed.items.length
      const finished = packed.next === null && rows.length < 101
      this.db
        .prepare(
          "UPDATE batches SET progress=max(progress,?),state=CASE WHEN ? THEN 'retrieved' ELSE state END WHERE id=?",
        )
        .run(end, Number(finished), id)
      return {
        source: 'aistudio',
        account,
        batch_id: id,
        items: packed.items,
        next: finished ? null : end,
      }
    })
  }
  private claim(account: string, now: number, interval: number) {
    return this.transaction(() => {
      const t = this.target(account)
      if (!t?.approved || !t.binding || t.binding.expires <= now) return
      let batch = this.db
        .prepare(
          "SELECT * FROM batches WHERE subscription=? AND state IN ('queued','sending') ORDER BY created LIMIT 1",
        )
        .get(t.id) as (Batch & { due: number }) | undefined
      if (batch && batch.due > now) return
      if (!batch) {
        if (t.lastSent !== null && now - t.lastSent < interval) return
        const rows = this.db
          .prepare(
            'SELECT seq,chat,count FROM revisions WHERE account=? AND batch IS NULL ORDER BY seq LIMIT 50',
          )
          .all(account)
        if (!rows.length) return
        const id = 'evt_' + randomUUID()
        this.db
          .prepare(
            'INSERT INTO batches(id,subscription,account,created,count,chats,due) VALUES(?,?,?,?,?,?,?)',
          )
          .run(
            id,
            t.id,
            account,
            now,
            rows.reduce((n, r) => n + Number(r.count), 0),
            new Set(rows.map((r) => r.chat)).size,
            now,
          )
        this.db
          .prepare('UPDATE revisions SET batch=? WHERE account=? AND batch IS NULL AND seq<=?')
          .run(id, account, rows.at(-1)!.seq)
        batch = this.db.prepare('SELECT * FROM batches WHERE id=?').get(id) as Batch & {
          due: number
        }
      }
      if (batch.attempts >= 6) {
        this.db.prepare("UPDATE batches SET state='failed' WHERE id=?").run(batch.id)
        return
      }
      this.db
        .prepare("UPDATE batches SET state='sending',attempts=attempts+1,due=? WHERE id=?")
        .run(now + 60000, batch.id)
      return { batch, binding: t.binding }
    })
  }
  async flush(account: string, send: Transport, interval = 1800000, now = Date.now()) {
    const job = this.claim(account, now, interval)
    if (!job) return
    const { batch: b, binding } = job
    if (binding.rotateUntil <= now) delete binding.previous
    const event = makeEvent(b.id, b.created, account, b.count, b.chats)
    const body = Buffer.from(JSON.stringify(event))
    let status = 0
    try {
      status = (
        await send(binding.url, body, sign(binding, b.id, body, Math.floor(Date.now() / 1000)))
      ).status
    } catch {
      /* transient failure; never persist callback error details */
    }
    return this.transaction(() => {
      const success = status >= 200 && status < 300
      const retry = !status || status === 408 || status === 429 || status >= 500
      const state = success ? 'accepted' : retry && b.attempts < 5 ? 'queued' : 'failed'
      const updated = this.db
        .prepare("UPDATE batches SET state=?,due=? WHERE id=? AND state='sending' AND attempts=?")
        .run(state, now + 5000 * 2 ** b.attempts, b.id, b.attempts + 1)
      if (!updated.changes) return
      if (success)
        this.db.prepare('UPDATE targets SET lastSent=? WHERE id=?').run(now, b.subscription)
      if (status === 410 && this.target(account)?.binding?.verified === binding.verified)
        this.db.prepare('UPDATE targets SET binding=NULL,approved=0 WHERE id=?').run(b.subscription)
      return { id: b.id, state }
    })
  }
}
