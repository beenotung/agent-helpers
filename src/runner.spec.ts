import { strict as assert } from 'assert'
import { ConcurrentRunner, Runner, SequentialRunner } from './runner'

let interval = 100

let running = 0
let maxRunning = 0

function timestamp() {
  return new Date().toISOString()
}

async function run(i: number) {
  running++
  maxRunning = Math.max(maxRunning, running)
  console.log(`${timestamp()} start ${i}`)
  try {
    await new Promise(resolve => setTimeout(resolve, interval))
  } finally {
    running--
  }
  console.log(`${timestamp()} end ${i}`)
}

async function test(name: string, runner: Runner, expectedPeak: number) {
  console.log(`=== ${name} ===`)
  running = 0
  maxRunning = 0
  let start = Date.now()
  let result = []
  for (let i = 1; i <= 10; i++) {
    result.push(runner.run(() => run(i)))
  }
  await Promise.all(result)
  let end = Date.now()
  assert.equal(maxRunning, expectedPeak, `${name} peak concurrency`)
  console.log(`${name} took ${end - start}ms, peak ${maxRunning}`)
}

async function test_result() {
  let runner = new SequentialRunner()
  let result = await runner.run(() => 'test result')
  assert.equal(result, 'test result')
}

async function main() {
  await test_result()
  await test('SequentialRunner', new SequentialRunner(), 1)
  await test('ConcurrentRunner', new ConcurrentRunner(5), 5)
  console.log('=== all tests passed ===')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
