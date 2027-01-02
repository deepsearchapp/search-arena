#!/usr/bin/env node
import './proxy.js'
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { baseline, fresh } from './fresh.js'
import { render } from './render.js'
import { fill } from './run.js'
import { check, compare, sheet } from './score.js'

const help = `Search Arena 1.1.1 · Which search finds the page your agent needs?

  search-arena demo [--top 3] [--json]
  search-arena fresh [OWNER/REPO...] > suite.json
  search-arena sheet SUITE --name NAME > run.json
  search-arena run RUN -- COMMAND [ARG...]
  search-arena baseline SUITE recent|words > run.json
  search-arena compare SUITE RUN... [--top 3] [--json] [--fail-on-loss]

  fresh      Write questions about releases published on GitHub
  sheet      Copy the questions, without the answers, for one search tool
  run        Fill a sheet with your search command. It gets each question as
             the last argument and prints one URL per line
  baseline   Rank the releases found by fresh, to try a comparison right away
  compare    Check who found an accepted page within the first --top links.
             With one run, show what it missed

Only fresh contacts the network, plus whatever your own command does.
Exit 0 finished · 1 a run lost a question (--fail-on-loss) · 2 error`

function read(path) {
  let bytes
  try {
    const stat = statSync(path)
    check(stat.isFile() && stat.size <= 16 * 1024 * 1024)
    bytes = readFileSync(path)
  } catch { throw new Error('Could not read ' + path + ' (JSON files up to 16 MiB)') }
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8'
  try { return JSON.parse(new TextDecoder(encoding).decode(bytes)) } catch { throw new Error(path + ' is not valid JSON') }
}

// Swap in the finished file, so stopping halfway cannot damage earlier results.
function write(path, data) {
  const unfinished = path + '.' + process.pid + '.tmp'
  writeFileSync(unfinished, JSON.stringify(data, null, 2) + '\n', {mode: statSync(path).mode})
  renameSync(unfinished, path)
}

const example = name => fileURLToPath(new URL('../examples/' + name + '.json', import.meta.url))
const printable = text => stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu, c => c === '\n' ? c : '�')
const json = data => {
  const text = JSON.stringify(data, null, 2)
  console.log(process.platform !== 'win32' || process.stdout.isTTY ? text :
    text.replace(/[^\0-\x7f]/g, c => '\\u' + c.charCodeAt().toString(16).padStart(4, '0')))
}

// fresh, sheet and baseline always print JSON, so --json changes nothing there.
const options = {
  demo: ['top', 'json'], fresh: ['json'], sheet: ['name', 'json'], baseline: ['json'], run: [],
  compare: ['top', 'json', 'fail-on-loss']
}

async function main(argv) {
  const cut = argv.indexOf('--')
  const {values, positionals: [action, ...files]} = parseArgs({
    args: cut < 0 ? argv : argv.slice(0, cut), allowPositionals: true,
    options: {
      top: {type: 'string'}, name: {type: 'string'}, json: {type: 'boolean'},
      'fail-on-loss': {type: 'boolean'}, help: {type: 'boolean', short: 'h'}, version: {type: 'boolean'}
    }
  })
  if (values.version) return console.log('1.1.1')
  if (values.help || !argv.length) return console.log(help)

  const usage = 'Unexpected arguments. See search-arena --help'
  check(Object.hasOwn(options, action ?? '') && (cut < 0 || action === 'run') &&
    Object.keys(values).every(option => options[action].includes(option)), usage)

  if (action === 'fresh') return json(await fresh(files.length ? files : undefined))
  if (action === 'sheet' && files.length === 1) return json(sheet(read(files[0]), values.name))
  if (action === 'baseline' && files.length === 2) return json(baseline(read(files[0]), files[1]))
  if (action === 'run' && files.length === 1) {
    fill(read(files[0]), argv.slice(cut < 0 ? argv.length : cut + 1), data => write(files[0], data),
      line => console.error(printable(line)))
    return
  }
  check(action === 'demo' ? !files.length : action === 'compare' && files.length >= 2, usage)
  check(!values['fail-on-loss'] || files.length > 2, '--fail-on-loss needs a second run to compare with the first')
  if (action === 'demo') files.push(...['suite', 'old-search', 'new-search'].map(example))
  const [suite, ...runs] = files.map(read)
  const {top = '3'} = values
  const report = compare(suite, runs, /^\d+$/.test(top) ? Number(top) : NaN)
  if (values.json) json(report)
  else console.log(printable(render(report)))
  if (values['fail-on-loss'] && report.runs.some(run => run.lost.length)) process.exitCode = 1
}

const argv = process.argv.slice(2)
main(argv).catch(error => {
  // The other commands are usually redirected to a file, which would hide the error.
  if (['demo', 'compare'].includes(argv[0]) && argv.includes('--json')) json({version: 1, error: error.message})
  else console.error(printable('search-arena: ' + error.message))
  process.exitCode = 2
}).finally(() => {
  // A proxy can keep the connection of a request that timed out for minutes, and Node.js would wait for that.
  process.stdout.write('', () => process.exit())
})
