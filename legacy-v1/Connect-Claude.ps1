$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$config = Join-Path $PSScriptRoot '.env'
$secret = Read-Host 'Anthropic API key' -AsSecureString
try {
    $value = [Net.NetworkCredential]::new('', $secret).Password
    if ($value -cnotmatch '^sk-ant-[a-zA-Z0-9_-]{20,}$') { throw 'Invalid key format.' }
    $content = [IO.File]::ReadAllText($config)
    $pattern = '(?m)^ANTHROPIC_API_KEY=[^\r\n]*'
    if ([regex]::Matches($content, $pattern).Count -ne 1) { throw 'Expected one ANTHROPIC_API_KEY entry.' }
    $model = [regex]::Match($content, '(?m)^ANTHROPIC_MODEL=([a-zA-Z0-9._-]+)\r?$').Groups[1].Value
    if (!$model) { $model = 'claude-sonnet-4-6' }
    try {
        $null = Invoke-RestMethod -Uri "https://api.anthropic.com/v1/models/$model" -Headers @{'x-api-key'=$value;'anthropic-version'='2023-06-01'} -MaximumRedirection 0 -TimeoutSec 20 -Verbose:$false
    } catch { throw 'Could not verify access to the configured model. Check your key, model and connection. Nothing saved.' }
    [IO.File]::WriteAllText($config, ($content -replace $pattern, "ANTHROPIC_API_KEY=$value"), [Text.UTF8Encoding]::new($false))
} finally {
    $secret.Dispose()
    Remove-Variable value, content -ErrorAction SilentlyContinue
}
docker compose up -d --force-recreate --wait
if ($LASTEXITCODE -ne 0) { throw 'Key saved. Check Docker Desktop and restart Relay.' }
Write-Host 'Model access verified and Relay restarted. Caption generation uses paid API calls.'
