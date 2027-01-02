import { spawnSync } from 'node:child_process'
import { address, check } from './score.js'

// Fills a sheet by running a search command once per question. The command starts
// without a shell and gets the question as its last argument. It prints one URL per
// line. A failed search stops the run and leaves null behind, because an empty list
// would count as a miss. Running the same sheet again continues from there. A command
// has five minutes, so that it can wait when a search allows only a few requests a minute.
export function fill(sheet, [command, ...args], save, log = () => {}) {
  check(sheet?.version === 1 && Array.isArray(sheet.results) &&
    sheet.results.every(row => typeof row?.query === 'string' && (row.urls === null || Array.isArray(row.urls))),
  'Expected a sheet. Make one with search-arena sheet')
  check(command, 'Put your search command after --')
  const waiting = sheet.results.filter(row => row.urls === null)
  const total = sheet.results.length
  let done = total - waiting.length
  for (const row of waiting) {
    check(!row.query.startsWith('-'), 'Reword ' + row.id + '. A command could read its first dash as an option')
    const {error, signal, status, stdout} = spawnSync(command, [...args, row.query], {
      encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'], timeout: 300000
    })
    const failed = reason => 'The search for ' + row.id + ' failed (' + reason + '). ' +
      done + ' of ' + total + ' saved. Run this again to continue'
    check(!['ENOENT', 'EINVAL'].includes(error?.code), 'Could not start ' + command + ' (' + error?.code + '). ' +
      (process.platform === 'win32' ? 'Start scripts and npm commands with the program that runs them, like node search.js' : 'Check the command after --'))
    check(!error && status === 0, failed(error?.code ?? signal ?? 'exit ' + status))
    const urls = stdout.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 100)
    try { urls.forEach(address) } catch (problem) { check(false, failed(problem.message)) }
    row.urls = urls
    sheet.recordedAt = new Date().toISOString()
    save(sheet)
    log(++done + '/' + total + '  ' + row.id + '  ' + urls.length + (urls.length === 1 ? ' link' : ' links'))
  }
  if (!waiting.length) log('This sheet is already full. Make a new one to search again')
  else if (sheet.results.every(row => !row.urls.length)) log('No links for any question. Check what the command prints')
  return sheet
}
