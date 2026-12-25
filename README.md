![DaSlides · Research preview. An agent proposes a change on the slide beside the orange deck with Da eyes.](lab/media/banner.png)

*Edit slides, save speaker notes and present a deck. The agent comparison in the poster illustrates the design.*

# DaSlides

DaSlides is a slide editor for developers building presentation tools. The example lets you edit a two-slide deck, save a speaker cue and present from a selected slide.

[Source version 0.1.0](https://github.com/DaAppliedAI/daslides/releases/tag/v0.1.0) · [Version DOI · 10.5281/zenodo.25620103](https://doi.org/10.5281/zenodo.25620103) · [Capabilities](docs/capability.md) · [Lab records](lab/records.json) · [Contribute](CONTRIBUTING.md) · [MIT](LICENSE)

[Application checks](https://github.com/DaAppliedAI/daslides/actions/workflows/app-check.yml) · [Lab preflight](https://github.com/DaAppliedAI/daslides/actions/workflows/lab-check.yml) · [Checksums](https://github.com/DaAppliedAI/daslides/releases/download/v0.1.0/SHA256SUMS) · [Posters](lab/media/)

## Build locally

Use Node.js 24, npm and Python 3. The development build uses a desktop browser and its local storage. The sample needs no account, model key or paid service. Installation downloads dependencies from npm. After the build you can work offline.

From the repository root, run the following commands.

~~~sh
npm ci --ignore-scripts
npm run check
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
~~~

Open [the local DaSlides example](http://127.0.0.1:8080/daslides/) in a fresh browser profile. Keep the address and port the same when reopening a file.

## Keep a question with the opening slide

1. Open Garden talk. The first thumbnail shows “The garden in bloom”. The second slide is about where to plant. Choose the first one.
2. Click Speaker notes beneath the canvas. Type “Ask which beds get the morning sun.” Click outside the notes field to finish.
3. Reload the page and select slide 1. Your question appears below the slide. The title on the slide still reads “The garden in bloom”.

**Expected result.** After a reload, slide 1 kept “Ask which beds get the morning sun.” Presenting from slide 2 opened “Where to plant”.

![A dark green garden slide with a question in the speaker notes below it.](docs/2.png)

## How the example works

DaSlides uses the same page engine and text editing surface as DaDocs. It adds slide order, presentation controls and a place for the speaker’s notes. The browser host stores the deck as one document.

The [application entry](apps/daslides/main.tsx) sets up the example. Inspect the [implementation notes](apps/daslides/README.md), [tests](tests/) and [technical guide](docs/README.md) to adapt it.

**Compatibility.** The browser example is standalone. Da Environment is the host for integrated applications. Compatibility with a released host build has yet to be tested. This repository does not install a macOS app.

**Limits and recovery.** Open the same URL in a fresh profile. The first slide starts without the saved question. Reopen the original profile to recover the note. Changes stay in the current browser profile. Use a temporary profile for a clean test. Stop the server with Control-C. To remove the example, discard that test profile and the cloned project after preserving any work you need.

## People and reuse

Project contributor and software author · [Aly Dawlad](https://github.com/alydawlad) (@alydawlad)  
Publisher · [Da Applied AI Lab](https://daappliedai.org)  
Maintainers · [DaAppliedAI](https://github.com/DaAppliedAI)

See [citation details](CITATION.cff), [credits and licences](THIRD_PARTY_NOTICES.md), [security reporting](SECURITY.md) and [changes](CHANGELOG.md).

Related projects · [DaDocs](https://github.com/DaAppliedAI/dadocs) · [DaSheets](https://github.com/DaAppliedAI/dasheets) · [DaDesk](https://github.com/DaAppliedAI/dadesk)
