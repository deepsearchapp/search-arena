import test from 'node:test'
import assert from 'node:assert/strict'
import { address, compare, load, sheet } from '../src/score.js'
import { render } from '../src/render.js'

const site = 'https://port.example/'
const suite = {version: 1, cases: [
  {id: 'ferry', query: 'When is the last ferry?', accept: [site + 'timetable']},
  {id: 'fare', query: 'What does a bike cost?', accept: [site + 'fares', site + 'prices']}
]}
function run(name, ferry, fare, from = suite) {
  const made = sheet(from, name)
  made.results[0].urls = ferry
  made.results[1].urls = fare
  return made
}
const pages = (...paths) => paths.map(path => site + path)

test('one page written in different ways gets one key', () => {
  const key = address('https://port.example/a(b)?id=2').key
  for (const same of ['http://port.example/a(b)?id=2', 'https://www.port.example/a(b)/?id=2', 'HTTPS://PORT.example:443/a%28b%29?id=2#map',
    'https://port.example/a(b)?utm_source=x&id=2&gclid=1', ' https://port.example/a(b)?id=2\n']) {
    assert.equal(address(same).key, key, same)
  }
})

test('escaped punctuation makes no difference, unless it would separate query values', () => {
  for (const [one, other] of [
    ['https://en.wikipedia.org/wiki/C++', 'https://en.wikipedia.org/wiki/C%2B%2B'],
    ['https://en.wikipedia.org/wiki/AT&T', 'https://en.wikipedia.org/wiki/AT%26T'],
    ['https://port.example/a=b;c', 'https://port.example/a%3Db%3bc'],
    ['https://port.example/app/[slug]/a|b', 'https://port.example/app/%5Bslug%5D/a%7Cb'],
    ['https://port.example/s?pier[]=3&q=a|b', 'https://port.example/s?pier%5B%5D=3&q=a%7cb'],
    ['https://port.example/s?q=pier:3,(west)&at=é', 'https://port.example/s?q=pier%3A3%2C%28west%29&at=%c3%a9']
  ]) assert.equal(address(one).key, address(other).key, other)
  for (const [one, other] of [
    ['https://port.example/s?q=a&b=c', 'https://port.example/s?q=a%26b=c'],
    ['https://port.example/s?q=a+b', 'https://port.example/s?q=a%2Bb'],
    ['https://port.example/100%25', 'https://port.example/100%2525'],
    ['https://port.example/a/b', 'https://port.example/a%2Fb'],
    ['https://port.example/s?q=a;b', 'https://port.example/s?q=a%3Bb'],
    ['https://port.example/a?b', 'https://port.example/a%3Fb'],
    ['https://port.example/a\\b', 'https://port.example/a%5Cb']
  ]) assert.notEqual(address(one).key, address(other).key, other)
})

test('different pages keep different keys', () => {
  const key = address('https://port.example/a?id=2').key
  for (const other of ['https://port.example/a', 'https://port.example/A?id=2', 'https://port.example/a?id=3', 'https://port.example/a%2F?id=2',
    'https://m.port.example/a?id=2', 'https://port.example:8080/a?id=2', 'https://port.example/a?id=2&page=2']) {
    assert.notEqual(address(other).key, key, other)
  }
})

test('a malformed URL from a real search result is kept and escaped', () => {
  assert.equal(address('https://port.example/pull/30/{{ link }}').url, 'https://port.example/pull/30/%7B%7B%20link%20%7D%7D')
  assert.equal(address('https://port.example/\u202egnp.exe').url, 'https://port.example/%E2%80%AEgnp.exe')
})

test('anything that is not a plain web address is refused', () => {
  for (const bad of ['3 results', 'port.example/a', '//port.example', 'localhost:3000', 'file:///etc/hosts', 'javascript:alert(1)',
    'https://me:secret@port.example/', 'https://', '', null, 7, {}, 'https://port.example/' + 'a'.repeat(4096)]) {
    assert.throws(() => address(bad), /http or https/)
  }
})

test('a better average can hide a lost page', () => {
  const {runs, cases} = compare(suite, [
    run('old', pages('timetable'), pages('x', 'y', 'z', 'fares')),
    run('new', pages('guide', 'guide#map', 'blog', 'timetable'), pages('prices'))
  ])
  assert.deepEqual(runs.map(({found, mrr}) => [found, mrr]), [[1, 0.5], [1, 0.5]])
  assert.deepEqual([runs[1].lost, runs[1].gained, runs[1].repeats], [['ferry'], ['fare'], 1])
  assert.deepEqual(cases[0].results[1], {run: 'new', rank: 4, found: false, repeats: 1, opened: pages('guide', 'guide#map', 'blog')})
})

