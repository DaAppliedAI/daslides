# Run DaSlides from source

Use Node 24, npm and a local HTTP server. The commands below use Python 3 to serve the build.

## Build and test {#build}

This checkout includes the packages needed for the sample. The build writes the editor to dist/daslides. Run these commands from the repository root.

~~~sh
npm ci --ignore-scripts
npm run check
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
~~~

## Verify the result {#verify}

Open `http://127.0.0.1:8080/daslides/` and [try the example](#daslides.start.en). Leave the server running until you finish. Press Control and C together to stop it.

## Change the example {#edit}

Start in `apps/daslides/main.tsx`. DaSlides uses the same page engine and text editing surface as DaDocs. It adds slide order, presentation controls and a place for the speaker’s notes. The browser host stores the deck as one document. Run the checks again after a change. Use a fresh browser profile for the initial state.
