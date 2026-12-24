// A search command for `search-arena run`, using Wikipedia's public search.
// To try your own search API, change the request and keep the two rules below.
//
//   node examples/wikipedia.js engine_autoselect "Which bridge collapsed in 1940?"
//
// engine_autoselect is the ranking Wikipedia picks by default.
// classic_noboostlinks compares text without counting how many pages link to an article.
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'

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
const response = await fetch(url, {
  headers: {'User-Agent': 'search-arena'}, signal: AbortSignal.timeout(15000)
}).catch(error => fail(error.cause?.code ?? error.message))

const wait = response.headers.get('retry-after')
if (!response.ok) fail('status ' + response.status + (wait ? ', wait ' + wait + ' seconds' : ''))
const {error, query} = await response.json()
if (error) fail(error.info) // Wikipedia reports a busy search with status 200

// Rule 2. Print one URL per line, best result first.
for (const {title} of query.search) {
  console.log('https://en.wikipedia.org/wiki/' + encodeURIComponent(title.replaceAll(' ', '_')).replaceAll('%2F', '/'))
}
