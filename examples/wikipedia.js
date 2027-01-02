// A search command for `search-arena run`, using Wikipedia's public search.
// To try your own search API, change the request and keep the three rules below.
//
//   node examples/wikipedia.js engine_autoselect "Which bridge collapsed in 1940?"
//
// engine_autoselect is the ranking Wikipedia picks by default.
// classic_noboostlinks compares text without counting how many pages link to an article.
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const [ranking, question] = process.argv.slice(2)

// Rule 1. When a search fails, say why and exit with an error. If you print nothing
// and exit normally, it counts as a search that found nothing.
function fail(reason) {
  console.error('Wikipedia: ' + reason)
  process.exit(1)
}

const url = new URL('https://en.wikipedia.org/w/api.php')
url.search = new URLSearchParams({
  action: 'query', list: 'search', srsearch: question, srqiprofile: ranking, srlimit: 10,
  format: 'json', formatversion: 2
})
setDefaultAutoSelectFamilyAttemptTimeout(5000) // Node's 250 ms is too short on slow networks

// Rule 2. A busy search hasn't failed yet. Wait as long as it asks, then try again.
async function search(pause = 5) {
  const response = await fetch(url, {
    // Wikipedia answers 200 requests a minute from a program that names its website or an
    // email address like this, and 10 from one that doesn't.
    headers: {'User-Agent': 'search-arena (https://github.com/deepsearchapp/search-arena)'},
    signal: AbortSignal.timeout(15000)
  }).catch(error => fail(error.cause?.code ?? error.message))
  // Wikipedia reports a busy search with status 200.
  const {error, query} = response.ok ? await response.json() : {error: {info: 'status ' + response.status + '.'}}
  if (!error) return query.search
  const isBusy = [429, 503].includes(response.status) || error.code?.includes('busy')
  const wait = Number(response.headers.get('retry-after')) || pause
  if (!isBusy || wait > 60 || pause > 20) fail(error.info + (isBusy ? ' Wait ' + wait + ' seconds' : ''))
  console.error('Wikipedia is busy. Trying again in ' + wait + ' seconds')
  await sleep(wait * 1000)
  return search(pause * 2)
}

// Rule 3. Print one URL per line, best result first.
for (const {title} of await search()) {
  console.log('https://en.wikipedia.org/wiki/' + encodeURIComponent(title.replaceAll(' ', '_')).replaceAll('%2F', '/'))
}
