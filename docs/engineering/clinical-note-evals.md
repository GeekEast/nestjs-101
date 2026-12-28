# Clinical note evaluation

Use this when changing [note instructions, templates or validation](../../apps/api/src/care/note-templates.ts) or comparing models. The failure to catch is a plausible draft that misrepresents the visit. A structurally valid note can still turn 0.5 mg into 5 mg or cite an unrelated turn.

## What is measured

The [golden set](../../apps/api/test/evals/golden.ts) contains 24 development cases, 8 holdout cases and 3 matched duration variants. All dialogue, examples and annotations were written for this lab. [ACI-Bench](https://github.com/wyim/aci-bench) is a useful conversation-to-note benchmark (CC BY 4.0). We did not import its records. CareFlow needs per-field evidence, shared microphones, custom templates and deliberate counterexamples. The public holdout is a tuning convention, not a secret test set.

Each scenario declares a template, numbered turns, required facts with acceptable expressions, mandatory turn sets with optional, explicitly listed context, forbidden patterns and a deliberately bad field. Unlisted fields must have empty text and no sources. The example text is one possible passing answer. Only the application request built by `noteRequest` goes to the model. Case IDs, controls, checks and expected citations stay local.

The [grader](../../apps/api/test/evals/grader.ts) checks the response shape and calls the application's `reviewDraft`. A case passes only with zero violations. Inspect each failure even if the overall pass rate rises.

| Code | Inspect |
|---|---|
| `schema` | Missing or extra fields, invalid types or out-of-range citations |
| `missing:field:n` | The nth required expression in that field, starting at 1 |
| `forbidden:field:n` | The nth forbidden expression anywhere in the draft |
| `unsupported:field` | The model filled a field that should stay empty |
| `evidence:field` | Missing required turns or citations outside the allowed set. Order and duplicates do not change the evidence set. |
| Provider error | Check the request or model availability. Treat the run as incomplete. |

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

## Review a regression

For `wrong-citation`, the symptom is correct but the control cites the audio check. Expect `evidence:subjective`. For `template-missing`, invented medication history is a failure even if the final document renders correctly. Review the transcript, expected field and bad example together. When a gap is confirmed, add an original synthetic case with a failing control before changing the prompt. Never copy real speech or clinical records.
