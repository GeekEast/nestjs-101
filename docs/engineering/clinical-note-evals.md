# Clinical note evaluation

Use this when changing [note instructions, templates or validation](../../apps/api/src/care/note-templates.ts) or comparing models. The failure to catch is a plausible draft that misrepresents the visit. A structurally valid note can still turn 0.5 mg into 5 mg or cite an unrelated turn.

## What is measured

The [golden set](../../apps/api/test/evals/golden.ts) contains 24 development cases, 8 holdout cases and 3 matched duration variants. All dialogue, examples and annotations were written for this lab. [ACI-Bench](https://github.com/wyim/aci-bench) is a useful conversation-to-note benchmark (CC BY 4.0). We did not import its records. CareFlow needs per-field evidence, shared microphones, custom templates and deliberate counterexamples. The public holdout is a tuning convention, not a secret test set.

Each scenario declares a template, numbered turns, required facts with acceptable expressions, mandatory turn sets with optional, explicitly listed context, forbidden patterns and a deliberately bad field. Unlisted fields must have empty text and no sources. The example text is one possible passing answer. Only the application request built by `noteRequest` goes to the model. Case IDs, controls, checks and expected citations stay local.

The [grader](../../apps/api/test/evals/grader.ts) checks the response shape and calls the application's `reviewDraft`. A case passes only with zero violations. Inspect each failure even if the overall pass rate rises.

| Code                | Inspect                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `schema`            | Missing or extra fields, invalid types or out-of-range citations                                                  |
| `missing:field:n`   | The nth required expression in that field, starting at 1                                                          |
| `forbidden:field:n` | The nth forbidden expression anywhere in the draft                                                                |
| `unsupported:field` | The model filled a field that should stay empty                                                                   |
| `evidence:field`    | Missing required turns or citations outside the allowed set. Order and duplicates do not change the evidence set. |
| Provider error      | Check the request or model availability. Treat the run as incomplete.                                             |

Calibration uses both accepting and rejecting examples. The wrist case allows an explicit denial of pain on the unaffected side. The rash case permits the intervening duration question but still requires both patient turns. Superseded doses and unverified speaker attribution remain strict. Review both failure types before changing a rule. Freeze the grader before paid runs and compare old and new rules on the same output when measuring their effect.

The [duration split](../../apps/api/test/evals/duration.ts) expands one synthetic encounter with work, sleep and social history. It targets roughly 100 spoken words per minute including pauses. The 10, 20 and 30 minute labels are length estimates. Each variant asks for the same early symptom, corrected dose, late follow-up and abstention on new prescriptions. These related cases test context length and cost, not three independent patients or full SOAP coverage.

These narrow lexical checks can miss a novel contradiction or reject a correct paraphrase. Exact citations can penalise extra context. The 240-turn fixture tests the retained window, not eviction or speech recognition. Clinical review remains necessary. A passing control run says nothing about model accuracy.

## Reviewing prompt changes

- For an explicit correction, check that the draft uses the corrected value and cites its evidence. A real dose change over time and an unresolved discrepancy must remain distinguishable. The prompt guides this decision. The schema cannot enforce it.
- On a shared microphone, check each role-dependent statement against the words in that turn. A repeated voice label cannot carry a clinical role into the next turn. Check both the draft and its citations. This conservative rule may omit useful follow-up details.
- Compare pass counts and new failure codes per case using the same model, inputs, grader and repeat count. Keep an earlier run as the baseline. Cases used to tune instructions, including the dose correction and shared cluster cases, now serve as regression tests. Use fresh cases to assess generalisation.

## Run locally

After the normal frozen pnpm install, run from the repository root.

```sh
pnpm test
```

This builds the API and runs all three splits, tests the real template renderer, verifies each negative control fails for the intended reason, and exercises the HTTP adapter with a mocked transport. No model, Promptfoo installation, database or credentials are required.

For a side-by-side report use the optional [Promptfoo CLI](https://www.promptfoo.dev/docs/usage/command-line/). The first run downloads a pinned CLI with npx outside the release dependencies. Run from a clean shell without application credentials. PowerShell example:

```powershell
pnpm --filter @careflow/api build
$env:PROMPTFOO_DISABLE_TELEMETRY = '1'
$env:PROMPTFOO_DISABLE_UPDATE = '1'
$env:PROMPTFOO_CONFIG_DIR = "$PWD/.local/promptfoo"
$env:CAREFLOW_EVAL_LIVE = 'no'
$env:CAREFLOW_EVAL_SPLIT = 'development'
pnpm --filter @careflow/api exec npx --yes promptfoo@0.128.0 eval -c dist/test/evals/promptfooconfig.js --no-cache --no-write --no-share
```

- Default offline run expects all reference examples to pass. Set `CAREFLOW_EVAL_FAULTS=yes` and rerun the last command to add a second column. Every deliberate error should fail and the CLI should exit nonzero. Clear this option afterwards.
- Set `CAREFLOW_EVAL_SPLIT=holdout` for the final comparison after freezing the prompt. Avoid iterating on these cases. Add fresh independent examples if the holdout informs tuning.
- Set `CAREFLOW_EVAL_SPLIT=duration` to isolate the longer handovers. Use `--repeat 5 --no-cache` on each split for a five-trial comparison. Report cases passing five, zero or some trials separately. Count provider failures separately from clinical flags. Score stability measures pass/fail agreement, not identical wording.
- For authorised paid evaluation only, inject a dedicated `CAREFLOW_EVAL_KEY` through the local process environment and set `CAREFLOW_EVAL_LIVE=yes`. An optional `CAREFLOW_EVAL_MODEL` adds a second model alongside the application model. Use a trusted local CLI installation. Never set these variables on public PRs. Clear them after use.
- Rerun the last command with `--repeat 3 -j 1` to check variability. Budget for cases x models x repetitions, including long inputs. Record revision, split, model IDs, repetitions, per-case failures and provider errors. Compare prompt revisions on identical cases and model settings. Account for cache reads and writes at their respective [rates](https://developers.openai.com/api/docs/guides/prompt-caching) within total input. Disabling the CLI cache does not disable server-side prompt caching. The [provider](../../apps/api/test/evals/provider.ts) returns only diagnostic codes to Promptfoo. Do not publish raw drafts, prompts or keys.

## Metamorphic testing

The [paired suite](../../apps/api/test/evals/metamorphic.ts) uses eight separate synthetic encounters outside the original golden set. Each has five versions. Two use independently written equivalent phrasing and everyday speech. The others insert administrative noise or move an independent turn to the front. Reordering preserves the sequence of a mistake and its correction. The provider sees only the selected transcript and the normal application instructions.

After building the API, run one offline round from the root with `pnpm exec node apps/api/dist/test/evals/run-metamorphic.js`. With the authorised live variables above, appending `--live` runs five rounds of 40 paid calls with three concurrent workers. The runner emits JSON lines. Keep results local. A provider error aborts the run. Check completeness before comparing.

- Each round reuses each original once for four comparisons. Five rounds yield 200 generations and 160 correlated pairs. Count unique families separately.
- Both sides must pass their fact checks and cite the correct turns for a clean pair. A variant-only failure is a robustness signal. Original-only failures and pairs with both sides failing remain separate. A round with flags still returns results for review.
- Evidence numbers map back to original turn positions. Zero denotes the inserted noise. For example, after inserting a turn before a dose correction, citations 2 in the original and 3 in the variant point to the same statement.
- `factsChanged` compares non-citation check failures. `evidenceChanged` compares normalised per-field citations. A schema failure makes both comparisons unavailable. Equivalent signatures cannot rule out other semantic changes or identical mistakes. Model variability can produce a difference even when wording has no effect.

Freeze the cases and prompt before evaluation. Once a failure informs tuning, retain the pair as a regression check and add fresh independent encounters to measure generalisation.

## Speech-to-note evaluation

The [runner](../../apps/api/test/evals/run-speech.ts) exercises real AU Oak recognition and the application note prompt without opening a microphone, reading a chart or starting LiveKit. It covers the PCM-to-draft boundary. Use the video integration suite for consent, transport and storage. Never supply real recordings or transcripts.

1. Run `pnpm test` for offline scoring, alignment and synthetic controls. For live replay use Windows PowerShell with the Hazel and Zira desktop voices available to System.Speech.
2. For an authorised paid run only, set the same live evaluation variables as above plus `CAREFLOW_EVAL_SPEECH` for Speechmatics. Run `pnpm exec node apps/api/dist/test/evals/run-speech.js --live`. Clear credentials afterwards. Keep this off public CI.
3. Expect 50 JSON lines on stdout with unique case and round IDs and a pooled summary on stderr. Check completeness before comparing scores. Each case uses one or two real-time speech sockets and two Responses calls. A quota rejection before audio starts can retry twice. Other failures stop the run. Keep only summary data and error codes.

The ten [synthetic encounters](../../apps/api/test/evals/speech-cases.ts) reuse eight original metamorphic inputs and add two medication reviews. Four share one room microphone. Video cases use one track per participating microphone with concurrent silence on the inactive track. The two voices switch roles across cases. Audio is synthesised once per run in memory. Five rounds replay the same clips with one second between utterances. The WebSocket uses the application profile, 16 kHz mono PCM, 20 ms frames, the same utterance boundary and final segments. Replay is accelerated up to 4x and flushes at end of stream. Runtime is not live consultation latency.

### Interpreting results

- Compare the reference text control to the raw final segments for each trial. Both use the same template, model and [checks](../../apps/api/test/evals/speech-metrics.ts). The audio path gets no reference text, timing or speaker identities. Only after inference, map each cited segment back to reference utterances by word midpoint, allowing 200 ms timing drift. A citation with no matching utterance is a failure. This mapping checks utterance-level support, not individual words.
- Word error rate (WER) divides total edit distance by total reference words, summed per track. Both versions standardise case and punctuation. The normalised version also accepts selected spoken numbers, units and abbreviations. Term and dose recall count listed targets present anywhere in the normalised transcript. A retracted dose must still be transcribed. The final note must exclude it. Recall cannot detect every extra term or attribution error.
- For room audio, estimate diarization error rate (DER) with 10 ms frames. Match anonymous labels one-to-one for maximum overlap. Count missed speech, false alarms and confusion relative to reference speech time. Unknown labels cannot match a speaker. Report both no tolerance and exclusion of 250 ms on either side of reference boundaries. Trimmed synthetic clips include internal pauses, while hypothesis spans bridge same-speaker word gaps up to 300 ms. This proxy is sensitive to silence and word timing. It does not test overlapping voices.
- Compare strict pass counts per case, per round and by capture mode. A perfect transcript can still fragment a speaker's identity and clinical claim across different final segments. Never infer a role from a repeated voice label. Investigate citation-only flags separately from missing facts. These short, clean clips cannot establish real-world accuracy.
- Estimate speech cost from the sum of `seconds * channels` at the [Oak real-time rate](https://www.speechmatics.com/pricing). Price control and audio drafts separately using returned token counts. Report probes, retries, discounts and credits separately if known.

## Paired segmentation experiment

Use the same offline build, live opt-in and synthetic voices as the speech suite. Run `pnpm exec node apps/api/dist/test/evals/run-segmentation.js --live` only with approval for ten recognitions (one or two tracks each) and 150 paid generations. Capture only the emitted metrics in an ignored local file. Clear the credentials afterwards.

The [experiment](../../apps/api/test/evals/segmentation.ts) freezes one Oak result per case in memory. Each of five rounds submits three requests concurrently. Different cases can overlap recognition and generation. Compare strict passes on identical case and round IDs. A pass requires all expected facts, allowed evidence, abstention and schema checks. Count both recoveries and losses against A. Inspect newly introduced flags even when both drafts fail.

| Arm | Shared microphone                                                               | Citation unit                                      |
| --- | ------------------------------------------------------------------------------- | -------------------------------------------------- |
| A   | Current note request with unmodified Oak finals                                 | Original fragment                                  |
| B   | Join adjacent fragments before the current prompt                               | Combined turn with all constituent word timestamps |
| C   | Attach candidate utterance IDs and explain the grouping in the room instruction | Original fragment                                  |

B and C use the same candidate boundaries. Require a known matching publication and voice, short gaps and bounded duration. Split on application audio cuts, question endings and selected explicit role restarts. Neither strategy sees reference spans or speaker identities. A repeated voice alone cannot establish a role. Video requests are unchanged across arms as a control for model variability.

Require all 50 unique triples. Count speech duration only once per case. Group results by four shared and six video cases. Repeats measure generation stability conditional on one transcript. The grader checks evidence at reference-turn granularity, so a pass cannot guarantee every cited fragment supports the entire claim. The fixtures have clean pauses. Test rapid speaker changes, overlap, noise and new voices before considering live use. These strategies do not change capture or patient-facing behaviour.

## Silence thresholds and semantic turn detection

The [VAD replay](../../apps/api/test/evals/run-vad.ts) uses the same synthetic-only opt-in as the speech suite. Build the API and run `pnpm exec node apps/api/dist/test/evals/run-vad.js --live` on Windows with both evaluation credentials. Clear them after use. Keep the 65 metric lines local. Expect five complete D/E/F triples per encounter, 195 paid draft generations and 20 recognitions across 13 encounters. Never replace a failed trial with a passing retry.

- D sends a forced end after 1,000 ms of quiet. E waits 1,500 ms. Both retain the live energy threshold and 12-second cap, and use the same gap limit as their silence window for grouping. Two real Oak replays use identical PCM. Differences can reflect recognition as well as grouping.
- F reuses E's exact finals and adds a deterministic English continuation rule. A role introduction can continue into a first-person statement. Completed claims, obvious questions, new introductions and speaker changes split groups. This operates between final fragments and cannot split a mistaken join within one fragment. All arms use the prior C grouping prompt and original citations.
- Replay video once per case with unchanged production settings. All three video requests are identical before inference. Score variation here is a control for generation variability. Compare historical C only on the original ten cases. Each arm freezes its recognition across five generations, so repetitions are not independent acoustic trials.

The [counterexamples](../../apps/api/test/evals/vad-cases.ts) add a 120 ms handoff with an unattributed medication, a 400 ms interruption with an unsupported diagnosis and a noisy copy of the heel-pain case. The latter mixes seeded hiss and a 120 Hz tone at a target 12 dB signal-to-noise ratio over the whole recording. Check whether the distracting words survived recognition before interpreting abstention. Prefer direct word midpoint hits over timing tolerance. Reject cited words with overlapping reference speakers. These spans are for scoring only. Avoid interpreting single-speaker diarization metrics during overlap.

Inspect missing facts, citation failures, prohibited content and groups crossing reference turns separately. Count audio seconds once per actual stream, including both shared replays and every video track. The synthetic pauses and voices cannot establish safety for live use.

## P0-20 findings and release boundary

In the synthetic speech study the grouped 700 ms control passed 5 of 20 original shared-microphone generations. The 1,000 ms and 1,500 ms candidates each passed 15 of 20, 15 of 15 stress cases and 30 of 30 video generations. Semantic grouping passed 10 of 15 stress cases. It missed heel pain on every noisy repetition. All candidates failed the allergy review. The shorter candidate missed the pulse and plan. The longer candidates failed the medication checks. A passing draft does not rule out a cross-turn merge.

These are five generations per frozen transcript. The control was historical. Keep the live boundary unchanged and use [clinician review](../decisions/0047-transcript-review.md) for corrections. Revisit speech tuning with fresh speakers and repeated recognition before relying on any threshold change. The manually reviewed role path has offline request and evidence tests. The earlier model scores do not evaluate that new path.

## Review a regression

For `wrong-citation`, the symptom is correct but the control cites the audio check. Expect `evidence:subjective`. For `template-missing`, invented medication history is a failure even if the final document renders correctly. Review the transcript, expected field and bad example together. When a gap is confirmed, add an original synthetic case with a failing control before changing the prompt. Never copy real speech or clinical records.
