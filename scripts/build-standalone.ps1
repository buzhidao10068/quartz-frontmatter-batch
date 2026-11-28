# SPDX-License-Identifier: GPL-3.0-only
param([string]$PackagePath)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$work = Join-Path $root '.release'
[void][IO.Directory]::CreateDirectory($work)
if (!$PackagePath) {
    $PackagePath = Join-Path $work 'yamldotnet.16.3.0.nupkg'
    if (!(Test-Path -LiteralPath $PackagePath)) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing 'https://api.nuget.org/v3-flatcontainer/yamldotnet/16.3.0/yamldotnet.16.3.0.nupkg' -OutFile $PackagePath
    }
}
if ((Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash -ne 'E068BCC1243C46C8BFDFE2F27A026BFFF03CDE7C67D9F37C2CDD70BD24A9DFD4') {
    throw 'YamlDotNet package checksum mismatch.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dll = Join-Path $work 'YamlDotNet.dll'
$exe = Join-Path $work 'standalone.exe'
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $PackagePath).Path)
try {
    [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry('lib/net47/YamlDotNet.dll'), $dll, $true)
} finally { $zip.Dispose() }
$license = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'YamlDotNet.LICENSE.txt')).TrimEnd()
$projectLicense = [IO.File]::ReadAllText((Join-Path $root 'LICENSE')).TrimEnd("`r", "`n")
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
& $compiler /nologo /codepage:65001 /optimize+ /target:exe "/out:$exe" "/reference:$dll" "/resource:$dll,YamlDotNet.dll" /reference:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'standalone.cs') (Join-Path $PSScriptRoot 'standalone-frontmatter.cs')
if ($LASTEXITCODE -ne 0) { throw 'Standalone compilation failed.' }
$base64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($exe), [Base64FormattingOptions]::InsertLineBreaks)
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$') { throw 'Invalid package version.' }
$launcher = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'standalone-launcher.bat.in')).TrimEnd().Replace('@VERSION@', $version)
$license = ($license -split '\r?\n' | ForEach-Object { (':: ' + $_).TrimEnd() }) -join "`n"
$projectLicense = ($projectLicense -split '\r?\n' | ForEach-Object { if ($_.Length) { ':: ' + $_ } else { '::' } }) -join "`n"
# The license comments follow exit /b. The payload marker must remain last.
$text = ($launcher + "`n:: PROJECT LICENSE - GPL-3.0-only`n" + $projectLicense + "`n:: THIRD-PARTY LICENSE - YamlDotNet (MIT)`n" + $license + "`n:: PAYLOAD`n" + $base64 + "`n") -replace '\r?\n', "`r`n"
[IO.File]::WriteAllText((Join-Path $root 'frontmatter.bat'), $text, [Text.UTF8Encoding]::new($false))
