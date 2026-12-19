$ErrorActionPreference = 'Stop'
$sshArgs = @(ConvertFrom-Json $env:LAB_GPU_SETUP_ARGS)
$Host.UI.RawUI.WindowTitle = 'Lab GPU - SSH setup'

try {
    Write-Host "SSH target: $env:LAB_GPU_SETUP_LABEL"
    $sshDir = Join-Path $env:USERPROFILE '.ssh'
    $key = Join-Path $sshDir 'id_ed25519'
    New-Item -ItemType Directory -Force -Path $sshDir | Out-Null

    if (!(Test-Path -LiteralPath $key)) {
        if (Test-Path -LiteralPath "$key.pub") {
            throw "The public key already exists but its private key is missing: $key"
        }
        Write-Host 'Creating an SSH key. You can choose a key passphrase.'
        & ssh-keygen -t ed25519 -f $key
        if ($LASTEXITCODE -ne 0) { throw 'SSH key creation failed.' }
    }
    if (!(Test-Path -LiteralPath "$key.pub")) {
        throw "Public key not found: $key.pub"
    }

    Write-Host 'Verify any first-time host fingerprint with your lab administrator.'
    Write-Host 'Enter your SSH password here if prompted.'
    $install = 'umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && key=$(tr -d ''\015'') && test -n \"$key\" && { grep -qxF -- \"$key\" ~/.ssh/authorized_keys || printf \"%s\n\" \"$key\" >> ~/.ssh/authorized_keys; }'
    Get-Content -LiteralPath "$key.pub" | & ssh -o StrictHostKeyChecking=ask -o BatchMode=no @sshArgs $install
    if ($LASTEXITCODE -ne 0) { throw "Key installation failed. Ask your administrator to install $key.pub if required." }

    & ssh -n -o StrictHostKeyChecking=yes -o BatchMode=yes @sshArgs true
    if ($LASTEXITCODE -ne 0) { throw 'Key login failed. If your key has a passphrase, unlock it with ssh-agent, then retry detection.' }
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
}
