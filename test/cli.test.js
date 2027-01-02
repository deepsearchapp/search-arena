import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

// The tests bring their own proxy, so one on this computer must not get in their way.
for (const name of Object.keys(process.env)) if (/_proxy$/i.test(name)) delete process.env[name]
const cli = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], {encoding: 'utf8'})
const utf16 = text => Buffer.from('\uFEFF' + text.replaceAll('\n', '\r\n'), 'utf16le')
const powershell = command => spawnSync('powershell.exe', ['-NoProfile', '-Command',
  '[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(437); node src/cli.js ' + command + '; exit $LASTEXITCODE'], {encoding: 'utf8'})
const examples = ['suite', 'old-search', 'new-search'].map(name => 'examples/' + name + '.json')
const load = path => JSON.parse(readFileSync(path, 'utf8'))

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'search-arena-'))
  t.after(() => rmSync(dir, {recursive: true}))
  const path = join(dir, 'run.json')
  writeFileSync(path, cli('sheet', examples[0], '--name', 'mine').stdout)
  return {dir, path}
}

test('the demo output in the README is the real one', () => {
  const {stdout, status} = cli('demo')
  assert.equal(status, 0)
  assert.ok(readFileSync('README.md', 'utf8').includes('```text\n' + stdout + '```'), 'Update the README')
  assert.equal(cli('compare', ...examples).stdout, stdout)
})

test('JSON output has the lost question and what was opened', () => {
  const report = JSON.parse(cli('demo', '--json').stdout)
  assert.deepEqual([report.version, report.top, report.questions], [1, 3, 4])
  assert.deepEqual(report.runs.map(run => [run.name, run.found, run.mrr]), [['old-search', 3, 0.5], ['new-search', 3, 0.75]])
  assert.deepEqual([report.runs[1].lost, report.runs[1].gained], [['last-ferry'], ['step-free']])
  assert.equal(report.cases[0].results[1].opened.length, 3)
})

