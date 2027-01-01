import { check, load, sheet } from './score.js'

const defaults = ['astral-sh/uv', 'denoland/deno', 'pnpm/pnpm', 'vitejs/vite']
const repository = /^[A-Za-z0-9][\w-]*\/(?!\.{1,2}$)[\w.-]+$/
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/
const short = repo => repo.split('/')[1]

// 1.2.3, v1.2.3 and the repository's own name in front, as in bun-v1.2.3.
const versioned = (repo, tag) => typeof tag === 'string' &&
  /^v?\d+(?:\.\d+){1,3}$/.test(tag.startsWith(short(repo) + '-') ? tag.slice(short(repo).length + 1) : tag)

// Anonymous on purpose. A login could expose private repositories to a public suite.
async function listReleases(repo) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/releases?per_page=30', {
    redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: {'User-Agent': 'search-arena', Accept: 'application/vnd.github+json'}
  }).catch(error => {
    // Node.js only says "fetch failed". The reason is behind it, such as a proxy that blocks the site.
    while (error.cause) error = error.cause
    check(false, 'Could not reach GitHub for ' + repo + ': ' + (error.message || error.code))
  })
  const busy = 'It allows 60 anonymous requests an hour. Try again later'
  // A cloud session can limit GitHub to its own repositories and says so here.
  const refusal = response.status === 403 && (await response.json().catch(() => ({})))?.message
  const denied = refusal && !/rate limit/i.test(refusal) ? refusal : busy
  const hint = {301: 'Use its current name', 403: denied, 404: 'Check the name', 429: busy}[response.status]
  check(response.ok, 'GitHub answered ' + response.status + ' for ' + repo + '. ' + (hint ?? 'Try again later'))
  return response.json()
}

// Questions contain a repository name, a date and a version number. Release titles
// and notes are written by other people, so none of that text gets in.
export async function fresh(repos = defaults, list = listReleases) {
  check(repos.length > 0 && repos.length <= 10 && repos.every(repo => repository.test(repo)),
    'Name 1 to 10 public repositories as OWNER/REPO')
  check(new Set(repos.map(short)).size === repos.length, 'Choose repositories with different names')

  const cases = []
  const documents = []
  for (const repo of repos) {
    const listed = await list(repo)
    check(Array.isArray(listed), 'Expected a list of releases for ' + repo)
    const pages = listed.filter(release => release?.draft === false && timestamp.test(release.published_at))
    const versions = pages.filter(release => !release.prerelease && versioned(repo, release.tag_name))
      .map(({tag_name: tag, published_at: published, html_url: url}) => {
        check(url?.toLowerCase() === 'https://github.com/' + repo.toLowerCase() + '/releases/tag/' + tag.toLowerCase(),
          'Unexpected release address for ' + repo)
        return {repo, tag, published, url}
      })
      .sort((a, b) => b.published.localeCompare(a.published))

    // One repository can publish several packages in a day. Asking for "the release
    // from December 21" is only fair when that day has a single release page.
    const day = published => published.slice(0, 10)
    const dated = versions.find(({published}) =>
      pages.filter(release => day(release.published_at) === day(published)).length === 1)
    const tagged = versions.find(item => item !== dated)
    check(dated && tagged, repo + ' needs two recent releases tagged like v1.2.3, one of them alone on its day')
    cases.push(
      {
        id: short(repo) + '-date',
        query: 'Find the GitHub release page that ' + repo + ' published on ' + day(dated.published) + ' (UTC).',
        accept: [dated.url]
      },
      {
        id: short(repo) + '-tag',
        query: 'Find the GitHub release page for ' + repo + ' ' + tagged.tag + '.',
        accept: [tagged.url]
      }
    )
    documents.push(...versions.slice(0, Math.max(5, versions.indexOf(dated) + 1)))
  }
  const suite = {version: 1, generatedAt: new Date().toISOString(), cases, documents}
  load(suite)
  return suite
}

const words = text => new Set(text.toLowerCase().match(/[a-z0-9]+/g))

// Two simple rankings to try the comparison without a search account. They read
// the questions and the list of release pages, never the accepted URLs.
const rankings = {
  recent: () => 0,
  words: (question, page) => {
    const asked = words(question)
    return [...words(page.tag + ' ' + page.published.replace('T', ' '))].filter(word => asked.has(word)).length
  }
}

export function baseline(suite, name) {
  check(Object.hasOwn(rankings, name), 'Choose recent or words')
  const run = sheet(suite, name)
  const pages = suite.documents
  check(Array.isArray(pages) && pages.length > 0 && pages.length <= 300 && pages.every(page =>
    repository.test(page?.repo) && versioned(page.repo, page.tag) && timestamp.test(page.published)),
  'Baselines need a suite made by fresh')
  for (const row of run.results) {
    row.urls = pages.filter(page => row.query.includes(' ' + page.repo + ' '))
      .map(page => ({...page, score: rankings[name](row.query, page)}))
      .sort((a, b) => b.score - a.score || b.published.localeCompare(a.published))
      .map(page => page.url)
  }
  return run
}
