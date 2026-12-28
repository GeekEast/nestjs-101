# Local video consultation

Use synthetic participants and test media only. No hosted project or public ingress is required. The [decision](../decisions/0037-video-consultations.md) explains session and room lifetimes.

## In-person consultations

### Personal note formats

1. Open **Note templates** from the clinician schedule. Choose **Customize** on **Follow-up consultation** and give the unsaved format a fictional name. Check **Structure**, then open **Example note**. Run **Test with sample session** on **Sleep follow-up**. Check the bullet and review date against **Sample transcript**.
2. Switch to **Brief visit · missing details** and test again. Expect missing evidence and a blank review date. Change **Missing information** to omit unsupported fields and retest. Empty headings disappear. The explicit blank stays. Samples use keyword matching with fixed fictional speech, never a chart or external model.
3. Save the format and choose **Set default** in **My templates**. Reload and verify the **Default** badge. Verify the other clinician cannot see the format and retains their own preference. Built-in formats can also be selected directly.
4. Start a consultation. Check **Note template** before transcription. Pick another format for this visit, expand **Insert note template** and insert the outline manually. Confirm that existing notes remain. With consent and final speech, verify the same selection controls the worksheet or draft. In Preview check the excerpts and blanks. With external providers check each filled field against its sources. Verify fixed text too. Edit before adding to internal notes. Saving the chart is separate.
5. Reopen the room after saving your work. Expect the saved default again. Edit or delete a personal template in another window. A stale selection must not generate with an unexpected format. Existing notes remain unchanged. Editing a default keeps it selected for future visits. Deleting it restores SOAP.

```md
# Progress

[Changes since the last visit]
Medicines: [Current medications] (Omit)

# Next steps

[Agreed actions] (How: Use bullets.)
[Agreed review timing] (Blank)
```

Write fixed prose freely. For each optional field, put the information requested in brackets. On the same line add an optional `(How: ...)` for style, then an optional `(Omit)`, `(Blank)` or `(Not documented)` for missing evidence. Use **Global instructions** for shared style. Leave out brackets for a manual format. Manual insertion leaves blanks for every field.

Use at most 64 fields, 1,000 characters per request, style or global instruction and 20,000 per template or internal note. With consent, OpenAI receives field requests, writing preferences and the final transcript. The title and fixed prose stay out of that request. The chart stores plain text.

### Shared microphone

1. Book **In person** and check the practice address. Select **Check in at practice** and confirm arrival. The clinician selects **Call from reception** at the matching site, meets the patient and starts the visit.
2. Use separate devices or browser windows. The clinician can ask for consent once. The patient chooses on their own portal. Declining, ignoring or withdrawing still allows manual care. No patient media device is needed.
3. With a grant, choose **Start microphone** on the clinician device. Keep that tab visible. Use synthetic English speech. Stop the microphone before others enter. Restart explicitly to resume. The private Preview transcribes locally and can prepare a SOAP worksheet from excerpts. It cannot separate voices. Provider-enabled Dev uses temporary voice clusters and evidence-linked SOAP drafts. Check speaker attribution manually.
4. Stop the microphone before reviewing. Edit and append only reviewed text to internal notes. Withdraw on the patient device or select **End AI notes** to clear unsaved suggestions. Check that no further speech appears. The clinician saves notes, writes the patient summary and completes the visit. Verify history and billing from the patient portal.

Run the synthetic speech exercise below to cover both video and the room microphone. Never put private Dev credentials into Preview.

## Rehearse AI notes consent

When the badge says **Demo only**, no worker joins the call. No recording, transcription or generated notes are involved.

1. Book a **Video** appointment, check in and start the consultation as the assigned clinician. Keep both waiting rooms open. Joining video is optional.
2. Type an unsaved internal note. Select **Ask for consent**. The patient can ignore the request and continue receiving care.
3. As the patient, select **Allow AI notes**. Check both portals after the next refresh. Select **Withdraw consent**. Verify the draft survived and the clinician cannot ask again.
4. On a fresh video visit choose **Decline** instead. Complete the visit normally. A phone or in-person visit should never show this prompt.

The room polls every five seconds. A failed read hides the previous choice and disables writes until the next successful refresh. The API checks the portal session, clinic, participant, current arrival and video window. Ending video, reaching its time limit or completing the visit closes decisions. Leaving and rejoining alone keeps the same choice.

PostgreSQL retains the last demo state on the appointment and an audit entry per transition with notice version, actor, visit and time. No free text is accepted. Retrying the current result creates no second entry. The room omits closed choices. Neither chart nor history exposes the decision. A future transcription service must obtain fresh permission under a new notice.

## Test transcription in a private preview

1. Connect to Tailscale. Use the same PR host for both portals and synthetic details only. Check in for a video visit. Start the consultation and join video as the assigned clinician, then join as the patient. Use virtual microphones or headphones.
2. Ask for consent. The patient reads the local notice. Declining has no effect on care. With **Allow AI notes**, both portals should show **Transcribing**. If unavailable, continue manually.
3. Speak a different fictional English phrase at each microphone and pause between turns. Verify only the clinician sees the live text. A microphone label cannot identify multiple people sharing one device.
4. Before ending video, select **Create draft**. Correct the selected statements, then **Add to internal notes**. Confirm existing notes remain, the patient summary is unchanged and saving still requires **Save draft**.
5. Create another draft and withdraw consent as the patient. Check the transcript and unreviewed draft disappear on refresh. Reviewed internal notes remain and media continues. Ending video also closes the choice.

