const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const repoRoot = path.resolve(__dirname, '..')
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentpet-subagent-verify-'))
fs.mkdirSync(path.join(tempRoot, 'chat'), { recursive: true })

let mockNetFetch = async () => {
  throw new Error('mockNetFetch not configured')
}

// Load real TypeScript production modules directly while isolating Electron APIs to a temp dir.
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'electron') return 'electron'
  if (parent && parent.filename && (request.startsWith('./') || request.startsWith('../'))) {
    const baseDir = path.dirname(parent.filename)
    const candidates = [
      path.resolve(baseDir, `${request}.ts`),
      path.resolve(baseDir, request, 'index.ts')
    ]
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate
    }
  }
  return originalResolveFilename.call(this, request, parent, isMain, options)
}

require.cache.electron = {
  id: 'electron',
  filename: 'electron',
  loaded: true,
  exports: {
    app: {
      getPath: () => tempRoot
    },
    net: {
      fetch: (...args) => mockNetFetch(...args)
    }
  }
}

require.extensions['.ts'] = function (mod, filename) {
  const source = fs.readFileSync(filename, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  })
  mod._compile(outputText, filename)
}

const { OpenAICompatibleProvider } = require(path.join(repoRoot, 'src/main/model-runtime/providers.ts'))
const {
  getSubagentToolNames,
  nextWithIdleTimeout,
  SUBAGENT_IDLE_TIMEOUT_MS
} = require(path.join(repoRoot, 'src/main/task-runtime/subagent-execution.ts'))
const { TransactionQueue } = require(path.join(repoRoot, 'src/main/task-runtime/transaction-queue.ts'))
const { TaskStore } = require(path.join(repoRoot, 'src/main/task-runtime/task-store.ts'))
const { TaskRunner } = require(path.join(repoRoot, 'src/main/task-runtime/task-runner.ts'))

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function testSubagentToolsAndTimeoutConstant() {
  const coderTools = getSubagentToolNames('coder')
  const generalTools = getSubagentToolNames('general')
  assert.ok(coderTools.includes('edit_files'), 'coder subagent must have edit_files')
  assert.ok(generalTools.includes('edit_files'), 'general subagent must have edit_files')
  assert.equal(SUBAGENT_IDLE_TIMEOUT_MS, 120_000)
}

async function testStreamingToolCallHeartbeatPreventsFalseIdleTimeout() {
  const encoder = new TextEncoder()
  const frames = [
    JSON.stringify({ choices: [{ delta: { reasoning_content: 'Planning CSS update...' } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'write_file', arguments: '{"file_path":"a.css",' } }] } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"content":".a { color: ' } }] } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'var(--brand-primary); ' } }] } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'background: var(--bg-content); }"}' } }] } }] }),
    JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
    '[DONE]'
  ]

  mockNetFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: new ReadableStream({
      async start(controller) {
        for (const frame of frames) {
          await sleep(55)
          controller.enqueue(encoder.encode(`data: ${frame}\n\n`))
        }
        controller.close()
      }
    })
  })

  const provider = new OpenAICompatibleProvider('test-key', 'http://localhost:9999/v1')
  const stream = provider.chatStream([{ role: 'user', content: 'update css' }], { model: 'test-model' })
  const iterator = stream[Symbol.asyncIterator]()

  let timedOut = false
  const toolDeltas = []
  let finalMessage = null

  // Total stream duration (~385ms) exceeds the 180ms idle timeout, proving tool_call_delta resets the watchdog.
  while (true) {
    const next = await nextWithIdleTimeout(iterator, 180, () => { timedOut = true })
    if (next.done) break
    if (next.value.type === 'tool_call_delta') toolDeltas.push(next.value)
    if (next.value.type === 'message') finalMessage = next.value.message
  }

  assert.equal(timedOut, false)
  assert.equal(toolDeltas.length, 4)
  assert.ok(toolDeltas.every(event => event.name === 'write_file'))
  assert.ok(finalMessage && Array.isArray(finalMessage.tool_calls) && finalMessage.tool_calls.length === 1)
  assert.deepEqual(JSON.parse(finalMessage.tool_calls[0].function.arguments), {
    file_path: 'a.css',
    content: '.a { color: var(--brand-primary); background: var(--bg-content); }'
  })

  // Boundary case: genuine stall must still trigger idle timeout.
  let stalledTimedOut = false
  const stalledIterator = (async function* () {
    await sleep(250)
    yield { type: 'delta', content: 'too late' }
  })()[Symbol.asyncIterator]()
  await assert.rejects(
    () => nextWithIdleTimeout(stalledIterator, 80, () => { stalledTimedOut = true }),
    /没有模型或工具进展/
  )
  assert.equal(stalledTimedOut, true)
}

