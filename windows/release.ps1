[CmdletBinding()]
param(
    [ValidateSet('x64')][string]$Architecture='x64',
    [string]$Version=(Get-Content -Raw "$PSScriptRoot/../VERSION").Trim(),
    [string]$Cache=(Join-Path $env:LOCALAPPDATA 'TailRemoteTouchBuild'),
    [string]$OutputDir=(Join-Path (Split-Path $PSScriptRoot -Parent) 'dist'),
    [string]$SignThumbprint=$env:SIGN_THUMBPRINT,
    [string]$SignTimestampServer=$(if ($env:SIGN_TIMESTAMP_SERVER) { $env:SIGN_TIMESTAMP_SERVER } else { 'http://timestamp.sectigo.com' }),
    [switch]$SkipBuild
)
$ErrorActionPreference='Stop'
$Version=$Version -replace '^[vV]', ''
$root=Split-Path $PSScriptRoot -Parent
if ($Version -ne (Get-Content -Raw "$root/VERSION").Trim()) {
    throw 'Version must match the repository VERSION. Use tools/release.ps1 to bump it.'
}

$signToolPath=$null
if ($SignThumbprint) {
    $cmd=Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) {
        $signToolPath=$cmd.Source
    } else {
        $sdkTool=Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\' } |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($sdkTool) { $signToolPath=$sdkTool.FullName }
    }
    if (-not $signToolPath) {
        throw "SignThumbprint was provided, but signtool.exe was not found in PATH or Windows 10 SDK."
    }
}

function Invoke-CodeSign([string]$FilePath) {
    if (-not $SignThumbprint) { return }
    Write-Host "Signing $FilePath..."
    & $signToolPath sign /v /as /fd sha256 /sha1 $SignThumbprint /tr $SignTimestampServer /td sha256 $FilePath
    if ($LASTEXITCODE -ne 0) {
        throw "signtool sign failed for $FilePath (exit $LASTEXITCODE)"
    }
    & $signToolPath verify /pa /all /v $FilePath
    if ($LASTEXITCODE -ne 0) {
        throw "signtool verify failed for $FilePath (exit $LASTEXITCODE)"
    }
}

if ($SkipBuild) {
    $out=Join-Path (Resolve-Path $Cache).Path "build-$Architecture\Release"
} else {
    $buildArgs=@{ Architecture=$Architecture; Version=$Version; Cache=$Cache }
    $out=(& "$PSScriptRoot/build.ps1" @buildArgs | Select-Object -Last 1)
}
$exePath=Join-Path $out 'TailRemoteTouch.exe'
if (!(Test-Path -LiteralPath $exePath)) {
    throw "Release binaries not found in $out"
}
$expectedVer=$Version
foreach ($file in 'TailRemoteTouch.exe','tailremote-touch.com','TailRemoteTouch.Setup.exe') {
    $info=(Get-Item -LiteralPath (Join-Path $out $file)).VersionInfo
    if ($info.ProductName -cne 'TailRemote Touch' -or $info.OriginalFilename -cne $file) {
        throw "Wrong Windows product or original filename for $file"
    }
    if ($info.CompanyName -cne 'TailRemote Touch contributors' -or
        $info.FileDescription -cnotlike 'TailRemote Touch*' -or
        $info.LegalCopyright -cne 'TailRemote Contributors (AGPL-3.0)') {
        throw "Wrong product attribution for $file"
    }
    $actualVer="$($info.FileMajorPart).$($info.FileMinorPart).$($info.FileBuildPart)"
    if ($actualVer -ne $expectedVer -or $info.FilePrivatePart -ne 0 -or $info.ProductVersion -ne $expectedVer) {
        throw "$file version mismatch. Expected $expectedVer, got $actualVer ($($info.ProductVersion))"
    }
}

