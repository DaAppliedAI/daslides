# DaSlides capability checks

**Objective.** Keep a question with the opening slide. Check the result with a synthetic fixture and repeat it after reloading. This is an implementation check for 0.1.0-dev.1. It makes no claim about user outcomes.

## Save a cue with its slide

`save-a-slide-cue` · A presenter

**Starting point.** Open Garden talk. The first thumbnail shows “The garden in bloom”. The second slide is about where to plant. Choose the first one.

**Check.** Click Speaker notes beneath the canvas. Type “Ask which beds get the morning sun.” Click outside the notes field to finish. Reload the page and select slide 1. Your question appears below the slide. The title on the slide still reads “The garden in bloom”.

**Expected result.** After a reload, slide 1 kept “Ask which beds get the morning sun.” Presenting from slide 2 opened “Where to plant”.

Use the same browser profile and address. This example keeps one sample deck locally. It has no cloud sync or connected writing agent.

## Present from the selected slide

`present-a-slide` · A presenter

**Starting point.** Select the second thumbnail in Garden talk.

**Check.** Check the presentation view itself. Compare its heading with the selected thumbnail.

**Expected result.** Click Present from this slide. The presentation starts with “Where to plant”.

This two-slide test covers the starting position. It does not measure exports, external displays or presenter hardware.

## Reopen a saved edit

`reopen-local-edit` · A person editing a local sample

**Starting point.** One editable sample, a known value, a working browser storage area and a second value to save.

**Check.** Record the file ID, update one value and finish editing. Reload from the same origin and profile. Compare the ID, edited value and a neighbouring value. Repeat on a fresh profile and verify that the original sample opens.

**Expected result.** The same file opens with the changed value and the other sample content intact.

A different browser profile or origin has its own storage. Removing the site data discards the local copy. No remote synchronisation is implied.

## Reproduce the result

Use the [build instructions](../README.md) and inspect the [fixture](../apps/daslides/main.tsx). The desktop browser can read and write its local storage. No account or external service is required after installation. The interface under test is the browser edition. There is no verified Da Environment host version.

1. Open Garden talk. The first thumbnail shows “The garden in bloom”. The second slide is about where to plant. Choose the first one.
2. Click Speaker notes beneath the canvas. Type “Ask which beds get the morning sun.” Click outside the notes field to finish.
3. Reload the page and select slide 1. Your question appears below the slide. The title on the slide still reads “The garden in bloom”.

**Observed on macOS 27.0.1, arm64, Chromium, Node 24.18.1 and npm 11.16.0.** After a reload, slide 1 kept “Ask which beds get the morning sun.” Presenting from slide 2 opened “Where to plant”.

**Failure and recovery.** Open the same URL in a fresh profile. The first slide starts without the saved question. Reopen the original profile to recover the note. A fresh profile isolates the fixture. Keep the original profile to return to its earlier state. The test covers a single local origin and provides no cross-device portability guarantee.

## Shared implementation

The three editors implement the same task, `reopen-local-edit`. DaDesk reads the title and routes to the provider. It does not implement the editor write itself.

| Provider | Fixture ID | Observed result |
| --- | --- | --- |
| [DaSlides](https://github.com/DaAppliedAI/daslides) | garden-slides | After a reload, slide 1 kept “Ask which beds get the morning sun.” Presenting from slide 2 opened “Where to plant”. |
| [DaDocs](https://github.com/DaAppliedAI/dadocs) | garden-doc | The opening paragraph kept “Water on Sunday.” after reload. The Saturday heading and the instruction to move the watering cans were still present. |
| [DaSheets](https://github.com/DaAppliedAI/dasheets) | garden-sheet | Changing B2 from 3 to 6 recalculated B4 from 7 to 10 and E4 from 47 to 62. After reloading, B4 still used =SUM(B2:B3). |

See [the Lab manifest](../lab/records.json) for the version and provider relationships. The [shared package inventory](../shared.json) records source digests. Treat a change in those digests as a reason to test each affected provider.
