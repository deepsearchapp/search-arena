![Search Arena: two magnifying glasses facing off in a boxing ring](art/cover.jpg)

# Search Arena

An agent opens the first few links and never sees the rest. So there's one thing to know about its search: **is the right page up there?**

Search Arena gives every search the same questions, checks where the right page came back, and shows you which questions got worse. It works with any search you can start from a command, and with the web search built into your agent.

[DeepSearch](https://deepsearch.app) · MIT · Node.js 22+ · No keys or dependencies · [Agent instructions](SKILL.md)

## Try it offline

```sh
git clone --depth 1 --branch v1.1.1 https://github.com/deepsearchapp/search-arena.git
cd search-arena
node src/cli.js demo
```

To give it to your agent as a skill, run `npx skills add deepsearchapp/search-arena` in your project.

A fictional ferry port switches to a new search. The average goes up. The timetable drops to fourth place, so an agent that opens three links never reads it.

```text
Search Arena · first 3 links · 4 questions

             found   MRR@3   repeats   lost   gained
old-search   3/4     0.500   0
new-search   3/4     0.750   1         1      1

              old-search   new-search
last-ferry    #1           #4 ✗         When is the last ferry on Sunday?
bike-fare     #2           #1           What does a bike ticket cost?
closed-pier   #2           #1           Which pier is closed for repairs?
step-free     #4 ✗         #1           Which gates have step-free access?

✗ = not in the first 3 links. Lost and gained compare each run with old-search.

new-search lost last-ferry
  needed   https://port.example/timetable  (now #4)
  opened   https://port.example/guide
           https://port.example/guide#routes  (repeat)
           https://port.example/blog
```

## Ask about new pages

Old, famous pages are easy to find. `fresh` writes eight questions about recent GitHub releases, where the right page is often only days old. Two simple rankings come with it, so you can try a comparison right away.

```sh
node src/cli.js fresh > suite.json
node src/cli.js baseline suite.json recent > recent.json
node src/cli.js baseline suite.json words > words.json
node src/cli.js compare suite.json recent.json words.json --top 1
```

`recent` puts the newest release first. `words` counts the words a question and a page share, and version numbers trip it up. Split at the dots, v2.9.9 becomes "v2" and "9", and v2.9.10 has both. These two only choose from a short list of release pages, so don't expect a web search to match their score.

To ask about other projects, name them: `fresh oven-sh/bun nodejs/node`.

## Add your own search

**1. Make a sheet for each search.** It holds the questions and none of the answers.

```sh
node src/cli.js sheet suite.json --name current > current.json
node src/cli.js sheet suite.json --name new > new.json
```

**2. Fill in the sheets.** `run` starts your command once per question. The command gets the question as its last argument and prints one URL per line, best result first. It has five minutes per question, so it can wait if your search allows only a few requests a minute.

```sh
node src/cli.js run current.json -- node current-search.js
node src/cli.js run new.json -- node new-search.js
```

To test the search built into an agent, give the agent a sheet instead. It asks each question word for word and replaces `null` with the URLs it got, in order. The steps are in [SKILL.md](SKILL.md).

**3. Compare.** Put the search you use today first. You can add up to seven others. With a single sheet, you see what that search missed.

```sh
node src/cli.js compare suite.json current.json new.json
```

### A real search, no key needed

Wikipedia lets you choose how its search ranks articles. This compares the default with plain text matching. [The adapter](examples/wikipedia.js) is one short file that you can turn into your own.

```sh
node src/cli.js sheet examples/wikipedia.json --name default > default.json
node src/cli.js sheet examples/wikipedia.json --name text-only > text-only.json
node src/cli.js run default.json -- node examples/wikipedia.js engine_autoselect
node src/cli.js run text-only.json -- node examples/wikipedia.js classic_noboostlinks
node src/cli.js compare examples/wikipedia.json default.json text-only.json
```

When Wikipedia is too busy to answer, the adapter waits and tries again. If that doesn't help, the run stops and keeps what it has. Repeat the same command and it continues from there. **A failed search never counts as a miss.** Its row stays `null`, and `compare` won't score a sheet with a `null` in it.

## Write your own questions

```json
{
  "version": 1,
  "cases": [
    {
      "id": "return-window",
      "query": "How many days do I have to return an order?",
      "accept": ["https://shop.example/returns", "https://shop.example/returns.pdf"]
    }
  ]
}
```

Choose the accepted pages before you look at any results, and list every page that fully answers the question. If a search turns up a good page you missed, add it and compare again. The searches you recorded still count. Changing a question means asking it again.

Two URLs are the same page if they only differ in `http` or `https`, `www.`, a final slash, a `#section`, escaped punctuation or tracking parameters like `utm_source`. Capital letters in the path matter.

## Read the result

| | |
| --- | --- |
| **found** | Questions with an accepted page in the first `--top` links. The default is 3. Use the number your agent really opens. |
| **MRR@3** | A page in first place scores 1, second 1/2, third 1/3 and anything lower 0. This is the average. |
| **repeats** | Links to a page that was already in the list. Each one wastes a slot. |
| **lost, gained** | Questions where this run did worse or better than the first run. |

Add `--json` for every rank and every opened URL. Add `--fail-on-loss` to stop a build when a new search loses a question. Exit 0 means the comparison finished, 1 means `--fail-on-loss` found a loss, and 2 means an error.

## What it can't tell you

- **Whether another page was just as good.** It compares URLs. It doesn't open pages or judge answers. Look at what was opened before you call something a miss.
- **Which search is best.** Eight questions can show you a problem. For a decision, use plenty of questions from your own work.
- **What happens tomorrow.** Results change with time, place and account. Record the runs you compare on the same day.
- **Whether `fresh` fits your topic.** It covers version releases of public GitHub projects. GitHub allows 60 anonymous requests an hour, and `fresh` makes one per project.

Your files stay on your computer. `fresh` sends project names to GitHub and never uses your login. `run` sends each question to whatever your command contacts. Many search APIs charge per question, so check the price first.

Requests go through the proxy in `HTTPS_PROXY` if there is one. If a cloud session limits network access, allow `api.github.com` for `fresh`, and the site that your search command contacts.

## Similar names

[Arena's Search Arena](https://github.com/Arena-OSS/search-arena) has people vote on answers from AI models. [Upstash's](https://github.com/upstash/search-arena) has a language model judge search results. Neither is related to this project, which has no judge. It looks for pages you named in advance.

## Development

`npm test` runs offline. `npm run test:live` asks GitHub 4 times and Wikipedia 8 times, or a few more when Wikipedia is busy. Both pass on macOS with Node.js 22 and 24, and the offline tests also pass on Linux and Windows.

The [GitHub release](https://github.com/deepsearchapp/search-arena/releases/tag/v1.1.1) has a tarball for local installs. Run `npm install --offline --ignore-scripts ./deepsearchapp-search-arena-1.1.1.tgz` in your project, then `npx --no-install search-arena demo`. The project isn't on npm.
