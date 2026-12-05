# AI-native engineering in open source

> Sierra's AI-native interview focuses on judgment, pivoting, and 1-to-N debugging in messy codebases. Here is the workflow behind 223 merged open-source pull requests, from finding a broken invariant to proving the fix.

By Andy Wang · 5 Dec 2026 · https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source

Written with AI from my merged open-source pull requests and Sierra's interview post, checked against GitHub. See "How this post was made" at the end.

This is the Markdown copy of the post, for AI tools and agents. The web page has the diagrams and charts; here each one is described in words.

---

On 22 April 2026, Sierra published [The AI-native interview](https://sierra.ai/blog/the-ai-native-interview), explaining why they dropped bare coding and algorithm rounds. Typing syntax into an editor no longer reflects daily engineering work. Instead, they redesigned hiring around initiative, ownership, judgment, system understanding, and a piloted debugging interview: give an engineer an existing medium-sized codebase and a draft pull request, and watch how they inspect, iterate with coding agents, and get it ready for production.

That piloted debugging round looks a lot like my daily open-source routine. Between 16 September and 4 December 2026 (80 days), upstream maintainers merged 223 of my pull requests across 12 public Ruby and AI repositories, bringing my [public record](https://www.wangyaodi.com/oss) to 241 merged pull requests across 20 projects. Almost all of them are 1-to-N reliability fixes inside codebases I did not write: concurrency races, savepoint rollbacks, stale background jobs, and stream shutdown ordering.

**In short:** Sierra's AI-native interview shifts hiring from syntax recall to judgment, pivoting, system understanding, and 1-to-N debugging with coding agents. Using five merged pull requests across Rails, ActiveAgent, RubyLLM, Lewsnetter, and MCP Ruby SDK (out of 223 merged in late 2026), this post lays out the daily workflow I use to find broken invariants, pivot when constraints push back, review AI suggestions critically, and prove a fix with deterministic tests.

- 223 merged PRs across 12 repos, 16 Sep to 4 Dec 2026
- 5 upstream repositories examined in detail below
- 103 changed lines of production code across those 5 PRs
- 466 changed lines of tests and changelog across those 5 PRs

This post walks through the four stages of that workflow in order: finding a real defect in an unfamiliar repository, pivoting when a first strategy breaks under runtime constraints, using AI tools without outsourcing root-cause judgment, and turning verification into the main deliverable. If you only have a minute, this image summarizes the post:

![Summary of the post. AI-native engineering in open source: four stages from five merged pull requests across Rails, ActiveAgent, RubyLLM, Lewsnetter, and MCP Ruby SDK. Stage 1, Find an invariant break (Rails #59442, Lewsnetter #80): trace promised behavior across boundaries such as proxy transactions or queued jobs, and split unrelated bugs into their own PR. Stage 2, Pivot under real constraints (ActiveAgent #664, MCP Ruby SDK #709): when Rails 7.2 SQLite deferred transactions turned with_lock into BusyException, switch to a single conditional UPDATE and document ordering trade-offs openly. Stage 3, Keep root-cause judgment with AI (RubyLLM #1676): CodeRabbit caught a hidden-folder race and suggested Find.prune inside rescue; moving the hidden-name check before File.lstat solved the race and skipped temp files altogether. Stage 4, Ship verification as the deliverable: deterministic barriers instead of sleeps, mutation checks on every guard, and honest local test limits. Totals across the five PRs: 103 lines of production code against 466 lines of tests and changelog, drawn from 223 merged PRs across 12 repos between 16 September and 4 December 2026.](https://www.wangyaodi.com/assets/blog/ai-native-engineering-in-open-source/summary.jpg)

*The post in one image. [Open it full size](https://www.wangyaodi.com/assets/blog/ai-native-engineering-in-open-source/summary.jpg) to save or share it.*

## What an AI-native interview actually tests

**In short:** Sierra splits 0-to-1 prototyping from 1-to-N production engineering. Coding agents make the first draft fast, so engineering value concentrates in scoping, system understanding, pivoting when stuck, and proving behavior.

Sierra's post makes a sharp distinction between building from zero and maintaining software in production. They note that vibe-coding an app is easy; getting it into production in a scalable way is the harder problem. That is why they replaced their bare coding phone screen with system design, turned the onsite into a Plan, Build, and Review loop with AI tools open, and began piloting a 1-to-N debugging round on an existing codebase.

Look past the interview format and you see four concrete engineering habits that matter every day when coding agents are in the editor:

- **Problem framing and system understanding:** locating where a contract breaks across layers rather than patching a symptom at the surface.
- **Agency and pivoting:** dropping a first approach as soon as a database, protocol, or CI matrix pushes back.
- **Critical use of AI tools:** using agents to map code, draft scaffolding, and challenge commits without accepting shallow patches.
- **Ownership through verification:** backing a small code change with deterministic reproductions, mutation checks, and plain statements of what was not tested.

Working across 12 unfamiliar open-source repositories in 80 days forced me to make those four habits repeatable. Every merged pull request goes through the same loop, with a clear boundary between what I ask an AI tool to do and what I verify myself.

> **Figure 1. The four-stage loop behind my 1-to-N pull requests. AI speeds up mapping, scaffolding, and adversarial critique; human judgment owns scoping, pivoting, and verification.**
>
> Four-stage 1-to-N open-source workflow separating human judgment from AI assistance.
>
> Four sequential steps from left to right. Step 1, Find an invariant: pick one contract crossing a boundary; AI maps callers and siblings, human picks the real defect and splits scope. Step 2, Scope and design: choose the layer that owns the rule; AI drafts options, human compares constraints and trade-offs. Step 3, Pivot under reality: test against CI, old versions, and reviewers; AI flags edge cases, human switches mechanism instead of stacking workarounds. Step 4, Prove and ship: deterministic reproduction and mutation checks; AI drafts harness and checks diffs, human verifies every line and states limits.

## Finding real problems in an unfamiliar codebase (Rails #59442 · Lewsnetter #80)

**In short:** I enter a new repository by testing one promised invariant across a state boundary: proxy to main connection, or job enqueue to job execution. Two fixes in Rails and Lewsnetter show how scoping one defect cleanly gets merged fast.

People often ask how you find meaningful bugs in a repository you cloned ten minutes ago. I do not hunt for style cleanups or speculative refactors. I pick one contract the project already promises and follow state across a boundary where time, concurrency, or another process can change it.

In Active Record, one such boundary is the Ractor connection proxy. While working on a separate Rails pull request (`#59440`), I noticed that when a `before_commit` callback raised while a savepoint committed, the proxy left that savepoint open on the main side. `TransactionManager#commit_transaction` had already popped the savepoint before `within_new_transaction` rolled it back, so `rollback_savepoint_transaction` saw it was no longer `current_transaction` and skipped the main-side rollback. The savepoint's writes stayed visible, and the main side ended up one transaction deeper than the proxy.

Instead of sneaking that fix into `#59440`, I opened its own issue (`#59441`) and a focused pull request, [rails/rails#59442](https://github.com/rails/rails/pull/59442). That scope split mattered. The fix itself took 6 added lines and 5 deleted lines in `abstract_proxy_adapter.rb`. I chose to compare transaction depths rather than savepoint names because the main side can represent a savepoint with a `RestartParentTransaction`, which has no savepoint name. Rails core maintainer Ryuta Kamizono merged it two days later with no back-and-forth.

The same habit works in application code. In [bborn/lewsnetter#80](https://github.com/bborn/lewsnetter/pull/80), the boundary was the gap between enqueueing a scheduled newsletter and running it. `ScheduledCampaignDispatchJob` checked that a campaign was due and had an audience, then enqueued `SendCampaignJob`. By the time a worker picked up that job, a user could have pulled the campaign back to draft, postponed `scheduled_for`, or removed its segment. Because `SendCampaignJob` only checked `sendable?`, it sent anyway.

The fix carried intent across the queue boundary by passing `from_scheduler: true` and rechecking all three scheduling rules under the claim lock. Manual sends and jobs already sitting in the queue before the deploy did not pass the flag, so rolling upgrades stayed safe. Maintainer Bruno Bornsztein merged it the same day and left a comment showing what good scoping buys:

> Reproduced #79 on master: a queued send still went out after cancel or postpone, and mailed the whole list once the segment was removed. All three skip with this. I added a test for the next-tick unschedule and folded the duplicated claim branch. Manual sends had the same stale-queue gap, so master now re-checks the audience on every claim (d3ab5be). Merged, thanks.

> **What it taught me:** You do not need months of repo history to find bugs that matter. Trace one promised invariant across a boundary (proxy to main connection, enqueue to worker, file write to directory scan), choose the right identifier for that layer, and split every unrelated defect you uncover into its own pull request.

## Pivoting when your first strategy breaks (ActiveAgent #664 · MCP Ruby SDK #709)

**In short:** Copying a pattern from an adjacent file is only a starting hypothesis. When Rails 7.2 CI broke a row-lock claim in ActiveAgent #664, I switched to a single conditional UPDATE; in MCP Ruby SDK #709, I reordered teardown and stated the new trade-off explicitly.

Sierra's post calls out agency in one sharp question: "do they pivot when they get stuck?" In real 1-to-N codebases, getting stuck rarely means you cannot write Ruby. It means your first plausible fix collides with a database engine, an older framework version, or an ordering constraint you did not see on the first pass.

### When copying the local pattern broke on Rails 7.2

In [activeagents/activeagent#664](https://github.com/activeagents/activeagent/pull/664), `AgentExecutionJob` loaded an `AgentRun`, checked `return if run.finished? || run.awaiting_input?` in Ruby, and then called `run.update!(status: :running)`. Two workers that loaded the same pending run both started a generation, paying for a duplicate provider call and repeating tool side effects.

My first commit on the branch (`56b3fb56`) used `run.with_lock`, copying how `AgentResumeJob#claim_pause` already claimed paused runs in the same codebase. Local tests on Rails 8 passed. Then CI ran the `rails7.gemfile` job and exposed why that strategy was wrong: SQLite under Rails 7.2 opens deferred transactions, so when two workers overlap inside `with_lock`, the loser's write after its locked read is refused once the winner commits. Instead of declining quietly, the duplicate job raised `SQLite3::BusyException` ("database is locked").

> **Figure 2. The strategy pivot in ActiveAgent #664. CI caught a Rails 7.2 SQLite deferred-transaction conflict that local Rails 8 runs hid, leading to commit b3e7406a.**
>
> Strategy pivot in ActiveAgent pull request 664 from row lock to conditional update.
>
> Two rows comparing Commit 1 and Commit 2 in ActiveAgent pull request 664 under SQLite on Rails 7.2. Top row, Strategy 1 (commit 56b3fb56): two workers enter run.with_lock, SQLite opens a deferred transaction on Rails 7.2, Worker A commits status running, and Worker B's write fails with SQLite3::BusyException instead of declining. Bottom row, Strategy 2 (commit b3e7406a): both workers execute one conditional UPDATE where id matches and status is pending; Worker A updates 1 row, reloads, broadcasts, and runs once; Worker B updates 0 rows and returns cleanly before calling any provider.

Thirty minutes later, commit `b3e7406a` replaced `with_lock` with one conditional `update_all`, matching `CodeSessionJob#start` elsewhere in the repo. Because `update_all` skips Active Record callbacks, the helper explicitly reloads the record and broadcasts the status change:

```ruby
# actionagent/app/jobs/action_agent/agent_execution_job.rb (#664)
def claim_pending(run)
  now = Time.current
  claimed = AgentRun.where(id: run.id, status: AgentRun.statuses[:pending])
    .update_all(status: AgentRun.statuses[:running], started_at: now, updated_at: now)
  return false if claimed.zero?

  run.reload
  run.broadcast_update
  true
end
```

I also wrote a forked-process test using an `IO.pipe` that held another worker's claim uncommitted while the job tried to claim. That test reproduced the exact Rails 7.2 `database is locked` failure on the old commit and passed on both Rails 7.2 and Rails 8 with the conditional update, alongside a standalone probe of 50 forced races on PostgreSQL 17. Because I did not try to bury a worker-crash lease inside the same PR, I stated that limit plainly in the description as a separate decision.

### Naming the trade-off when reordering teardown

Sometimes the pivot is about sequence rather than data access. In [modelcontextprotocol/ruby-sdk#709](https://github.com/modelcontextprotocol/ruby-sdk/pull/709) (a follow-up to `#692` and `#698`), terminating a stateful HTTP session ran teardown in the wrong order. `cleanup_session_unsafe` woke threads waiting on nested server-to-client requests with `:session_closed` before canceling their tokens, and `release_session` closed GET and POST streams before calling `cancel_all_incoming`. Closing a stream on a stalled peer can block for up to `stream_write_timeout:` (10 seconds by default), leaving in-flight requests running behind it.

Reordering teardown to cancel requests first, wake remaining waits second, and close streams last (still outside `@mutex`) fixed both bugs. Measured on `main` (`00868f7`) against the branch with a GET stream whose `close` blocked until released:

| Scenario during session DELETE | Before (#709) | After (#709) |
|---|---|---|
| Incoming SSE request while stream close blocks | `tool_calls(cancelled?)=[false]`; wrote result to POST stream | `tool_calls(cancelled?)=[]`; wrote `""` |
| Request waiting on nested elicitation | `RuntimeError` (`cancelled?` false); recorded `error: :internal_error` | `MCP::CancelledError` (`cancelled?` true); recorded `cancelled: true` |

Every ordering change creates a mirror trade-off. Here, moving cancellation ahead of stream closes meant a blocking `on_cancel` hook can now delay closing the streams instead of a stalled close leaving requests running. I wrote that trade-off directly into the PR's Breaking Changes section and noted exactly where the PR could be split into two if maintainer Koichi ITO preferred. He merged it the next day.

> **What it taught me:** When a constraint breaks your first approach, do not patch around it with retries or sleeps. Capture the failure in a test, switch to a mechanism that satisfies the constraint cleanly, and tell the reviewer the exact trade-off the new design introduces.

## Using AI tools without outsourcing judgment (RubyLLM #1676)

**In short:** AI coding agents and reviewers are strong at mapping call sites, drafting harnesses, and spotting edge cases, but they often patch one layer too late. In RubyLLM #1676, accepting an AI review's bug report while rejecting its suggested patch produced a cleaner 4-line fix.

In my daily workflow, coding agents such as Claude Code, Codex, and Antigravity do real work on every repository. They are strongest in three places:

- **Cold-start mapping:** tracing call paths across an unfamiliar repo and finding sibling sites once one bug pattern shows up (for example, once check-then-act appeared in `AgentExecutionJob` `#664`, checking `AgentRun#cancel!` in `#672` and `ScenarioEvaluationRunner#call` in `#713`).
- **Mechanical scaffolding:** drafting deterministic test wrappers, local reproduction scripts, and checking PR descriptions against actual diffs.
- **Adversarial critique:** running a second agent or an automated reviewer such as CodeRabbit to attack my first commit and hunt for races I missed.

Where AI usage goes wrong is treating a review suggestion or a passing patch as the end of thinking. [crmne/ruby_llm#1676](https://github.com/crmne/ruby_llm/pull/1676) is a clean example of separating an AI reviewer's valid finding from its proposed implementation.

In RubyLLM, `FileStore::Directory#list` walked a chat folder using Ruby's `Find` and called `File.lstat` on each path. The store's own `#write` method writes a hidden temporary file and renames it into place, and `#list` does not take the store lock. In a tight loop of writes on one thread and listings on another, about 4% of listings hit `Errno::ENOENT` between `Find` reading the directory and `#walk` calling `File.lstat`. The outer rescue turned the entire listing into `[]`, telling the language model the chat had no files.

My first commit (`ed046017`) rescued `Errno::ENOENT` and `Errno::ENOTDIR` inside the loop with `next`. CodeRabbit reviewed the PR, requested changes, and caught a real edge case: if a hidden directory vanished during `File.lstat` and was recreated before `Find` moved on, rescuing with `next` skipped `Find.prune`, so `Find` descended into the recreated hidden directory and listed its non-hidden children. CodeRabbit suggested replacing `next` with `Find.prune` inside the rescue block.

> **Figure 3. RubyLLM #1676. CodeRabbit found a real hidden-folder race; moving the hidden-name check above File.lstat fixed the root cause instead of patching only the rescue branch.**
>
> Comparing the bug, the AI reviewer suggestion, and the root-cause fix in RubyLLM pull request 1676.
>
> Three horizontal paths in FileStore::Directory#walk. Row 1, Original main: File.lstat runs before checking hidden names; a concurrent write removes a hidden temp file, raising ENOENT, and list returns empty array. Row 2, AI review suggestion on commit ed046017: rescue ENOENT and ENOTDIR with Find.prune; this fixes the recreated hidden folder edge case, but still calls File.lstat on every hidden temp file created by write. Row 3, Final commit 2b74112f: run Find.prune for hidden names before File.lstat, then rescue ENOENT and ENOTDIR for visible paths; hidden folders and write temp files are pruned without ever calling lstat.

The finding was right, and the proposed fix was one step too late. A hidden name needs no `File.lstat` call to know it should be pruned. Moving `Find.prune if File.basename(path).start_with?('.')` above `File.lstat(path)` in commit `2b74112f` fixed the recreated-hidden-folder bug and stopped `#write`'s hidden temporary files from ever being statted in the first place:

```ruby
# lib/ruby_llm/file_store/directory.rb (#1676)
Find.find(start) do |path|
  next if path == root

  Find.prune if File.basename(path).start_with?('.')
  stat = File.lstat(path)
  files << stored_file(path, stat) if stat.file?
rescue Errno::ENOENT, Errno::ENOTDIR
  next
end
```

That 4-line production change (+3 additions, -1 deletion) shipped with 49 lines of deterministic specs that inject deletions, renames, folder-to-file swaps, and hidden-folder disappearance right inside a `File.lstat` wrapper, with zero sleeps.

> **What it taught me:** Treat AI tools as fast mappers and sharp critics, never as the final judge of architecture. When an AI reviewer flags a real failure mode, ask whether moving an invariant one line earlier removes the whole class of race instead of patching the rescue path.

## Verification is the deliverable, not the patch

**In short:** Across these five PRs in five repositories, 103 lines were production code and 466 lines were tests and changelog. Deterministic reproductions, mutation checks, and honest test limits are what earn a maintainer's trust.

When coding agents can draft a 15-line patch in ten seconds, the patch alone proves very little. What convinces an upstream maintainer who does not know you is the verification around it.

Across the five pull requests in this post, counting additions plus deletions from GitHub, 103 changed lines were production code and 466 changed lines were tests and changelog (453 lines of tests and 13 lines of changelog). That ratio matches my earlier series on this site: 130 library lines against 534 of tests and docs in [RubyLLM's MCP client](https://www.wangyaodi.com/blog/learning-mcp-by-fixing-rubyllm), and 854 code lines against 2,170 of tests and docs in [ActiveAgent and Lewsnetter](https://www.wangyaodi.com/blog/production-ai-in-rails-is-background-job-engineering).

> **Figure 4. Changed lines (additions plus deletions) from GitHub across the five pull requests. Tests and changelog account for 466 of 569 changed lines.**
>
> Lines added plus removed across five merged pull requests, production code against tests and changelog.
>
> Horizontal stacked bar chart of changed lines (additions plus deletions) for five pull requests across five repositories. Rails #59442: 11 production code, 31 tests (42 total). ActiveAgent #664: 32 production code, 180 tests and changelog (212 total). RubyLLM #1676: 4 production code, 49 tests (53 total). Lewsnetter #80: 21 production code, 118 tests (139 total). MCP Ruby SDK #709: 35 production code, 88 tests (123 total). Combined total: 103 lines of production code and 466 lines of tests and changelog (569 total).

| Pull request | Repository | Production code | Tests & changelog | Merged |
|---|---|---|---|---|
| [#59442](https://github.com/rails/rails/pull/59442) | rails/rails | 11 (+6/-5) | 31 tests | 1 Nov 2026 |
| [#664](https://github.com/activeagents/activeagent/pull/664) | activeagents/activeagent | 32 (+26/-6) | 167 tests + 13 changelog | 31 Oct 2026 |
| [#1676](https://github.com/crmne/ruby_llm/pull/1676) | crmne/ruby_llm | 4 (+3/-1) | 49 tests | 16 Nov 2026 |
| [#80](https://github.com/bborn/lewsnetter/pull/80) | bborn/lewsnetter | 21 (+16/-5) | 118 tests | 22 Nov 2026 |
| [#709](https://github.com/modelcontextprotocol/ruby-sdk/pull/709) | modelcontextprotocol/ruby-sdk | 35 (+21/-14) | 88 tests | 23 Nov 2026 |

The ratio is a side effect of five habits I run before opening a pull request:

1. **Make the bug deterministic without sleeps.** Use a synchronization primitive or stub that forces the bad interleaving every single run: `Concurrent::CyclicBarrier.new(2)` at `AgentRun.find` and an `IO.pipe` across a forked worker in ActiveAgent `#664`, a `File.lstat` wrapper in RubyLLM `#1676`, or a blocking stream `close` in MCP Ruby SDK `#709`.
2. **Mutation-check every piece of the fix.** Before calling a PR done, I revert each condition, guard, reload, or ordering change one at a time and confirm a test turns red. In ActiveAgent `#664`, reverting the status condition failed 7 tests, reload failed 1, broadcast failed 1, and `started_at` failed 2. In Rails `#59442`, forcing the depth to either value, ignoring it, or dropping the nil default each failed a test. In Lewsnetter `#80`, disabling any of the three scheduling checks failed a test.
3. **Guard what must stay unchanged.** Every fix names its non-goals and tests them: permission errors still abort listings in RubyLLM `#1676`; manual sends and pre-deploy queued jobs keep working in Lewsnetter `#80`; unrelated wake-ups still unblock in MCP Ruby SDK `#709`.
4. **Report exact test runs and honest gaps.** In Rails `#59442`, I listed 10,195 runs on `sqlite3` and 9,460 on `sqlite3_ractor`, named the one local error that needed the `pg` gem, and wrote plainly that PostgreSQL and MySQL were not run locally. In ActiveAgent `#664`, I noted that the dummy app schema did not load on PostgreSQL and ran a standalone 50-race probe on PostgreSQL 17 instead.
5. **Write for a reviewer who has five minutes.** Lead with the broken invariant, show measured before-and-after output, state any ordering or scope trade-off up front, and keep one pull request to one change.

> **What it taught me:** A mutation check is the fastest cure for AI-generated test theater. If you can delete a line of your fix and the suite still passes, either the line is unnecessary or the test never proved it.

## Six habits to steal for your own codebase

**In short:** Whether you are maintaining a company Rails app, reviewing a colleague's draft PR, or sitting in an AI-native debugging round, the same six habits apply.

You do not need to contribute to open source to practice this. Every one of these habits transfers straight to reviewing a teammate's pull request or hardening an existing production service:

1. **Start from one invariant, not a symptom.** Ask what promise breaks across a queue, lock, transaction, or process boundary. (Rails #59442, Lewsnetter #80)
2. **Reproduce deterministically before editing production code.** Replace sleeps with barriers, pipes, or targeted stubs so the test fails on `main` every run. (ActiveAgent #664, RubyLLM #1676)
3. **Pivot fast when real constraints push back.** When CI, another database engine, or an older Rails version cracks your first design, keep the failing test and swap mechanisms. (ActiveAgent #664)
4. **Use AI as mapper and critic, keep root-cause ownership.** Let agents find sibling call sites and attack your diff, then check whether the real fix belongs one step earlier. (RubyLLM #1676)
5. **Mutation-test every guard you add.** Revert each condition and side effect one by one; if nothing fails, strengthen the test or delete the code. (All five PRs)
6. **State trade-offs and untested gaps in the PR description.** Honest limits speed up review more than claiming total coverage ever will. (Rails #59442, MCP Ruby SDK #709)

Sierra's interview redesign reflects a broader shift in what teams actually need from senior engineers: someone who can drop into an existing system, use modern AI tools with discipline, pivot when reality disagrees with the first plan, and leave behind changes that are smaller, clearer, and better tested than what was there before. You can inspect all 241 of my merged pull requests on my [open-source page](https://www.wangyaodi.com/oss), or see how I work with product teams on [my hire-me page](https://www.wangyaodi.com/hire-me).

## Limits worth knowing

**In short:** Five selected pull requests illustrate a repeatable 1-to-N workflow, not a controlled benchmark, and they do not cover 0-to-1 product discovery or every production database matrix.

- **Selected examples, not a statistical study:** The five pull requests above were chosen from 223 merged pull requests in late 2026 because each shows a distinct part of the workflow (discovery, strategy pivot, AI review judgment, ordering trade-offs, and maintainer handoff). They do not measure merge rates across open source or imply every bug needs a 4.5-to-1 test ratio.
- **1-to-N debugging is only half of Sierra's loop:** Open-source bug fixes exercise system understanding, debugging, scoping, and verification well. They do not replace 0-to-1 product framing, customer interviews, or owning a company's business roadmap over years.
- **Local environments still have blind spots:** As recorded in Rails `#59442` (PostgreSQL and MySQL not run locally) and ActiveAgent `#664` (dummy app schema unable to load on PostgreSQL), local runs rarely match every production target; CI matrices and targeted standalone probes fill part of that gap, not all of it.
- **AI capabilities keep moving:** Sierra explicitly notes that the amount of AI allowed in their piloted debugging interview is still TBD as models zero-shot more fixes. The durable skill is not a particular prompt or tool; it is framing the invariant, checking constraints, and proving the fix.

## Read this with an AI

This post is structured so you can walk through it with a chat assistant or apply its checklist directly inside your own repository with a coding agent. A plain Markdown copy, without the page around it, lives at [`/blog/ai-native-engineering-in-open-source.md`](https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source.md). Chat assistants and coding agents such as Claude Code or Codex can read it straight from that address.

**In short:** A Markdown copy of this post, made for chat assistants and coding agents, is at [`/blog/ai-native-engineering-in-open-source.md`](https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source.md). The full post has ready-made prompts for learning the workflow and auditing a draft PR.

Or start from one of these prompts. The first works in any chat. Run the other two inside a coding agent such as Claude Code or Codex in your own repository.

**Walk through the workflow (chat)**

```text
Read https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source.md and walk me through the four-stage 1-to-N workflow using its five open-source pull requests: one section at a time, in plain words, with one question for me after each section before you move on.
```

**Review a draft PR like a maintainer (coding agent)**

```text
Read https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source.md and review the current git diff against its six habits. Check: (1) which invariant is being changed, (2) whether any check-then-act race, ordering bug, or database-adapter constraint breaks it, (3) whether any sibling call site has the same gap, and (4) whether a simpler fix sits one layer earlier. Cite exact file paths and lines before editing anything.
```

**Mutation-check our fix (coding agent)**

```text
Read https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source.md. Inspect the tests for our current branch and list every condition, guard, reload, or ordering change in the production diff. For each one, tell me which test would fail if that line were reverted, flag any timing-dependent sleep, and propose deterministic barriers or stubs where coverage is missing. Do not modify production code until I review the plan.
```

## How this post was made

I wrote this post with AI, and every post here says how it was made. The pull requests, code, tests, commit histories, and open-source workflow behind it are my own public work on GitHub. Here is who did what:

- **Sources:** Sierra's [The AI-native interview](https://sierra.ai/blog/the-ai-native-interview) (22 April 2026), my verified open-source record ([`/oss`](https://www.wangyaodi.com/oss), 241 merged PRs across 20 projects), and the five merged GitHub pull requests listed under [References](#references).
- **Draft:** The article text, four inline SVG diagrams, share card, and one-image summary, drafted with Antigravity from those sources.
- **Checks:** Every PR number, merge date, commit hash, file-level line count, code snippet, and maintainer quote checked against GitHub via `gh` and against `data/oss.yml` on 5 December 2026. Sierra's post scraped and checked on 5 December 2026.
- **Review:** Read and approved by me before publishing.

If you find a mistake, tell me on X and I'll fix it here.

## References

**In short:** All five pull requests are merged and public on GitHub alongside my full [open-source record](https://www.wangyaodi.com/oss) and Sierra's [The AI-native interview](https://sierra.ai/blog/the-ai-native-interview).

My merged pull requests examined in this post:

- [rails/rails#59442](https://github.com/rails/rails/pull/59442) Fix Ractor proxy savepoint rollback after before_commit (merged 1 Nov 2026 by Ryuta Kamizono)
- [activeagents/activeagent#664](https://github.com/activeagents/activeagent/pull/664) Claim a pending run before executing it (merged 31 Oct 2026 by Justin Bowen)
- [crmne/ruby_llm#1676](https://github.com/crmne/ruby_llm/pull/1676) Keep listing a folder when one of its files vanishes (merged 16 Nov 2026)
- [bborn/lewsnetter#80](https://github.com/bborn/lewsnetter/pull/80) fix(campaigns): revalidate scheduled sends when claiming queued jobs (merged 22 Nov 2026 by Bruno Bornsztein)
- [modelcontextprotocol/ruby-sdk#709](https://github.com/modelcontextprotocol/ruby-sdk/pull/709) fix: cancel a terminated session's requests before closing its streams (merged 23 Nov 2026 by Koichi ITO)

External reference and related pages on this site:

- [Sierra: The AI-native interview](https://sierra.ai/blog/the-ai-native-interview) (published 22 Apr 2026, updated 12 May 2026)
- [Open-source record](https://www.wangyaodi.com/oss): full verified list of 241 merged upstream pull requests across 20 projects
- [Learning MCP by fixing it](https://www.wangyaodi.com/blog/learning-mcp-by-fixing-rubyllm): nine RubyLLM MCP pull requests and the five-step runtime bug method
- [Production AI in Rails is mostly background-job engineering](https://www.wangyaodi.com/blog/production-ai-in-rails-is-background-job-engineering): twelve ActiveAgent and Lewsnetter pull requests on claims, leases, and server-side tool guardrails
- [Hire me](https://www.wangyaodi.com/hire-me): target roles, remote logistics from UTC+8, and evaluation links

---

Discuss this post on X: reply to [@yorzi](https://x.com/yorzi) with a link to https://www.wangyaodi.com/blog/ai-native-engineering-in-open-source
