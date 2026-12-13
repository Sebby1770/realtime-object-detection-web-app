# Paired handoff study

This protocol measures the time from choosing a recording to another engineer finding the correct exception. The tool generates blank assignments and scores completed observations locally. It ships with no pilot data. Automatic detector quality on held-out recordings is a separate evaluation.

## Prepare the pilot

1. Interview five regular reviewers. Ask them to show the most recent defect report, source video and timestamps. Recruit two teams with approval to share examples. Agree on a time limit for abandoned attempts, blinded scoring criteria and the rule before any trial.
2. Choose eight approved recordings, arranged as four pairs of comparable difficulty with different events. Pin each recording by a stable identifier, preferably its digest. Have two independent reviewers label the expected exceptions and reconcile differences. Keep the answer key away from participants. Use pseudonyms in the data file and store any identifying key separately.
3. Run the following commands with Node 22 or newer. Use a new private directory outside the public repository. The optional integer seed reproduces the order. Omitting it generates one. The command refuses to overwrite an existing file.

```sh
node scripts/study.mjs init /private/path/pilot.json 1701
```

4. Fill in each entry in `recordings` with the unique `recordingId` and the reference `blindedLabelId` for its adjudicated labels. Assign six reviewers to R1 through R6. Save the original schedule before collecting outcomes. The data file is for the study coordinator. Give participants only their assigned method and recording for the current attempt.

## Run each pair

Follow the generated order. Each reviewer completes four pairs and sees each recording once. Three of six reviewers start each pair with their usual player and notes (`baseline`). The others start with this app (`review`). Each reviewer starts two pairs with each method. Each side of each pair goes to three reviewers per method.

Start the clock at file selection. Include setup, scanning, waiting, corrections, export and recipient verification. Stop when another engineer locates the correct exception from the handoff. For an unsuccessful attempt, stop at the agreed limit or abandonment and retain the observed time. Have an independent assessor compare every report with the blinded labels.

| Field | Record |
| --- | --- |
| `elapsedSec` | Positive wall-clock seconds, including waiting. |
| `activeSec` | Active human seconds within that elapsed interval. Count overlapping work once. |
| `correctionSec` | Active seconds spent correcting findings or the handoff, included in active time. |
| `supportRequests` | Count of support requests during the attempt, including the first. |
| `preparation` | Leave `ordinary` for baseline. Use `first-scan` when indexing is timed or `prepared` for a pre-indexed clip. |
| `outcome` | `correct`, `incorrect` or `abandoned`, assessed against the locked answer key. |
| `assessmentId` | Unique reference to the blinded assessment or documented abandonment. |

Keep the seeded assignment fields and array order intact. Record repeated field use under `repeatWeeks`. Each entry needs a pseudonymous `team`, a Monday `weekOf` in YYYY-MM-DD format and a fresh `recordingId`. Leave the array empty until real usage occurs. The software checks IDs and dates. The coordinator must verify approvals, assessor independence, fresh footage and actual use.

## Validate and summarize

```sh
node scripts/study.mjs validate /private/path/pilot.json
node scripts/study.mjs summary /private/path/pilot.json > /private/path/summary.json
```

Validation rejects missing data, altered assignments, impossible times and duplicate assessment references. A summary includes the input SHA-256 and randomization seed. Archive the source file, sealed labels, assessment references, tool revision and summary together under the agreed retention policy.

- Accuracy includes all 24 attempts per method. Incorrect and abandoned attempts both reduce accuracy. Repeat support requests count every request after the first within an attempt.
- A timing comparison requires both handoffs in the pair to be correct. Always publish the excluded count and the quality breakdown alongside the timing result. An incorrect fast handoff earns no time saving.
- Fraction saved is `1 − review elapsed / baseline elapsed`. Negative values indicate slower work. Calculate the median across each reviewer's usable pairs, then the median and range across reviewers. Active seconds saved use the same paired aggregation. Report first scans separately from pre-indexed tasks to expose preparation costs.
- The workflow targets are at least 50% median elapsed savings, equal or better handoff accuracy and one team using fresh recordings across three consecutive weeks. If a reviewer has no valid timing pair, the timing gate is `null` and the tool cannot declare the workflow targets met. Small studies are descriptive. Report uncertainty and verify the independent held-out detector gates before a rollout decision.
