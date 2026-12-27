# Consent-bound speech and reviewed notes

Status · Accepted

## Context

A consent rehearsal cannot authorize listening. The clinician needs a starting point for notes without exporting audio, treating recognition errors as facts or interfering with the visit. Only isolated synthetic previews and an opt-in local lab have a single API owner and a local media endpoint.

## Decision

Use a third participant implemented as a short-lived backend process. A clinician asks after opening video. Only a committed patient grant for `local-v1` starts the listener. Recheck the locked arrival before issuing a 30-second join token with no publication or management rights. Disable automatic subscription. Subscribe only to the two known microphone identities. Pass the grant over IPC and omit application secrets from the child environment.

Decode each microphone independently using [streaming English Zipformer](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17) with sherpa-onnx on CPU. The image build checks the model revision and four file digests. No external recognition calls or audio storage. Speaker attribution identifies the publishing endpoint. A shared microphone would require separate diarization and validation.

Only the assigned clinician session receives partial text and up to 240 completed utterances in a no-store response. TextRank selects up to three distinct utterances per microphone in the browser. The clinician edits or discards this extract. Recheck consent before appending to unsaved internal notes. Saving and sharing remain separate explicit actions. Keep the versioned decision and transition audit, never the transcript.

## Consequences

One listener per API process. A busy, restarted or failed worker falls back to manual notes without automatic recovery. Withdrawal and video end kill the worker. A one-second database check renews a short lease, so loss of authority or IPC stops processing. Browsers discard the workspace on the next room refresh or failed read. Already reviewed text can remain. Clinical details can be misheard or omitted, especially negation, names and numbers. English speech recognition has not been evaluated for medical use or Australian accents.

## Revisit

Keep Dev in rehearsal mode. Before multi-replica activation, design exclusive ownership and revocation across replicas, size CPU and memory with concurrent calls, and review retention, participant notice and access boundaries. Any external model, new purpose or retention policy requires a new notice. Measure speaker errors and clinical term accuracy on consented evaluation material before changing the scope.
