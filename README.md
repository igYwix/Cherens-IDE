# Cheren's IDE — updates

This branch is written by `tools/publish-update.ps1` on `main`; it is not edited by hand.

- [`CherenSetup.exe`](CherenSetup.exe?raw=1): the installer (Windows x64).
- `win-x64/manifest.json`: the current version and the SHA-1 of every installed file.
- `win-x64/files/`: the installed files. Cheren Setup downloads only the files whose SHA-1 differs from the
  installed copy; installed Cheren checks `manifest.json` at start and offers the update.

Source: the [`main`](https://github.com/igYwix/Cherens-IDE) branch.
