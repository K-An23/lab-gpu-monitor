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
    if ($env:LAB_GPU_SETUP_WINDOWS -eq '1') {
        Write-Host 'Remote server: Windows OpenSSH'
        $remoteScript = @'
$ErrorActionPreference = 'Stop'
try {
    $key = [Console]::In.ReadLine()
    if ([string]::IsNullOrWhiteSpace($key)) { throw 'No public key received.' }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $isAdmin = $identity.Groups.Value -contains 'S-1-5-32-544'
    if ($isAdmin) {
        $path = Join-Path $env:ProgramData 'ssh\administrators_authorized_keys'
        if (!(Test-Path -LiteralPath $path)) {
            New-Item -ItemType File -Path $path | Out-Null
            & icacls.exe $path /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Host
            if ($LASTEXITCODE -ne 0) { throw 'Could not set permissions on administrators_authorized_keys.' }
        }
    } else {
        $directory = Join-Path $env:USERPROFILE '.ssh'
        New-Item -ItemType Directory -Force -Path $directory | Out-Null
        $path = Join-Path $directory 'authorized_keys'
    }

    if (!(Test-Path -LiteralPath $path) -or !(Get-Content -LiteralPath $path | Where-Object { $_ -ceq $key })) {
        [IO.File]::AppendAllText($path, "`r`n$key`r`n", [Text.Encoding]::ASCII)
    }
    Write-Host "Public key installed in $path"
    exit 0
} catch {
    Write-Host $_.Exception.Message
    exit 1
}
'@
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($remoteScript))
        $install = "powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded"
    } else {
        Write-Host 'Remote server: SSH with POSIX shell'
        $install = 'umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && key=$(tr -d ''\015'') && test -n \"$key\" && { grep -qxF -- \"$key\" ~/.ssh/authorized_keys || printf \"%s\n\" \"$key\" >> ~/.ssh/authorized_keys; }'
    }
    Get-Content -LiteralPath "$key.pub" | & ssh -o StrictHostKeyChecking=ask -o BatchMode=no @sshArgs $install
    if ($LASTEXITCODE -ne 0) { throw "Key installation failed. Ask your administrator to install $key.pub if required." }

    & ssh -n -o StrictHostKeyChecking=yes -o BatchMode=yes @sshArgs 'exit 0'
    if ($LASTEXITCODE -ne 0) { throw 'Key login failed. Check the remote authorized_keys file and permissions. If your key has a passphrase, unlock it with ssh-agent, then retry detection.' }
    Write-Host 'SSH key login verified.'
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
}
