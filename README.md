# Cheren's IDE

A lightweight visual form designer and code editor for
[Nelian.Forms](https://github.com/igYwix/Nelian.Forms), the WinForms-style C# UI framework. For Windows 10/11 (x64), in
English and Turkish.

## Install

Download and run [**CherenSetup.exe**](https://github.com/igYwix/Cherens-IDE/raw/updates/CherenSetup.exe).

- Installs for your user only, so no administrator rights are needed. Repair or remove it in Settings → Apps.
- Cheren needs the **.NET 8 SDK** to build your projects. If it is missing, Setup offers to download Microsoft's installer
  and checks its signature before running it.
- The Nelian.Forms package comes with Cheren, so new projects build right away.

Cheren looks for a new version when it starts and asks before installing it. You can also check with
Help → Check for updates.

## Features

- **Designer:** drag controls from the toolbox, move and resize them with snap lines, and see the form exactly as it will
  look: the designer draws it with the framework's own runtime. Anchor, dock and layout panels behave as in the running
  app.
- **Properties and events:** editors for every property (colours, fonts, images, anchors, styles, animations).
  Double-click a control to create its event handler and jump to the code.
- **Code editor:** C# IntelliSense that knows the controls on your form, signature help, errors underlined as you type,
  find and replace, multiple cursors. If you prefer VS Code, Rider or Visual Studio, pick it in Settings.
- **Explorer:** the project's files with each form's code under it; create, rename and delete files from there.
- **Problems, Run and Build:** schema mistakes and missing handlers appear without building. Run, build and stop from the
  toolbar, with the output in a panel.
- **User controls:** build your own controls and use them from the toolbox.

One thing to know: saving a form in the designer rewrites its `*.pui.json` in a standard layout, so comments written by
hand in that file are lost (Cheren warns you first).

## Build from source

Clone the two repositories side by side:

```powershell
git clone https://github.com/igYwix/Nelian.Forms
git clone https://github.com/igYwix/Cherens-IDE CherenIDE
dotnet run --project CherenIDE/src/Cheren
```

If Nelian.Forms is somewhere else, pass `-p:NelianFormsDir=<path>\`.

| Folder | |
|---|---|
| `src/Cheren` | The IDE: a Photino window, C# services (`Services/`) and a plain JavaScript front end (`wwwroot`, no build step) |
| `src/Cheren.Setup` | The installer and updater (Avalonia) |
| `tests` | C# and front-end tests |

```powershell
dotnet test tests/Cheren.Tests
node --test "tests/web/*.test.mjs"
```

## Third-party components

Monaco Editor, Photino.NET, Roslyn and Avalonia: see [NOTICE.md](NOTICE.md).

## License

[GNU General Public License v3.0](LICENSE). If you distribute a changed version of Cheren, its source must be available
under the same license. This does not affect the projects you make with Cheren: they are yours.