New-Item -ItemType Directory -Force $OutputDir | Out-Null
$stage=Join-Path ([System.IO.Path]::GetTempPath()) ("TailRemoteTouch-stage-" + [System.Guid]::NewGuid().ToString('N'))
$bundle=Join-Path $stage 'TailRemoteTouch'
New-Item -ItemType Directory -Force $bundle | Out-Null
try {
    $required=@('TailRemoteTouch.exe','tailremote-touch.com')
    foreach($name in $required){
        $src=Join-Path $out $name
        if(!(Test-Path -LiteralPath $src)){ throw "Missing required release file: $src" }
        $dst=Join-Path $bundle $name
        Copy-Item -LiteralPath $src -Destination $dst -Force
        Invoke-CodeSign $dst
    }
    Copy-Item -LiteralPath (Join-Path $out 'Web') -Destination (Join-Path $bundle 'Web') -Recurse -Force
    $identity = Get-Content -Raw (Join-Path $bundle 'Web\version.json') | ConvertFrom-Json
    if ($identity.version -ne $expectedVer -or $identity.channel -ne 'custom-ui' -or !$identity.build) {
        throw 'Staged Web identity does not match the requested TailRemote Touch version.'
    }
    $stagedIcon180 = Join-Path $bundle 'Web\icon-180.png'
    if (Test-Path -LiteralPath $stagedIcon180) { Remove-Item -LiteralPath $stagedIcon180 -Force }
    $minifyScript = Join-Path $root 'scripts\minify-web.py'
    $pythonExe = $null
    $pythonArgs = @()
    foreach ($cand in @(
        @{ Name = 'py'; Args = @('-3') },
        @{ Name = 'python'; Args = @() },
        @{ Name = 'python3'; Args = @() }
    )) {
        $cmd = Get-Command $cand.Name -ErrorAction SilentlyContinue
        if (-not $cmd) { continue }
        try {
            & $cmd.Source @($cand.Args) -c "import sys; raise SystemExit(0 if sys.version_info[0] == 3 else 1)" 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                $pythonExe = $cmd.Source
                $pythonArgs = $cand.Args
                break
            }
        } catch {
            continue
        }
    }
    if (-not $pythonExe) {
        throw "A working Python 3 interpreter is required to minify Web assets and package Windows release artifacts."
    }
    if (Test-Path -LiteralPath $minifyScript) {
        & $pythonExe @pythonArgs $minifyScript (Join-Path $bundle 'Web')
        if ($LASTEXITCODE -ne 0) { throw 'Web asset minification failed' }
    }
    foreach($doc in @('LICENSE','THIRD_PARTY_LICENSES.md')){
        $src=Join-Path $out $doc
        Copy-Item -LiteralPath $src -Destination $bundle -Force
    }
    $zipPath=Join-Path (Resolve-Path $OutputDir).Path "TailRemoteTouch-$Version-windows-$Architecture.zip"
    if(Test-Path -LiteralPath $zipPath){ Remove-Item -LiteralPath $zipPath -Force }
    if ($pythonExe) {
        $zipScript = @'
import json, os, struct, sys, zipfile, zlib

root, dst = sys.argv[1], sys.argv[2]
base = os.path.dirname(root)
files = [
    (os.path.join(dp, fn), os.path.relpath(os.path.join(dp, fn), base).replace("\\", "/"))
    for dp, _, fs in os.walk(root)
    for fn in sorted(fs)
]

# Keep archive identity independent of checkout and staging timestamps.
files.sort(key=lambda pair: pair[1])
zopfli_raw = None
try:
    import zopfli.zlib as _zz
    zopfli_raw = lambda b: _zz.compress(b, numiterations=5)[2:-4]
except Exception:
    try:
        import zopfli.deflate as _zd
        zopfli_raw = lambda b: _zd.compress(b, numiterations=5)
    except Exception:
        zopfli_raw = None

if zopfli_raw is None:
    with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for full, arc in files:
            with open(full, "rb") as f:
                z.writestr(zipfile.ZipInfo(arc), f.read(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
else:
    entries = []
    with open(dst, "wb") as out:
        for full, arc in files:
            with open(full, "rb") as f:
                data = f.read()
            zi = zipfile.ZipInfo(arc)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.CRC = zlib.crc32(data) & 0xFFFFFFFF
            zi.file_size = len(data)
            comp = zopfli_raw(data)
            zi.compress_size = len(comp)
            zi.header_offset = out.tell()
            out.write(zi.FileHeader(zip64=False))
            out.write(comp)
            entries.append(zi)
        cd_offset = out.tell()
        for zi in entries:
            fname = zi.filename.encode("utf-8") if zi.flag_bits & 0x800 else zi.filename.encode("cp437")
            dt = zi.date_time
            dosdate = (dt[0] - 1980) << 9 | dt[1] << 5 | dt[2]
            dostime = dt[3] << 11 | dt[4] << 5 | (dt[5] // 2)
            out.write(struct.pack(
                "<4sHHHHHHIIIHHHHHII",
                b"PK\x01\x02", (zi.create_system << 8) | zi.create_version, zi.extract_version,
                zi.flag_bits, zi.compress_type, dostime, dosdate,
                zi.CRC, zi.compress_size, zi.file_size,
                len(fname), len(zi.extra), len(zi.comment),
                0, zi.internal_attr, zi.external_attr, zi.header_offset
            ))
            out.write(fname + zi.extra + zi.comment)
        cd_size = out.tell() - cd_offset
        out.write(struct.pack("<4sHHHHIIH", b"PK\x05\x06", 0, 0, len(entries), len(entries), cd_size, cd_offset, 0))

with zipfile.ZipFile(dst) as z:
    if sorted(z.namelist()) != sorted(name for _, name in files):
        raise RuntimeError("ZIP file list differs from staged files")
    for path, name in files:
        with open(path, "rb") as f:
            if z.read(name) != f.read():
                raise RuntimeError(f"Incorrect ZIP content: {name}")
    bad = z.testzip()
    if bad is not None:
        raise RuntimeError(f"ZIP integrity check failed on {bad}")
    web = "TailRemoteTouch/Web/"
    info = json.loads(z.read(web + "version.json"))
    key = info["build"].encode("ascii")
    index = z.read(web + "index.html")
    manifest = json.loads(z.read(web + "viewer.webmanifest"))
    if b"<title>TailRemote Touch</title>" not in index or any(
            manifest[k] != "TailRemote Touch" for k in ("name", "short_name")):
        raise RuntimeError("ZIP viewer identity mismatch")
    if b"GNU AFFERO GENERAL PUBLIC LICENSE" not in z.read("TailRemoteTouch/LICENSE"):
        raise RuntimeError("Missing AGPL license")
    notices = z.read("TailRemoteTouch/THIRD_PARTY_LICENSES.md")
    for notice in (b"Apache License", b"Xiph.Org", b"Alliance for Open Media"):
        if notice not in notices:
            raise RuntimeError(f"Missing third-party notice: {notice!r}")
    for resource in (b"/app.js?build=", b"/style.css?build="):
        if resource + key not in index:
            raise RuntimeError("ZIP contains an unversioned or mismatched viewer document")
    entry = z.read(web + "app.js")
    if key not in entry or b"/api/update/install" in entry:
        raise RuntimeError("ZIP contains a mismatched or legacy viewer")
    worker = z.read(web + "sw.js")
    if b"unregister" not in worker or worker != z.read(web + "service-worker.js"):
        raise RuntimeError("ZIP is missing the worker retirement scripts")
'@
        & $pythonExe @pythonArgs -c $zipScript $bundle $zipPath
        if ($LASTEXITCODE -ne 0) { throw "Failed to create ZIP archive at $zipPath" }
    } else {
        Compress-Archive -Path $bundle -DestinationPath $zipPath -CompressionLevel Optimal
    }
    Write-Output $zipPath

    $setupSrc=Join-Path $out 'TailRemoteTouch.Setup.exe'
    if(Test-Path -LiteralPath $setupSrc){
        $setupPath=Join-Path (Resolve-Path $OutputDir).Path "TailRemoteTouch-$Version-windows-$Architecture-setup.exe"
        $setupStage=Join-Path $stage 'setup.exe'
        Copy-Item -LiteralPath $setupSrc -Destination $setupStage -Force
        if (-not ('TailRemoteResEmbed' -as [type])) {
            Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TailRemoteResEmbed {
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr BeginUpdateResourceW(string pFileName, bool bDeleteExistingResources);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool UpdateResourceW(IntPtr hUpdate, IntPtr lpType, IntPtr lpName, ushort wLanguage, byte[] lpData, uint cbData);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool EndUpdateResourceW(IntPtr hUpdate, bool fDiscard);
}
"@
        }
        if (-not $pythonExe) {
            throw "Python is required to build and compress the setup.exe payload with BCJ x86 + LZMA1."
        }
        $lzmaPath=Join-Path $stage 'payload.trl1'
        $lzmaScript = @'
import hashlib, io, lzma, os, struct, sys, tarfile

bundle_dir, dst_path = sys.argv[1], sys.argv[2]
base_dir = os.path.dirname(bundle_dir)

files = []
for dp, _, fs in os.walk(bundle_dir):
    for fn in fs:
        full = os.path.join(dp, fn)
        arc = os.path.relpath(full, base_dir).replace("\\", "/")
        if len(arc.encode("utf-8")) >= 100:
            raise RuntimeError(f"Staged tar path exceeds ustar 99-byte limit: {arc!r}")
        ext = os.path.splitext(fn)[1].lower()
        is_pe = ext in (".exe", ".com", ".dll")
        files.append((0 if is_pe else 1, ext, arc, full))

files.sort(key=lambda item: (item[0], item[1], item[2]))

tar_buf = io.BytesIO()
with tarfile.open(fileobj=tar_buf, mode="w", format=tarfile.USTAR_FORMAT) as tf:
    for _, _, arc, full in files:
        with open(full, "rb") as f:
            data = f.read()
        ti = tarfile.TarInfo(name=arc)
        ti.size = len(data)
        ti.mode = 0o644
        ti.uid = 0
        ti.gid = 0
        ti.uname = ""
        ti.gname = ""
        ti.mtime = 0
        tf.addfile(ti, io.BytesIO(data))

raw = tar_buf.getvalue()
if not raw or len(raw) > 128 * 1024 * 1024:
    raise RuntimeError(f"Invalid payload.tar size: {len(raw)}")
raw_sha256 = hashlib.sha256(raw).hexdigest()

lc, lp, pb = 3, 0, 2
dict_size = 16 * 1024 * 1024
filters = [
    {"id": lzma.FILTER_X86},
    {"id": lzma.FILTER_LZMA1, "preset": 9 | lzma.PRESET_EXTREME, "lc": lc, "lp": lp, "pb": pb, "dict_size": dict_size},
]
comp = lzma.compress(raw, format=lzma.FORMAT_RAW, filters=filters)
decomp = lzma.decompress(comp, format=lzma.FORMAT_RAW, filters=filters)
if hashlib.sha256(decomp).hexdigest() != raw_sha256 or decomp != raw:
    raise RuntimeError("LZMA1+BCJ round-trip SHA-256 verification failed")

prop = lc + lp * 9 + pb * 45
header = struct.pack("<4sBIQ", b"TRL1", prop, dict_size, len(raw))
with open(dst_path, "wb") as f:
    f.write(header)
    f.write(comp)
'@
        & $pythonExe @pythonArgs -c $lzmaScript $bundle $lzmaPath
        if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $lzmaPath)) {
            throw "Failed to build and compress solid tar payload with BCJ x86 + LZMA1"
        }
        $payloadBytes=[System.IO.File]::ReadAllBytes($lzmaPath)
        $hUpd=[TailRemoteResEmbed]::BeginUpdateResourceW($setupStage, $false)
        if ($hUpd -eq [IntPtr]::Zero) {
            throw "BeginUpdateResourceW failed for $setupStage (err=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
        }
        $ok=[TailRemoteResEmbed]::UpdateResourceW($hUpd, [IntPtr]10, [IntPtr]201, 0, $payloadBytes, [uint32]$payloadBytes.Length)
        if (-not $ok) {
            [void][TailRemoteResEmbed]::EndUpdateResourceW($hUpd, $true)
            throw "UpdateResourceW failed for $setupStage (err=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
        }
        if (-not [TailRemoteResEmbed]::EndUpdateResourceW($hUpd, $false)) {
            throw "EndUpdateResourceW failed for $setupStage (err=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
        }
        Invoke-CodeSign $setupStage
        Move-Item -LiteralPath $setupStage -Destination $setupPath -Force
        Write-Output $setupPath
    }

    if (!$setupPath -or !(Test-Path -LiteralPath $setupPath)) { throw 'Missing setup package' }
    $metadata = @("$root/scripts/generate-latest-json.mjs", '--version', $Version, '--artifacts-dir', $OutputDir)
    & node @metadata
    if ($LASTEXITCODE) { throw 'Cannot generate test package metadata' }
    & node @metadata --verify
    if ($LASTEXITCODE) { throw 'Test package metadata verification failed' }

    $binBytes = (Get-Item -LiteralPath (Join-Path $bundle 'TailRemoteTouch.exe')).Length
    $webBytes = ((Get-ChildItem -LiteralPath (Join-Path $bundle 'Web') -File -Recurse | Measure-Object -Property Length -Sum).Sum)
    if ($null -eq $webBytes) { $webBytes = 0 }
    $installerBytes = if ($setupPath -and (Test-Path -LiteralPath $setupPath)) { (Get-Item -LiteralPath $setupPath).Length } else { 0 }
    Write-Host "Size ledger (Windows):"
    Write-Host ("  Binary:                {0} B ({1:F1} KB)" -f $binBytes, ($binBytes / 1000.0))
    Write-Host ("  Web assets:            {0} B ({1:F1} KB)" -f $webBytes, ($webBytes / 1000.0))
    Write-Host ("  Installer (setup.exe): {0} B ({1:F1} KB)" -f $installerBytes, ($installerBytes / 1000.0))
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
