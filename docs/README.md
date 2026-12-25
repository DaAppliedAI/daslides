# Developing DaSlides

[Build and run](../README.md) · [Source entry](../apps/daslides/main.tsx) · [Capabilities](capability.md) · [Validation](../lab/README.md)

DaSlides uses the same page engine and text editing surface as DaDocs. It adds slide order, presentation controls and a place for the speaker’s notes. The browser host stores the deck as one document.

## Follow the example

1. Open Garden talk. The first thumbnail shows “The garden in bloom”. The second slide is about where to plant. Choose the first one.
2. Click Speaker notes beneath the canvas. Type “Ask which beds get the morning sun.” Click outside the notes field to finish.
3. Reload the page and select slide 1. Your question appears below the slide. The title on the slide still reads “The garden in bloom”.

![A dark green garden slide with a question in the speaker notes below it.](2.png)

## Recover a saved change

Open the same URL in a fresh profile. The first slide starts without the saved question. Reopen the original profile to recover the note.

## Edit the guide

The [source articles](content/) and their navigation metadata travel with this project. The shared reader consumes the stable section IDs. The instructions above work directly on GitHub.

## Other projects

[DaDocs](https://github.com/DaAppliedAI/dadocs) · [DaSheets](https://github.com/DaAppliedAI/dasheets) · [DaDesk](https://github.com/DaAppliedAI/dadesk)