test('the number of links decides what counts as found', () => {
  const runs = [run('a', pages('x', 'timetable'), []), run('b', pages('timetable'), pages('x', 'y', 'fares'))]
  assert.deepEqual([1, 2, 3].map(top => compare(suite, runs, top).runs.map(r => r.found)), [[0, 1], [1, 1], [1, 2]])
  assert.deepEqual([1, 2, 3].map(top => compare(suite, runs, top).runs[1].mrr), [0.5, 0.5, 0.6667])
  for (const top of [0, 101, 1.5, NaN, '3']) assert.throws(() => compare(suite, runs, top), /--top/)
})

test('every run is compared with the first one', () => {
  const {runs} = compare(suite, [run('a', pages('timetable'), []), run('b', [], pages('fares')), run('c', pages('timetable'), pages('fares'))])
  assert.deepEqual(runs.map(r => [r.lost, r.gained]), [[[], []], [['ferry'], ['fare']], [[], ['fare']]])
  assert.throws(() => compare(suite, []), /1 to 8/)
  assert.throws(() => compare(suite, Array.from('abcdefghi', name => run(name, [], []))), /1 to 8/)
  assert.throws(() => compare(suite, [run('a', [], []), run('a', [], [])]), /own name/)
})

test('a sheet carries the questions and none of the answers', () => {
  const made = sheet(suite, 'mine')
  assert.deepEqual(made.results[0], {id: 'ferry', query: 'When is the last ferry?', urls: null})
  assert.doesNotMatch(JSON.stringify(made), /accept|port\.example/)
  for (const name of ['', undefined, 'two words', '../up']) assert.throws(() => sheet(suite, name), /Name the run/)
})

test('a question nobody searched is not a miss', () => {
  assert.throws(() => compare(suite, [run('a', null, []), run('b', [], [])]), /a has no result for ferry.*use \[\]/)
  assert.throws(() => compare(suite, [run('a', null, [])]), /If the search failed, repeat it/)
  for (const urls of ['https://port.example/', Array(101).fill('https://port.example/')]) {
    assert.throws(() => compare(suite, [run('a', urls, [])]), /a needs a list of up to 100 URLs for ferry/)
  }
  assert.equal(compare(suite, [run('a', [], []), run('b', [], [])]).runs[0].found, 0)
})

test('runs have to answer the same questions', () => {
  const good = run('good', [], [])
  const changed = edit => {
    const bad = structuredClone({...good, name: 'bad'})
    edit(bad)
    return () => compare(suite, [good, bad])
  }
  assert.throws(changed(bad => { bad.results[0].query = 'ferry timetable port' }), /changed the question/)
  assert.throws(changed(bad => { bad.suiteId = '0' }), /different set of questions/)
  assert.throws(changed(bad => { bad.results.pop() }), /exactly one result/)
  assert.throws(changed(bad => { bad.results[1] = bad.results[0] }), /exactly one result/)
  assert.throws(changed(bad => { bad.results.push({id: 'extra', urls: []}) }), /exactly one result/)
  assert.throws(changed(bad => { bad.results[0].urls = ['nowhere'] }), /http or https/)
  assert.doesNotThrow(changed(bad => { delete bad.results[0].query }))
})

test('correcting an accepted URL keeps recorded runs, editing a question does not', () => {
  const edited = structuredClone(suite)
  edited.cases[0].accept.push(site + 'guide')
  const runs = [run('a', pages('guide'), []), run('b', [], [])]
  assert.equal(compare(suite, runs).runs[0].found, 0)
  assert.equal(compare(edited, runs).runs[0].found, 1)
  edited.cases[0].query += ' Today'
  assert.throws(() => compare(edited, runs), /different set of questions/)
})

test('broken suites are refused', () => {
  const one = {id: 'a', query: 'Where?', accept: [site]}
  for (const cases of [[], undefined, [null], [one, one], [{...one, id: 'two words'}], [{...one, query: ' '}], [{...one, query: 'a\nb'}],
    [{...one, query: 'a\u202eb'}], [{...one, accept: []}], [{...one, accept: ['x']}], [{...one, accept: undefined}]]) {
    assert.throws(() => load({version: 1, cases}))
  }
  assert.throws(() => load({version: 2, cases: [one]}))
  assert.throws(() => load(null))
})

test('the text report shows what the agent opened instead', () => {
  const text = render(compare(suite, [run('old', pages('timetable'), []), run('new', pages('guide', 'guide/', 'blog'), [])]))
  assert.match(text, /new lost ferry\n {2}needed {3}https:\/\/port\.example\/timetable {2}\(not returned\)/)
  assert.match(text, /guide\/ {2}\(repeat\)\n/)
  assert.match(text, /Nobody found fare\./)
})