async function testTransactionQueueBusyRetryAndTaskStoreConcurrency() {
  const queue = new TransactionQueue()
  let beginCalls = 0
  let rollbacks = 0
  const flakyDb = {
    async exec(sql) {
      if (sql === 'BEGIN IMMEDIATE') {
        beginCalls += 1
        if (beginCalls <= 2) {
          const err = new Error('SQLITE_BUSY: database is locked')
          err.code = 'SQLITE_BUSY'
          throw err
        }
      }
      if (sql === 'ROLLBACK') rollbacks += 1
    }
  }
  const value = await queue.run(flakyDb, async () => 'ok')
  assert.equal(value, 'ok')
  assert.equal(beginCalls, 3)
  assert.equal(rollbacks, 0)

  // Non-busy errors should fail immediately without retries.
  let nonBusyAttempts = 0
  await assert.rejects(
    () => queue.run({ async exec() {} }, async () => {
      nonBusyAttempts += 1
      throw new Error('constraint failed')
    }),
    /constraint failed/
  )
  assert.equal(nonBusyAttempts, 1)

  // Real SQLite concurrent writes + checkpoint write-amplification check.
  const store = new TaskStore()
  const run = await store.upsertPlan('session-1', 'msg-1', {
    title: 'Concurrent write stress',
    steps: [
      { id: 's1', title: 'Step 1', status: 'pending' },
      { id: 's2', title: 'Step 2', status: 'pending' },
      { id: 's3', title: 'Step 3', status: 'pending' }
    ]
  }, 'running')

  await Promise.all([
    store.setStepStatus(run.id, 's1', 'running', { detail: 'started' }),
    store.setStepStatus(run.id, 's2', 'running', { detail: 'started' }),
    store.setStepStatus(run.id, 's3', 'running', { detail: 'started' })
  ])

  const bursts = []
  for (let i = 0; i < 15; i++) {
    const stepId = `s${(i % 3) + 1}`
    bursts.push(store.appendEvent(run.id, stepId, 'tool_call', { index: i }))
    bursts.push(store.setStepStatus(run.id, stepId, 'running', { detail: `progress ${i}` }))
  }
  bursts.push(store.appendEvents(run.id, [
    { stepId: 's1', type: 'batch_a', payload: { n: 1 } },
    { stepId: 's2', type: 'batch_b', payload: { n: 2 } }
  ]))
  await Promise.all(bursts)

  const db = await store.getDatabase()
  const checkpointRow = await db.get('SELECT COUNT(*) AS count FROM task_checkpoints WHERE task_run_id = ?', run.id)
  // 1 for plan creation + 3 for pending->running transitions; none for the 15 running->running progress updates.
  assert.equal(checkpointRow.count, 4, `Expected 4 checkpoints, got ${checkpointRow.count}`)
  const eventRow = await db.get('SELECT COUNT(*) AS count FROM task_events WHERE task_run_id = ?', run.id)
  // 1 plan_created + 3 initial running + 15 tool_call + 15 progress + 2 batch events = 36
  assert.equal(eventRow.count, 36, `Expected 36 events, got ${eventRow.count}`)
  await db.close()
}