test('a single run shows what it missed', () => {
  const {status, stdout} = cli('compare', ...examples.slice(0, 2))
  assert.equal(status, 0)
  assert.match(stdout, /^old-search {3}3\/4 {5}0\.500 {3}0\n/m)
  assert.match(stdout, /old-search missed step-free\n {2}needed .* {2}\(#4\)\n {2}opened {3}https:\/\/port\.example\/guide\n/)
  assert.doesNotMatch(stdout, /lost|gained|nobody/i)
  const {runs} = JSON.parse(cli('compare', ...examples.slice(0, 2), '--json').stdout)
  assert.deepEqual(runs.map(run => [run.name, run.found]), [['old-search', 3]])
})

test('exit codes separate a finished check, a lost question and an error', () => {
  assert.equal(cli('compare', ...examples).status, 0)
  assert.equal(cli('compare', ...examples, '--fail-on-loss').status, 1)
  assert.equal(cli('compare', ...examples, '--fail-on-loss', '--top', '4').status, 0)
  assert.equal(cli('compare', examples[0], examples[1], 'missing.json').status, 2)
})

test('mistyped commands and options are refused', () => {
  for (const args of [['compare'], ['compare', examples[0]], ['compare', examples[0], examples[1], '--fail-on-loss'], ['nope'], ['constructor'], ['demo', '--fail-on-loss'],
    ['demo', 'extra'], ['demo', '--top', '3.5'], ['demo', '--top', '0'], ['compare', ...examples, '--to', '3'], ['compare', ...examples, '--', 'ls'],
    ['fresh', '../..', '--json'], ['run'], ['run', examples[1], '--json', '--', 'ls'], ['run', examples[1]], ['sheet', examples[0]], ['baseline', examples[0], 'best']]) {
    const {status, stdout, stderr} = cli(...args)
    assert.equal(status, 2, args.join(' '))
    assert.equal(stdout, '')
    assert.match(stderr, /^search-arena: /)
  }
})

test('--json errors stay machine-readable', () => {
  const {status, stdout, stderr} = cli('compare', ...examples, '--json', '--top', 'x')
  assert.equal(status, 2)
  assert.match(JSON.parse(stdout).error, /--top/)
  assert.equal(stderr, '')
})

test('errors name the file and cannot control the terminal', t => {
  const {path} = workspace(t)
  assert.match(cli('compare', ...examples.slice(0, 2), 'not-there.json').stderr, /not-there\.json/)
  writeFileSync(path, '{')
  assert.match(cli('compare', ...examples.slice(0, 2), path).stderr, /run\.json is not valid JSON/)
  assert.doesNotMatch(cli('compare', ...examples.slice(0, 2), 'a\u001b[31m\u202e.json').stderr, /[\u001b\u202e]/)
})

test('run passes each question to the command as one argument, without a shell', t => {
  const {dir, path} = workspace(t)
  const made = load(path)
  made.results[0].query = '$(touch ' + join(dir, 'oops') + '); `ls` "x" & y'
  writeFileSync(path, JSON.stringify(made))
  const log = join(dir, 'asked.jsonl')
  const search = `require('fs').appendFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)) + '\\n')
    console.log('https://port.example/timetable\\r\\n\\n  https://port.example/guide')`
  const {status, stdout, stderr} = cli('run', path, '--', process.execPath, '-e', search, log, '--json')
  assert.equal(status, 0, stderr)
  assert.equal(stdout, '')
  assert.match(stderr, /^1\/4 {2}last-ferry {2}2 links\n/)
  const asked = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(asked, load(path).results.map(row => ['--json', row.query]))
  assert.deepEqual(load(path).results[0].urls, ['https://port.example/timetable', 'https://port.example/guide'])
  assert.ok(load(path).recordedAt)
  assert.ok(!existsSync(join(dir, 'oops')))
})

test('sheets saved as UTF-16 or with a byte order mark are read', t => {
  const {path} = workspace(t)
  const blank = readFileSync(path, 'utf8')
  for (const bytes of [utf16(blank), Buffer.from('\uFEFF' + blank)]) {
    writeFileSync(path, bytes)
    const {status, stderr} = cli('run', path, '--', process.execPath, '-e', 'console.log("https://port.example/fares")')
    assert.equal(status, 0, stderr)
    assert.equal(cli('compare', ...examples.slice(0, 2), path).status, 0)
  }
  writeFileSync(path, utf16(blank.slice(0, 100)))
  assert.match(cli('compare', ...examples.slice(0, 2), path).stderr, /run\.json is not valid JSON/)
})

test('a sheet saved in Windows PowerShell keeps every question as written', {skip: process.platform !== 'win32'}, t => {
  const {dir, path} = workspace(t)
  const suite = load(examples[0])
  suite.cases[0].query = 'Wann fährt die letzte Fähre am Sonntag – vor 23:30 Uhr?'
  writeFileSync(join(dir, 'suite.json'), JSON.stringify(suite))
  const {status, stderr} = powershell("sheet '" + join(dir, 'suite.json') + "' --name mine > '" + path + "'")
  assert.equal(status, 0, stderr)
  assert.equal(cli('run', path, '--', process.execPath, '-e', '').status, 0)
  assert.deepEqual(load(path).results.map(row => row.query), suite.cases.map(row => row.query))
})

test('a command that cannot start is named', t => {
  const {path} = workspace(t)
  assert.match(cli('run', path, '--', 'no-such-command-here').stderr, /Could not start no-such-command-here \(ENOENT\)/)
  if (process.platform === 'win32') assert.match(cli('run', path, '--', 'npx', 'search').stderr, /npx \(ENOENT\).*like node search\.js/)
})

test('a failed search is not recorded as a miss, and the next run continues', t => {
  const {dir, path} = workspace(t)
  const count = join(dir, 'count')
  writeFileSync(count, '')
  const search = `const fs = require('fs'), file = process.argv[1], ok = process.argv[2] === 'ok'
    fs.appendFileSync(file, '.')
    if (!ok && fs.statSync(file).size === 3) { console.log('https://port.example/partial'); process.exit(7) }
    console.log('https://port.example/fares')`
  const first = cli('run', path, '--', process.execPath, '-e', search, count, 'busy')
  assert.equal(first.status, 2)
  assert.match(first.stderr, /closed-pier failed \(exit 7\)\. 2 of 4 saved/)
  assert.deepEqual(load(path).results.map(row => row.urls?.length ?? null), [1, 1, null, null])
  assert.equal(cli('compare', examples[0], examples[1], path).status, 2)

  assert.equal(cli('run', path, '--', process.execPath, '-e', search, count, 'ok').status, 0)
  assert.equal(readFileSync(count, 'utf8').length, 5)
  assert.equal(cli('compare', examples[0], examples[1], path).status, 0)
  const again = cli('run', path, '--', process.execPath, '-e', search, count, 'ok')
  assert.match(again.stderr, /already full/)
  assert.equal(readFileSync(count, 'utf8').length, 5)
})

test('the example waits for a busy search and gives up when that does not help', () => {
  const ask = answers => {
    const fake = `const headers = {'retry-after': '0.01'}
      const answers = {
        tooBusy: () => Response.json({error: {code: 'cirrussearch-too-busy-error', info: 'Search is too busy.'}}, {headers}),
        tooMany: () => new Response('', {status: 429, headers}),
        tooLong: () => new Response('', {status: 429, headers: {'retry-after': '3600'}}),
        mistake: () => Response.json({error: {code: 'badvalue', info: 'Unrecognized value.'}}),
        found: () => Response.json({query: {search: [{title: 'Tower Bridge'}]}})
      }
      const next = ${JSON.stringify(answers)}
      globalThis.fetch = async () => answers[next.shift()]()
      process.on('exit', () => console.error('left ' + next.length))`
    const {status, stdout, stderr} = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(fake),
      'examples/wikipedia.js', 'engine_autoselect', 'Which bridge opens?'], {encoding: 'utf8'})
    return [status, stdout, stderr.match(/left \d/)[0], stderr]
  }
  const page = 'https://en.wikipedia.org/wiki/Tower_Bridge\n'
  assert.deepEqual(ask(['tooBusy', 'tooMany', 'found']).slice(0, 3), [0, page, 'left 0'])
  assert.deepEqual(ask(Array(5).fill('tooMany')).slice(0, 3), [1, '', 'left 1'])
  assert.deepEqual(ask(['mistake', 'found']).slice(0, 3), [1, '', 'left 1'])
  const [status, , left, stderr] = ask(['tooLong', 'found'])
  assert.deepEqual([status, left], [1, 'left 1'])
  assert.match(stderr, /Wikipedia: status 429.* 3600 seconds/)
})

