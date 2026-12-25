# DaSlides 0.1.0-dev.1

DaSlides is a slide editor for developers building presentation tools. The example lets you edit a two-slide deck, save a speaker cue and present from a selected slide.

The [entry file](main.tsx) provides the browser example. DaSlides uses the same page engine and text editing surface as DaDocs. It adds slide order, presentation controls and a place for the speaker’s notes. The browser host stores the deck as one document. Use the [root instructions](../../README.md) to build and run it with Node 24. The [test procedure](../../docs/capability.md) describes the synthetic fixture, access assumptions and failure checks.

Da Environment integration remains unverified. The standalone edition uses local browser storage.

Aly Dawlad · Da Applied AI Lab · [MIT](../../LICENSE)
