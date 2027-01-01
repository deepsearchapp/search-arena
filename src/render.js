import { address } from './score.js'

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)))
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column])).join('   ').trimEnd())
}

const repeated = (urls, i) => urls.slice(0, i).some(url => address(url).key === address(urls[i]).key)
const short = text => text.length > 80 ? text.slice(0, 79) + '…' : text

export function render({top, questions, runs, cases}) {
  const [first, ...others] = runs
  const alone = !others.length
  const links = top === 1 ? 'first link' : 'first ' + top + ' links'
  const rank = result => result.rank ? '#' + result.rank + (result.found ? '' : ' ✗') : '✗'
  const lines = [
    'Search Arena · ' + links + ' · ' + questions + (questions === 1 ? ' question' : ' questions'), '',
    ...table([
      ['', 'found', 'MRR@' + top, 'repeats', ...(alone ? [] : ['lost', 'gained'])],
      ...runs.map(run => [run.name, run.found + '/' + questions, run.mrr.toFixed(3), String(run.repeats),
        ...(alone ? [] : run === first ? ['', ''] : [String(run.lost.length), String(run.gained.length)])])
    ]), '',
    ...table([
      ['', ...runs.map(run => run.name), ''],
      ...cases.map(row => [row.id, ...row.results.map(rank), short(row.query)])
    ]), '',
    '✗ = not ' + (top === 1 ? 'the ' : 'in the ') + links + '.' + (alone ? '' : ' Lost and gained compare each run with ' + first.name + '.')
  ]

  const nobody = cases.filter(row => row.results.every(result => !result.found))
  const losses = alone ? nobody.map(row => ({run: first.name, row})) :
    others.flatMap(run => run.lost.map(id => ({run: run.name, row: cases.find(row => row.id === id)})))
  for (const {run, row} of losses.slice(0, 5)) {
    const {rank, opened} = row.results.find(result => result.run === run)
    lines.push('', run + (alone ? ' missed ' : ' lost ') + row.id,
      '  needed   ' + row.accept.join(' or ') + (rank ? (alone ? '  (#' : '  (now #') + rank + ')' : '  (not returned)'),
      ...opened.map((url, i) => (i ? '           ' : '  opened   ') + url + (repeated(opened, i) ? '  (repeat)' : '')))
    if (!opened.length) lines.push('  opened   nothing')
  }
  if (losses.length > 5) lines.push('', losses.length - 5 + (alone ? ' more missed.' : ' more lost.') + ' Use --json to see them all.')

  if (nobody.length) {
    lines.push('', alone ? 'Check the accepted URLs before blaming the search.' :
      'Nobody found ' + short(nobody.map(row => row.id).join(', ')) + '. Check the accepted URLs before blaming the searches.')
  }
  return lines.join('\n')
}
