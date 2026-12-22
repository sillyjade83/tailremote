#Requires -Version 7.0
# Check the signed setup and the two executables extracted from the final ZIP.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Setup,
    [Parameter(Mandatory)][string]$PortableRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint,
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$CertificateSha256
)
$ErrorActionPreference = 'Stop'
foreach ($path in $Setup, (Join-Path $PortableRoot 'TailRemoteTouch.exe'), (Join-Path $PortableRoot 'tailremote-touch.com')) {
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode') {
        throw "Missing or untrusted embedded signature on $path"
    }
    $certificate = $signature.SignerCertificate
    if ($certificate.Thumbprint -ne $Thumbprint -or
        $certificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256) -ne $CertificateSha256) {
        throw "Unexpected publisher certificate on $path"
    }
    if (!$signature.TimeStamperCertificate) { throw "Missing trusted timestamp on $path" }
}