async function testContinuousConcurrencyPoolAndAntigravitySerialization() {
  const store = new TaskStore()
  const runner = new TaskRunner(store)
  const timeline = []
  const attempts = new Map()

  runner.setExecutor(async ({ step }) => {
    const count = (attempts.get(step.id) || 0) + 1
    attempts.set(step.id, count)
    timeline.push({ event: 'start', id: step.id, attempt: count, at: Date.now() })
    if (step.id === 'slow') {
      await sleep(260)
      timeline.push({ event: 'end', id: step.id, attempt: count, at: Date.now() })
      return { resultSummary: 'slow ok' }
    }
    if (step.id === 'flaky' && count === 1) {
      await sleep(25)
      timeline.push({ event: 'fail', id: step.id, attempt: count, at: Date.now() })
      throw new Error('transient glitch')
    }
    await sleep(25)
    timeline.push({ event: 'end', id: step.id, attempt: count, at: Date.now() })
    return { resultSummary: `${step.id} ok` }
  })

  const run = await runner.updatePlan('session-pool', 'msg-pool', {
    title: 'Continuous pool test',
    steps: [
      { id: 'slow', title: 'Slow step', status: 'pending' },
      { id: 'flaky', title: 'Flaky step', status: 'pending' },
      { id: 'after-flaky', title: 'Dependent step', status: 'pending', dependencies: ['flaky'] }
    ]
  })

  const finished = await runner.executeRun(run.id, { maxConcurrency: 2 })
  assert.equal(finished.status, 'completed')

  const slowEnd = timeline.find(e => e.id === 'slow' && e.event === 'end')
  const flakyRetryStart = timeline.find(e => e.id === 'flaky' && e.event === 'start' && e.attempt === 2)
  const depEnd = timeline.find(e => e.id === 'after-flaky' && e.event === 'end')

  assert.ok(slowEnd && flakyRetryStart && depEnd)
  assert.ok(
    flakyRetryStart.at < slowEnd.at,
    'Flaky step should retry immediately without waiting for slow sibling step'
  )
  assert.ok(
    depEnd.at < slowEnd.at,
    'Dependent step should start and complete while slow sibling step is still running'
  )

  // Verify Antigravity steps stay serialized while other agents still run concurrently.
  let agyActive = 0
  let maxAgyActive = 0
  let nonAgyOverlapWithAgy = false
  runner.setExecutor(async ({ step }) => {
    if (step.agentId === 'antigravity') {
      agyActive += 1
      maxAgyActive = Math.max(maxAgyActive, agyActive)
      await sleep(80)
      agyActive -= 1
      return { resultSummary: 'agy ok' }
    }
    await sleep(20)
    if (agyActive > 0) nonAgyOverlapWithAgy = true
    await sleep(20)
    return { resultSummary: 'internal ok' }
  })

  const agyRun = await runner.updatePlan('session-agy', 'msg-agy', {
    title: 'Antigravity serialization test',
    steps: [
      { id: 'agy-1', title: 'Agy 1', status: 'pending', agentId: 'antigravity' },
      { id: 'agy-2', title: 'Agy 2', status: 'pending', agentId: 'antigravity' },
      { id: 'internal-1', title: 'Internal 1', status: 'pending', agentId: 'agentpet' }
    ]
  })
  const agyFinished = await runner.executeRun(agyRun.id, { maxConcurrency: 3 })
  assert.equal(agyFinished.status, 'completed')
  assert.equal(maxAgyActive, 1, 'Antigravity steps must not overlap')
  assert.equal(nonAgyOverlapWithAgy, true, 'Internal step should still run concurrently alongside Antigravity')

  const db = await store.getDatabase()
  await db.close()
}

async function main() {
  try {
    await testSubagentToolsAndTimeoutConstant()
    await testStreamingToolCallHeartbeatPreventsFalseIdleTimeout()
    await testTransactionQueueBusyRetryAndTaskStoreConcurrency()
    await testContinuousConcurrencyPoolAndAntigravitySerialization()
    console.log('All subagent reliability verification tests passed!')
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
