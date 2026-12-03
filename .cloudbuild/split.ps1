param(
  [Parameter(Mandatory = $true)]
  [string]$FilePath,

  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$chunkSize = 921600
$archiveName = 'node-v22.23.5-linux-x64.tar.xz'
$source = Get-Item -LiteralPath $FilePath
if ($source.PSIsContainer) {
  throw "Input must be a file: $FilePath"
}
if ($source.Name -ne $archiveName) {
  throw "Input file must be named $archiveName"
}
if ($source.Length -le 0) {
  throw 'Input archive must not be empty'
}

$outputPath = [System.IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $outputPath) {
  $existing = Get-ChildItem -LiteralPath $outputPath -Force
  if ($existing.Count -gt 0) {
    throw "Output directory must be empty: $outputPath"
  }
} else {
  New-Item -ItemType Directory -Path $outputPath | Out-Null
}

$partRecords = [System.Collections.Generic.List[object]]::new()
$buffer = New-Object byte[] $chunkSize
$inputStream = [System.IO.File]::OpenRead($source.FullName)
$partNumber = 0
$totalBytes = 0L
try {
  while (($read = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
    $partNumber += 1
    $partName = '{0}.part{1:D6}' -f $archiveName, $partNumber
    $partPath = Join-Path $outputPath $partName
    $part = [System.IO.File]::Create($partPath)
    try {
      $part.Write($buffer, 0, $read)
    } finally {
      $part.Dispose()
    }
    $partHash = (Get-FileHash -LiteralPath $partPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $partRecords.Add([pscustomobject]@{
      name = $partName
      size = $read
      sha256 = $partHash
    })
    $totalBytes += $read
  }
} finally {
  $inputStream.Dispose()
}

if ($totalBytes -ne $source.Length) {
  throw "Read size changed while splitting: expected $($source.Length), received $totalBytes"
}
$manifest = [pscustomobject]@{
  archiveName = $archiveName
  chunkSizeBytes = $chunkSize
  totalBytes = $totalBytes
  totalParts = $partNumber
  sha256 = (Get-FileHash -LiteralPath $source.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  parts = @($partRecords)
}
$manifestPath = Join-Path $outputPath "$archiveName.manifest.json"
$encoding = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 5), $encoding)

Write-Output "Archive: $archiveName"
Write-Output "Original size: $totalBytes bytes"
Write-Output "Parts: $partNumber"
Write-Output "SHA-256: $($manifest.sha256)"
Write-Output "Manifest: $manifestPath"
