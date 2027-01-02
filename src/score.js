import { createHash } from 'node:crypto'

export function check(ok, message) {
  if (!ok) throw new Error(message)
}

const label = text => typeof text === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(text)
const tracking = /^(?:utm_[^=]*|gclid|fbclid|msclkid|srsltid)(?:=|$)/i

// C++ and C%2B%2B name the same page, and so do [slug] and %5Bslug%5D. In a query,
// & + ; and = have their own meaning, so escaping those makes a difference there.
const plain = (text, characters) => text.replace(/%[0-9a-f]{2}/gi, code => {
  const character = String.fromCharCode(parseInt(code.slice(1), 16))
  return characters.test(character) ? character : code.toUpperCase()
})

// Search tools write the same address in different ways. The key ignores http or
// https, www, a trailing slash, #fragments, tracking parameters and escaped
// punctuation. Everything else has to match, including capital letters in the path.
export function address(raw) {
  const problem = 'Expected an http or https URL without a login: ' + String(raw).slice(0, 100)
  check(typeof raw === 'string' && raw.length <= 4096 && URL.canParse(raw), problem)
  const url = new URL(raw)
  check(/^https?:$/.test(url.protocol) && !url.username && !url.password, problem)
  const path = plain(url.pathname.replace(/\/+$/, ''), /(?![#%/?\\])[!-~]/)
  const query = plain(url.search.slice(1).split('&').filter(part => part && !tracking.test(part)).join('&'),
    /(?![#%&+;=])[!-~]/)
  return {url: url.href, key: url.host.replace(/^www\./, '') + path + (query && '?' + query)}
}

export function load(suite) {
  check(suite?.version === 1 && Array.isArray(suite.cases) &&
    suite.cases.length > 0 && suite.cases.length <= 1000, 'Expected a version 1 suite with 1 to 1000 cases')
  const ids = new Set()
  const cases = suite.cases.map((item, index) => {
    const {id, query, accept} = item ?? {}
    check(label(id) && !ids.has(id), 'Case ' + (index + 1) + ' needs its own short id, such as "refund-policy"')
    ids.add(id)
    check(typeof query === 'string' && query.trim() && query.length <= 2000 && !/[\p{Cc}\p{Cf}]/u.test(query),
      id + ' needs a one-line query of up to 2000 characters')
    check(Array.isArray(accept) && accept.length > 0 && accept.length <= 100, id + ' needs 1 to 100 accepted URLs')
    return {id, query, accept: accept.map(address)}
  })
  // Covers the questions only. Correcting an accepted URL keeps recorded runs usable.
  const suiteId = createHash('sha256').update(JSON.stringify(cases.map(c => [c.id, c.query])))
    .digest('hex').slice(0, 16)
  return {suiteId, cases}
}

// Everything a search tool needs and none of the answers. null means not searched yet.
export function sheet(suite, name) {
  check(label(name), 'Name the run with letters, digits, dots, underscores or hyphens')
  const {suiteId, cases} = load(suite)
  return {version: 1, name, suiteId, results: cases.map(({id, query}) => ({id, query, urls: null}))}
}

function lists(run, suiteId, cases) {
  check(run?.version === 1 && label(run.name) && Array.isArray(run.results),
    'Expected a version 1 run with a name and results')
  check(run.suiteId === suiteId, run.name + ' answers a different set of questions. Make a new sheet from this suite')
  const rows = new Map(run.results.map(row => [row?.id, row]))
  check(rows.size === run.results.length && rows.size === cases.length && cases.every(c => rows.has(c.id)),
    run.name + ' needs exactly one result for each question')
  return cases.map(({id, query}) => {
    const {query: asked = query, urls} = rows.get(id)
    check(asked === query, run.name + ' changed the question for ' + id + '. Ask every search the same thing')
    check(urls !== null, run.name + ' has no result for ' + id +
      '. If the search failed, repeat it. If it came back empty, use []')
    check(Array.isArray(urls) && urls.length <= 100, run.name + ' needs a list of up to 100 URLs for ' + id)
    return urls.map(address)
  })
}

// Repeated pages stay in the list. Each one uses up a link the agent could have opened.
function inspect(list, keys, top) {
  const rank = list.findIndex(item => keys.includes(item.key)) + 1
  const opened = list.slice(0, top)
  return {
    rank: rank || null,
    found: rank > 0 && rank <= top,
    repeats: opened.length - new Set(opened.map(item => item.key)).size,
    opened: opened.map(item => item.url)
  }
}

export function compare(suite, runs, top = 3) {
  check(Number.isInteger(top) && top >= 1 && top <= 100, '--top needs a whole number from 1 to 100')
  check(runs.length >= 1 && runs.length <= 8, 'Compare 1 to 8 runs')
  const {suiteId, cases} = load(suite)
  const ranked = runs.map(run => lists(run, suiteId, cases))
  check(new Set(runs.map(run => run.name)).size === runs.length, 'Give each run its own name')

  const rows = cases.map(({id, query, accept}, row) => ({
    id, query, accept: accept.map(item => item.url),
    results: runs.map((run, i) => ({run: run.name, ...inspect(ranked[i][row], accept.map(item => item.key), top)}))
  }))
  const summary = runs.map(({name}, i) => {
    const mine = rows.map(row => row.results[i])
    const changed = found => rows.filter(({results}) => results[i].found === found && results[0].found !== found)
      .map(row => row.id)
    return {
      name,
      found: mine.filter(result => result.found).length,
      mrr: Number((mine.reduce((sum, {found, rank}) => sum + (found ? 1 / rank : 0), 0) / mine.length).toFixed(4)),
      repeats: mine.reduce((sum, result) => sum + result.repeats, 0),
      lost: changed(false),
      gained: changed(true)
    }
  })
  return {version: 1, suiteId, top, questions: cases.length, runs: summary, cases: rows}
}
