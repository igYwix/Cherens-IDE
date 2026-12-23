<#
  Builds Cheren for Windows and writes it into a checkout of the "updates" branch, the source of Cheren Setup
  and of Cheren's automatic updates.

    updates branch
      CherenSetup.exe            the installer people download
      win-x64/manifest.json      { version, platform, files: [ { path, sha1, size } ] }
      win-x64/files/...          every installed file (git stores an unchanged file once, so an update
                                 adds only what changed; Setup downloads only files whose SHA-1 differs)

  Usage (from the repository root, Nelian.Forms cloned next to it):
    git worktree add ../Cherens-IDE-updates updates      # once
    ./tools/publish-update.ps1 -Updates ../Cherens-IDE-updates [-Push]

  The version is <Version> in Directory.Build.props: raise it before publishing, installed copies compare it.
  updates.md needs a "## <version>" section: Cheren shows it as What's New after the update.
#>
param(
    [Parameter(Mandatory = $true)][string]$Updates,
    [string]$NelianForms,
    [switch]$Push
)

$ErrorActionPreference = 'Stop'
if (-not $NelianForms) { $NelianForms = Join-Path $PSScriptRoot '..\..\Nelian.Forms' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Updates = (Resolve-Path $Updates).Path
$NelianForms = (Resolve-Path $NelianForms).Path
$version = ([xml](Get-Content (Join-Path $root 'Directory.Build.props'))).Project.PropertyGroup.Version
if (-not $version) { throw 'No <Version> in Directory.Build.props' }
if (-not (Select-String -Path (Join-Path $root 'updates.md') -Pattern "^## $([regex]::Escape($version))\s*$" -Quiet)) {
    throw "updates.md has no '## $version' section (What's New)"
}
$out = Join-Path $root 'artifacts\publish'
$app = Join-Path $out 'app'

Write-Host "Cheren $version -> $Updates"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }

# Cheren (framework-dependent: the .NET 8 runtime comes with the SDK that Setup makes sure of)
dotnet publish (Join-Path $root 'src\Cheren\Cheren.csproj') -c Release -r win-x64 --self-contained false `
    -p:NelianFormsDir="$NelianForms\" -p:DebugType=none -o $app
if ($LASTEXITCODE) { throw 'publish Cheren failed' }

# Setup: one self-contained exe, kept in the install folder for updates
dotnet publish (Join-Path $root 'src\Cheren.Setup\Cheren.Setup.csproj') -c Release -r win-x64 -o (Join-Path $out 'setup')
if ($LASTEXITCODE) { throw 'publish Setup failed' }
Copy-Item (Join-Path $out 'setup\CherenSetup.exe') $app

# Nelian.Forms package beside Cheren ("feed"): New Project restores from it (the package is not on nuget.org)
dotnet pack (Join-Path $NelianForms 'src\Nelian.Forms\Nelian.Forms.csproj') -c Release -o (Join-Path $app 'feed')
if ($LASTEXITCODE) { throw 'pack Nelian.Forms failed' }

Get-ChildItem $app -Recurse -Include *.pdb | Remove-Item -Force

# manifest.json
$files = Get-ChildItem $app -Recurse -File | Sort-Object FullName | ForEach-Object {
    [ordered]@{
        path = $_.FullName.Substring($app.Length + 1).Replace('\', '/')
        sha1 = (Get-FileHash $_.FullName -Algorithm SHA1).Hash
        size = $_.Length
    }
}
$manifest = [ordered]@{ version = $version; platform = 'win-x64'; files = @($files) }

# into the updates checkout
$plat = Join-Path $Updates 'win-x64'
$dest = Join-Path $plat 'files'
New-Item -ItemType Directory -Force $dest | Out-Null
robocopy $app $dest /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }
$json = $manifest | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $plat 'manifest.json'), $json + "`n", (New-Object Text.UTF8Encoding $false))
Copy-Item (Join-Path $app 'CherenSetup.exe') (Join-Path $Updates 'CherenSetup.exe') -Force

Write-Host ("{0} files, {1:N1} MB" -f $files.Count, (($files | ForEach-Object { $_.size } | Measure-Object -Sum).Sum / 1MB))

if ($Push) {
    git -C $Updates add -A
    git -C $Updates commit -m "Cheren $version"
    if ($LASTEXITCODE) { throw 'commit failed (nothing changed?)' }
    git -C $Updates push origin updates
}
