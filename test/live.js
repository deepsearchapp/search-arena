// Runs the live commands from the README. Asks GitHub 4 times and Wikipedia 8 times.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const dir = mkdtempSync(join(tmpdir(), 'search-arena-live-'))
const file = name => join(dir, name + '.json')
const cli = (...args) => new Promise(resolve => {
  execFile(process.execPath, ['src/cli.js', ...args], (error, stdout, stderr) =>
    resolve({status: error ? error.code : 0, stdout, stderr}))
})
async function make(name, ...args) {
  const {status, stdout, stderr} = await cli(...args)
  assert.equal(status, 0, stderr)
  writeFileSync(file(name), stdout)
  return stdout
}
const compare = async (...args) => JSON.parse(await make('report-' + args[1].split('/').at(-1), 'compare', ...args, '--json'))

async function github() {
  const suite = JSON.parse(await make('suite', 'fresh'))
  assert.equal(suite.cases.length, 8)
  for (const {accept: [url]} of suite.cases) assert.match(url, /^https:\/\/github\.com\/.+\/releases\/tag\/v?[\d.]+$/)
  await make('recent', 'baseline', file('suite'), 'recent')
  await make('words', 'baseline', file('suite'), 'words')
  const {runs} = await compare(file('suite'), file('recent'), file('words'), '--top', '5')
  assert.ok(runs.every(run => run.found >= 6), 'Both rankings should list most pages')
  const newest = suite.documents.map(page => page.published).sort().at(-1)
  return 'GitHub: 8 questions, newest release ' + newest.slice(0, 10)
}

async function wikipedia() {
  const names = {default: 'engine_autoselect', 'text-only': 'classic_noboostlinks'}
  for (const [name, ranking] of Object.entries(names)) {
    await make(name, 'sheet', 'examples/wikipedia.json', '--name', name)
    for (let tries = 1; ; tries++) {
      const {status, stderr} = await cli('run', file(name), '--', process.execPath, 'examples/wikipedia.js', ranking)
      if (status === 0) break
      assert.ok(tries < 5, stderr)
      await wait(4000) // Busy or slow. The same command continues from the last saved row
    }
  }
  const {runs} = await compare('examples/wikipedia.json', file('default'), file('text-only'))
  assert.ok(runs.every(run => run.found >= 2), 'Wikipedia should find at least half of these articles')
  return 'Wikipedia: ' + runs.map(run => run.name + ' ' + run.found + '/4').join(', ')
}

try {
  console.log((await Promise.all([github(), wikipedia()])).join('\n'))
} finally { rmSync(dir, {recursive: true}) }
