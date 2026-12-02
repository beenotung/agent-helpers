overall plan

- [ ] tool call loop
  - [x] basic loop until no more tool call is needed
  - [x] support early terminate in the tool call loops
  - [x] cap the loop with `max_steps`, reported as `max_steps_exceeded`
  - [ ] support count based guard
  - [ ] include total usage in the loop result
  - [ ] decide how to handle `finish_reason: 'length'`
- [ ] context compaction
- [x] cast.ts integration
- [ ] mc question answer loop
- [ ] json answer loop (via tool call?)
- [ ] free-text question answer loop
- [ ] terminate condition loop
  - [ ] callback to check terminate condition
  - [ ] loop until the terminate condition is met
- [ ] multi-step flow / todo list
- [ ] sub-agent flow
- [ ] detect repeated response in loop
  - [ ] detect repeating pattern in single response
  - [ ] detect repeating pattern in recent responses
  - [ ] callback to determine to terminate or inject new message

---

cancel an in-flight loop

`shouldTerminate` ends the loop between steps; it cannot stop a request that is already running.

- [ ] implement AbortSignal for the complete with tools loop
- [ ] implement early return in event handler

---

add count based helper tool call guard, not just alwaysAllow / alwaysReject

- [ ] support a count based guard
  - [ ] by total number of tool call
  - [ ] by total number of new messages
  - [ ] by context size (more complex, lower priority)

---

include total usage in the loop result

- [ ] sum `usage` across every response in the loop, like the SDK runner's `totalUsage()`

---

handle `finish_reason: 'length'`

Throws `ResponseTooLongError`, and the caller decides whether to retry or compact.
Two limits cause it, and the fix differs: the `max_tokens` output cap (retry with
a larger budget) vs the context window (compact). A `length` on the first response
can only be the output cap, since nothing has accumulated yet.

- [ ] revisit after "context compaction" lands, when compacting becomes an option

Related, but different: input exceeding the context, and `max_tokens` above the
model's output limit, both fail with HTTP 400 before generation.

---

context compaction

take reference on opencode codebase for compaction design

- [ ] helper functions to compact context
  - [ ] summarize the context
    - [ ] custom compaction prompt
    - [ ] custom number of messages to keep
  - [ ] skip the old messages from the loop
- [ ] keep a list of compaction in result
- [ ] emit the compaction event via callback

---

mc question answer loop

- [ ] use it as tool call or direction text response
- [ ] auto feedback to the LLM if the response is invalid
- [ ] avoid endless loop if the LLM keep failed for producing valid response

---

terminate condition loop

- [x] callback to check terminate condition
- [x] loop until the terminate condition is met
  - [x] callback of custom logics
  - [ ] count based guard
- [ ] generalize for other loops
  - [ ] mc
  - [ ] question answer
  - [ ] json answer
  - [x] tool call loop
  - [ ] custom termination condition

---

## done

Fixes that need more explanation than the commit diff gives are written up in
[tasks/done/](./tasks/done/).
