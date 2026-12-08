$ErrorActionPreference = "Stop"

$bridgeDir = Join-Path $PSScriptRoot "bridge"
if (!(Test-Path $bridgeDir)) {
    New-Item -ItemType Directory -Path $bridgeDir -Force | Out-Null
}

# Optionally copy SDK DLLs if local scs_plugin folder is present
$srcDir = Join-Path $PSScriptRoot "scs_plugin\release_v_1_12_1\Demo"
if (Test-Path $srcDir) {
    Copy-Item (Join-Path $srcDir "SCSSdkClient.dll") (Join-Path $bridgeDir "SCSSdkClient.dll") -Force -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $srcDir "Newtonsoft.Json.dll") (Join-Path $bridgeDir "Newtonsoft.Json.dll") -Force -ErrorAction SilentlyContinue
}

$csPath = Join-Path $bridgeDir "Program.cs"
$outExe = Join-Path $bridgeDir "scs_bridge.exe"
$sdkDll = Join-Path $bridgeDir "SCSSdkClient.dll"
$jsonDll = Join-Path $bridgeDir "Newtonsoft.Json.dll"

foreach ($required in @($csPath, $sdkDll, $jsonDll)) {
    if (!(Test-Path $required)) {
        Write-Error "Missing required build file: $required"
        exit 1
    }
}

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (!(Test-Path $csc)) {
    Write-Error "C# compiler not found at: $csc"
    exit 1
}

$cscArgs = @(
    "/target:exe",
    "/platform:anycpu",
    "/out:$outExe",
    "/reference:$sdkDll",
    "/reference:$jsonDll",
    "/reference:System.dll",
    "/reference:System.Core.dll",
    "/optimize+",
    "/nologo",
    $csPath
)

Write-Host "Compiling $csPath -> $outExe ..."
& $csc @cscArgs

if ($LASTEXITCODE -eq 0 -and (Test-Path $outExe)) {
    Write-Host "Success! Built $outExe"
} else {
    Write-Error "Compilation failed with exit code $LASTEXITCODE!"
    exit $LASTEXITCODE
}
