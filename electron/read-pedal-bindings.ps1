$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    Add-Type -AssemblyName System.Security
    $path = Join-Path $env:LOCALAPPDATA 'PedaleGERUI\programmation-boutons\auxiliaires.protected'
    if (-not [System.IO.File]::Exists($path)) { Write-Output '{"status":"absent"}'; exit 0 }
    $clear = [System.Security.Cryptography.ProtectedData]::Unprotect([System.IO.File]::ReadAllBytes($path), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    $book = [System.Text.Encoding]::UTF8.GetString($clear) | ConvertFrom-Json
    if ($book.Version -ne 1 -or $null -eq $book.Items -or $null -eq $book.ReservedKeys) { throw 'Invalid store' }
    # Only the trusted renderer receives this in memory. Never write a clear-text file.
    @{ status='present'; profileId=$book.Connection.ProfileId; entries=@($book.Items | ForEach-Object { @{ id=$_.Id; name=$_.Name; link=$_.Link; pedalKey=$_.FunctionKey } }) } | ConvertTo-Json -Depth 5 -Compress
} catch { Write-Output '{"status":"error"}' }