test('output that is not a list of URLs stops the run', t => {
  const {path} = workspace(t)
  const {status, stderr} = cli('run', path, '--', process.execPath, '-e', 'console.log("10 results")')
  assert.equal(status, 2)
  assert.match(stderr, /last-ferry failed \(Expected an http or https URL.*10 results/)
  assert.equal(load(path).results[0].urls, null)
  assert.match(cli('run', path, '--', 'no-such-command-here', '--json').stderr, /ENOENT/)
  assert.match(cli('run', path, '--', process.execPath, '-e', '').stderr, /No links for any question/)
})

test('a question that looks like an option is never passed on', t => {
  const {path} = workspace(t)
  const made = load(path)
  made.results[0].query = '--output=/tmp/x'
  writeFileSync(path, JSON.stringify(made))
  assert.match(cli('run', path, '--', process.execPath, '-e', '').stderr, /Reword last-ferry/)
})

test('a damaged sheet is refused before anything is searched', t => {
  const {path} = workspace(t)
  const made = load(path)
  delete made.results[3].urls
  writeFileSync(path, JSON.stringify(made))
  const {status, stderr} = cli('run', path, '--', 'no-such-command-here')
  assert.equal(status, 2)
  assert.match(stderr, /Expected a sheet/)
})

const needsProxySupport = !process.allowedNodeEnvironmentFlags.has('--use-env-proxy') && 'needs Node.js 22.21'
test('the proxy from the environment is used, and a blocked site is named', {skip: needsProxySupport}, async t => {
  const {path} = workspace(t)
  const asked = []
  const proxy = createServer().on('connect', (request, socket) => {
    asked.push(request.url)
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const run = (...args) => promisify(execFile)(process.execPath, ['src/cli.js', ...args], {env}).catch(error => error)
  const {code, stderr} = await run('fresh', 'port/ferry')
  await run('run', path, '--', process.execPath, '-e', 'fetch("https://search.example/")')
  proxy.close()
  assert.deepEqual(asked, ['api.github.com:443', 'search.example:443'])
  assert.equal(code, 2)
  assert.match(stderr, /^search-arena: Could not reach GitHub for port\/ferry: .*403/)
})

const blocked = 'data:text/javascript,globalThis.fetch=async()=>new Response("",{status:403,headers:{"x-deny-reason":"host_not_allowed"}})'
test('a proxy that answers in place of the site is recognized', () => {
  const {status, stderr} = spawnSync(process.execPath, ['--import', blocked, 'src/cli.js', 'fresh', 'port/ferry'], {encoding: 'utf8'})
  assert.equal(status, 2)
  assert.match(stderr, /Could not reach GitHub for port\/ferry: a proxy blocked the request/)
})

test('a command ends with its answer or when it is stopped, even if the proxy never answers', {skip: needsProxySupport}, async t => {
  const proxy = createServer().on('connect', (request, socket) => {
    socket.on('error', () => {})
    t.after(() => socket.destroy())
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.close())
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const args = ['src/cli.js', 'fresh', 'port/ferry']
  const soon = 'data:text/javascript,const{timeout}=AbortSignal;AbortSignal.timeout=()=>timeout.call(AbortSignal,500)'
  const run = promisify(execFile)(process.execPath, ['--import', soon, ...args], {env, timeout: 10000})
  const {code, stderr} = await run.catch(error => error)
  assert.equal(code, 2)
  assert.match(stderr, /due to timeout/)

  // Windows can't replace one process with another, so there the second one goes on for a while.
  if (process.platform === 'win32') return
  const child = spawn(process.execPath, args, {env})
  await once(proxy, 'connect')
  child.kill('SIGKILL')
  // The output stays open as long as any process can write to it.
  await once(child, 'close', {signal: AbortSignal.timeout(5000)})
})
