export interface TransactionDatabase {
  exec(sql: string): Promise<unknown>
}

const MAX_BUSY_RETRIES = 6

export function isSqliteBusyError(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code || '') : ''
  const message = error instanceof Error ? error.message : String(error || '')
  return /SQLITE_(?:BUSY|LOCKED)/i.test(code) || /SQLITE_(?:BUSY|LOCKED)|database(?: table)? is locked/i.test(message)
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** Serializes transactions for one SQLite connection and retries transient busy locks. */
export class TransactionQueue {
  private tail: Promise<void> = Promise.resolve()

  public async run<T>(database: TransactionDatabase, operation: () => Promise<T>): Promise<T> {
    const previous = this.tail
    let release!: () => void
    this.tail = new Promise<void>(resolve => { release = resolve })
    await previous
    try {
      for (let attempt = 0; ; attempt++) {
        let started = false
        try {
          await database.exec('BEGIN IMMEDIATE')
          started = true
          const result = await operation()
          await database.exec('COMMIT')
          return result
        } catch (error) {
          if (started) {
            try { await database.exec('ROLLBACK') } catch { /* Preserve the original error. */ }
          }
          if (isSqliteBusyError(error) && attempt < MAX_BUSY_RETRIES) {
            const backoffMs = Math.min(1000, 50 * (2 ** attempt)) + Math.floor(Math.random() * 40)
            await sleep(backoffMs)
            continue
          }
          throw error
        }
      }
    } finally {
      release()
    }
  }
}
