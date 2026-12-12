# Vendored Ghostscript worker

`gs-worker.js` is Emscripten's generated loader for the Ghostscript WASM build,
not code we maintain. Only the WASM URL was edited by hand. Don't fix lint or
static-analysis findings in it: replace the file with a newer build instead.
The nightly code analysis skips `**/vendor/**`, which is why it lives here.