For an opt-in local rehearsal, run `pnpm --filter @careflow/api build`, then `node apps/api/dist/src/video/model.js .local/models`. Set `SCRIBE_MODEL_DIR` to the absolute model directory. For the automated exercise also set `PATIENT_WAV` and `CLINICIAN_WAV` to distinct, synthetic English speech WAV files with pauses. Unset the variables to return to demo mode. See [limits and failure handling](../decisions/0040-local-speech.md).

## Private Dev speech

Drain open calls before replacing the media gateway. Argo tracks the LiveKit chart on main, then the independent API promotion enables the subscriber. Confirm both API replicas are ready on the intended digest, the media application is healthy, and only the API has `CAREFLOW_DEV_SPEECH=enabled`. The existing certificate projection must validate the internal RTC upgrade. Without provider mode this uses local speech.

Repeat the [transcription exercise](#test-transcription-in-a-private-preview) on the two private Dev portals. Use synthetic data only. Check both API replicas reflect the choice, clinician-only speech and withdrawal. Confirm patient history contains only the explicitly shared summary. Never include transcript text, credentials or visit identifiers in diagnostics. An unavailable listener does not restart for an old grant. Continue manually.

For rollback, drain calls, revert the API release record to the last rehearsal image and chart or release a chart with `devSpeech: false`. Verify the demo badge, then revert the internal RTC upgrade if necessary. Keep decision and audit history. See [ADR 0041](../decisions/0041-dev-speech.md).

### Private Dev provider exercise

After migration and with no active calls, merge `CAREFLOW_CLOUD_NOTES=oak-astra-v1`, `SPEECHMATICS_API_KEY` and `OPENAI_API_KEY` into the existing Dev API secret. Preserve unrelated fields. Verify External Secrets sync and roll the API replicas. Keep credentials out of shell arguments, logs, Git and Preview.

1. Start a new synthetic video. Request assistance and verify the patient sees the AU audio and possible overseas text processing notice. A previous local grant must never start this listener.
2. Grant consent. Alternate voices on one microphone, then speak through the other. Compare voice labels within the same publication only. Wait for final speech. Check transcript visibility from both replicas and absence on the patient side.
3. Choose **Create SOAP draft**. Compare each section with its sources. Verify that missing facts stay undocumented and edit before appending. Save private notes explicitly. Check the patient only sees the separately shared summary.
4. Wait at least 15 seconds before trying another generation. Withdraw before accepting it. Verify the listener stops and the unaccepted draft disappears. Continue manually.

To restore local speech, drain calls, remove only the three provider fields, sync and roll the API. Verify a new visit requires local consent. See [limits and privacy](../decisions/0043-template-notes.md).

## Automated rehearsal

With Docker running, install dependencies and Playwright Chromium, then run the rehearsal from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
pnpm test:video
```

This starts the local Compose PostgreSQL dependency and a temporary LiveKit server. A disposable database, real Nest API, built SPA and two isolated Chromium contexts exercise booking through video closure. Synthetic capture devices generate sound and moving pictures. The test checks inbound audio energy, decoded frames, track controls, rejoining and the absence of an invoice. It never requests a real device. The harness removes its media container and test database on normal exit. PostgreSQL and its existing volume remain available.

## Try it yourself

Use two terminals. Stop the automated rehearsal first. Do not run two local media servers on the same ports.

```sh
pnpm lab:video
```

```sh
pnpm dev:web
```

1. Open the [patient portal](http://127.0.0.1:5173/patient) and the [clinician portal](http://127.0.0.1:5173/clinician). Use North clinic in both. Register a fictional patient. Sign in as doctor using the local DOCTOR_PASSWORD from the ignored environment file.
2. Pick Video and a time offered by that clinician. If the existing schedule has none, publish a video opening first. Book and check in. In the clinician waiting room choose **Call patient** and **Start consultation**.
3. Both participants can choose **Check devices**. Use virtual devices for the exercise. The preview stays local until **Join video**. The clinician joins first. Allow a waiting-room refresh for the patient. Use headphones to avoid feedback. For a camera that can only be opened once use the automated rehearsal.
4. Mute, stop the camera, leave and rejoin. **End video** closes both sides. Verify that the clinician can still edit notes. **Complete consultation** is the separate billing action.
5. Stop the two commands with Ctrl+C. If the launcher was killed, inspect the one-off container with `docker compose --profile video ps -a` and stop only the matching local video container. Do not reset shared volumes.

## Configuration and recovery

For private Dev use the [media activation runbook](media.md#livekit-activation). Dev portals derive their allowed RTC origins from the matching private host. The API uses the internal TLS listener. Preview cannot exercise this path.

The launcher generates a fresh key pair and injects it into one container and API process. The API and browser use loopback TCP 7880 for signalling. Media uses UDP 7882 with TCP 7881 fallback. Keep these ports free. Open the SPA on loopback so the browser accepts device requests. Check device permissions on denial. A camera preview alone sends no media to the server. If both users leave and the empty room expires, have the clinician rejoin first.

Without the launcher video is disabled by default. For a separately managed deployment, configure only the API.

| Setting | Purpose |
| --- | --- |
| VIDEO_PROVIDER | Use livekit to opt in or disabled to keep ordinary waiting rooms |
| LIVEKIT_API_URL | Server management origin over HTTPS |
| LIVEKIT_WS_URL | Browser signalling origin over WSS |
| LIVEKIT_API_KEY | Server credential identifier |
| LIVEKIT_API_SECRET | Server signing secret |

Only local labs and internal preview loopback connections may use HTTP and WS. Never put signing credentials in Vite settings, logs or source control. Preview rejects shared provider credentials and uses its own [sidecar](../decisions/0039-preview-media.md). Do not use Dev credentials for tests. Cloud switching requires the [cutover checks](../decisions/0037-video-consultations.md#revisit).
