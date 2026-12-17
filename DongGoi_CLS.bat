@echo off
chcp 65001 >nul
title Dong goi tien ich Tom tat CLS
set "BAT_FILE=%~f0"
set "ROOT_DIR=%~dp0"
(
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = [System.IO.File]::ReadAllText($env:BAT_FILE, [System.Text.Encoding]::UTF8); $i = $c.IndexOf('#___PS_' + 'START___'); if ($i -lt 0) { Write-Host 'Loi: khong tim thay doan script PowerShell!' -ForegroundColor Red; exit 1 }; & ([scriptblock]::Create($c.Substring($i)))"
  echo.
  pause
  exit /b
)

#___PS_START___
$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding  = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

try {
    $rootDir = $env:ROOT_DIR.TrimEnd('\')
    $clsDir  = Join-Path $rootDir 'cls-auto'

    # Neu dat DongGoi_CLS.bat truc tiep ben trong thu muc cls-auto
    if (-not (Test-Path -LiteralPath (Join-Path $clsDir 'manifest.json'))) {
        if (Test-Path -LiteralPath (Join-Path $rootDir 'manifest.json')) {
            $clsDir  = $rootDir
            $rootDir = Split-Path -Parent $rootDir
        } else {
            throw "Khong tim thay 'cls-auto\manifest.json' tai: $rootDir"
        }
    }

    $manifestPath = Join-Path $clsDir 'manifest.json'
    $popupPath    = Join-Path $clsDir 'popup.html'
    $mainJsPath   = Join-Path $rootDir 'main.js'
    $indexPath    = Join-Path $rootDir 'index.html'
    $privacyPath  = Join-Path $rootDir 'privacy.html'
    $zipPath      = Join-Path $rootDir 'cls-auto.zip'
    $edgeZipPath  = Join-Path $rootDir 'cls-auto-edge.zip'
    $backupDir    = Join-Path $rootDir '_backup_cls'

    Write-Host '=====================================================' -ForegroundColor Cyan
    Write-Host '          DONG GOI TIEN ICH TOM TAT CLS              ' -ForegroundColor Cyan
    Write-Host '=====================================================' -ForegroundColor Cyan
    Write-Host "Thu muc nguon : $clsDir"
    Write-Host "Goi GitHub    : $zipPath"
    Write-Host "Goi Edge Store: $edgeZipPath"
    Write-Host ''

    # 1. Kiem tra cac tep cot loi trong cls-auto (bao gom Update.bat va lib\)
    $requiredFiles = @(
        'manifest.json',
        'background.js',
        'shared_cls.js',
        'his_xhr_hook.js',
        'his_watcher.js',
        'offscreen.html',
        'offscreen.js',
        'lib\pdf.min.js',
        'lib\pdf.worker.min.js',
        'popup.html',
        'bridge.js',
        'icon.png',
        'Update.bat'
    )

    $missing = @()
    foreach ($rel in $requiredFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $clsDir $rel))) {
            $missing += $rel
        }
    }

    if ($missing.Count -gt 0) {
        Write-Host '[CANH BAO] Thieu cac tep sau trong cls-auto:' -ForegroundColor Yellow
        foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Yellow }
        $ansMiss = Read-Host 'Van tiep tuc dong goi? (Y/N)'
        if ($ansMiss -notmatch '^[Yy]$') {
            Write-Host 'Da huy dong goi.' -ForegroundColor Yellow
            exit 0
        }
    }

    # 2. Kiem tra cu phap JSON & JS truoc khi dong goi
    Write-Host 'Dang kiem tra cu phap ma nguon...' -ForegroundColor Cyan
    $jsonFiles = Get-ChildItem -LiteralPath $clsDir -Recurse -File -Filter '*.json'
    foreach ($jf in $jsonFiles) {
        try {
            $null = ([System.IO.File]::ReadAllText($jf.FullName, $utf8NoBom)) | ConvertFrom-Json
        } catch {
            throw "Loi cu phap JSON tai '$($jf.Name)': $($_.Exception.Message)"
        }
    }

    $jsFiles = Get-ChildItem -LiteralPath $clsDir -Recurse -File -Filter '*.js' | Where-Object {
        $rel = $_.FullName.Substring($clsDir.Length).TrimStart('\')
        -not ($rel -match '(^|\\)(lib|_backup|node_modules)(\\|$)')
    }

    $nodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue
    foreach ($jsf in $jsFiles) {
        $rel = $jsf.FullName.Substring($clsDir.Length).TrimStart('\')
        $rawJs = [System.IO.File]::ReadAllText($jsf.FullName, $utf8NoBom)

        if ($rawJs.Contains('\vert{}')) {
            throw "Phat hien ky tu loi '\vert{}' trong '$rel'."
        }
        $topFnMatches = [regex]::Matches($rawJs, '(?m)^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(')
        $seenFn = @{}
        foreach ($fm in $topFnMatches) {
            $fnName = $fm.Groups[1].Value
            if ($seenFn.ContainsKey($fnName)) {
                throw "Phat hien khai bao trung ham '$fnName()' trong '$rel'."
            }
            $seenFn[$fnName] = $true
        }

        if ($nodeCmd) {
            $nodeErr = & $nodeCmd.Source --check $jsf.FullName 2>&1
            if ($LASTEXITCODE -ne 0) {
                throw "Loi cu phap JS tai '$rel':`r`n$($nodeErr -join "`r`n")"
            }
        }
    }

    if ($nodeCmd) {
        Write-Host "  [OK] Da kiem tra cu phap $($jsFiles.Count) tep JS bang Node.js" -ForegroundColor Green
    } else {
        Write-Host "  [OK] Da kiem tra JSON & trung ham ($($jsFiles.Count) tep JS)" -ForegroundColor DarkGray
    }
    Write-Host ''

    # 3. Doc va chon phien ban moi
    $manifestRaw = [System.IO.File]::ReadAllText($manifestPath, $utf8NoBom)
    $manifestObj = $manifestRaw | ConvertFrom-Json
    $oldVer = [string]$manifestObj.version
    if (-not $oldVer) { throw 'Khong doc duoc truong "version" trong manifest.json.' }

    $parts = $oldVer.Split('.')
    $suggestedVer = $oldVer
    $lastNum = 0
    if ([int]::TryParse($parts[$parts.Length - 1], [ref]$lastNum)) {
        $parts[$parts.Length - 1] = [string]($lastNum + 1)
        $suggestedVer = $parts -join '.'
    }

    Write-Host "Phien ban hien tai : $oldVer" -ForegroundColor Green
    $inputVer = (Read-Host "Nhap phien ban moi (Enter = giu $oldVer, go 'n' = $suggestedVer)").Trim()

    if ([string]::IsNullOrWhiteSpace($inputVer)) {
        $newVer = $oldVer
    } elseif ($inputVer -match '^[Nn]$') {
        $newVer = $suggestedVer
    } else {
        $newVer = $inputVer
    }

    if ($newVer -notmatch '^\d+(\.\d+){1,3}$') {
        throw "Phien ban '$newVer' khong hop le (can dang X.Y hoac X.Y.Z)."
    }

    if ([version]$newVer -lt [version]$oldVer) {
        Write-Host "[CANH BAO] Phien ban moi ($newVer) NHO HON hien tai ($oldVer)!" -ForegroundColor Red
        $ansDown = Read-Host 'Ban co chac chan muon ha cap? (Y/N)'
        if ($ansDown -notmatch '^[Yy]$') {
            Write-Host 'Da huy dong goi.' -ForegroundColor Yellow
            exit 0
        }
    }

    # 4. Dong bo phien ban & link chong cache (?v=...) vao manifest.json, popup.html, main.js, index.html
    $escOld = [regex]::Escape($oldVer)

    if ($newVer -ne $oldVer) {
        $newManifestRaw = [regex]::Replace(
            $manifestRaw,
            '("version"\s*:\s*")([^"]+)(")',
            { param($m) $m.Groups[1].Value + $newVer + $m.Groups[3].Value },
            1
        )
        $null = $newManifestRaw | ConvertFrom-Json
        [System.IO.File]::WriteAllText($manifestPath, $newManifestRaw, $utf8NoBom)
        $manifestRaw = $newManifestRaw
        $manifestObj = $manifestRaw | ConvertFrom-Json
        Write-Host "  [OK] Cap nhat manifest.json -> $newVer" -ForegroundColor Green

        if (Test-Path -LiteralPath $popupPath) {
            $popupRaw = [System.IO.File]::ReadAllText($popupPath, $utf8NoBom)
            $popupNew = [regex]::Replace($popupRaw, "(?<![0-9.])$escOld(?![0-9.])", $newVer)
            if ($popupNew -ne $popupRaw) {
                [System.IO.File]::WriteAllText($popupPath, $popupNew, $utf8NoBom)
                Write-Host "  [OK] Cap nhat popup.html -> $newVer" -ForegroundColor Green
            }
        }
    }

    function Update-WebFileVersion {
        param([string]$FilePath, [string]$OldV, [string]$NewV)
        if (-not (Test-Path -LiteralPath $FilePath)) { return }
        $raw = [System.IO.File]::ReadAllText($FilePath, $utf8NoBom)
        $out = $raw
        $esc = [regex]::Escape($OldV)

        $out = [regex]::Replace(
            $out,
            '(href\s*=\s*["''][^"'']*?cls-auto\.zip)(?:\?v=[0-9.]+)?',
            { param($m) $m.Groups[1].Value + '?v=' + $NewV },
            [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
        )
        $out = [regex]::Replace(
            $out,
            '(https?://[^\s"'']+?cls-auto\.zip)(?:\?v=[0-9.]+)?',
            { param($m) $m.Groups[1].Value + '?v=' + $NewV },
            [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
        )
        $out = [regex]::Replace(
            $out,
            '(cls-auto\.zip\?v=)([0-9.]+)',
            { param($m) $m.Groups[1].Value + $NewV },
            [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
        )

        if ($NewV -ne $OldV) {
            $lines = $out -split "`r?`n"
            for ($i = 0; $i -lt $lines.Length; $i++) {
                if ($lines[$i] -match "(?i)(version|ext_ver|cls-auto|\.zip|v$esc)") {
                    $lines[$i] = [regex]::Replace($lines[$i], "(?<![0-9.])$esc(?![0-9.])", $NewV)
                }
            }
            $out = $lines -join "`r`n"
        }

        if ($out -ne $raw) {
            [System.IO.File]::WriteAllText($FilePath, $out, $utf8NoBom)
            Write-Host "  [OK] Dong bo $(Split-Path -Leaf $FilePath) -> v$NewV (kem ?v=$NewV)" -ForegroundColor Green
        }
    }

    Update-WebFileVersion -FilePath $mainJsPath -OldV $oldVer -NewV $newVer
    Update-WebFileVersion -FilePath $indexPath  -OldV $oldVer -NewV $newVer

    # 5. Sao luu cls-auto.zip cu (neu co)
    if (Test-Path -LiteralPath $zipPath) {
        if (-not (Test-Path -LiteralPath $backupDir)) {
            $null = New-Item -ItemType Directory -Path $backupDir -Force
        }
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $bakFile = Join-Path $backupDir "cls-auto_v${oldVer}_${stamp}.zip"
        Copy-Item -LiteralPath $zipPath -Destination $bakFile -Force
        Write-Host "  [OK] Da sao luu ban cu: _backup_cls\$(Split-Path -Leaf $bakFile)" -ForegroundColor DarkGray
    }

    # 6. Quet toan bo tep trong cls-auto (giu lai Update.bat va thu muc lib\, bo rac)
    $skipExts   = @('.bak', '.tmp', '.log', '.zip', '.cmd', '.ps1')
    $skipNames  = @('thumbs.db', '.ds_store', 'desktop.ini', 'donggoi_cls.bat')
    $skipDirRe  = '(^|\\)(\.git|node_modules|_backup[^\\]*)(\\|$)'
    $skipNameRe = '(?i)(_backup|_old| - copy\b)'

    $allFiles = Get-ChildItem -LiteralPath $clsDir -Recurse -File | Where-Object {
        $rel = $_.FullName.Substring($clsDir.Length).TrimStart('\')
        $ext = $_.Extension.ToLowerInvariant()
        $nm  = $_.Name.ToLowerInvariant()
        (-not ($rel -match $skipDirRe)) -and
        (-not ($skipExts -contains $ext)) -and
        (-not ($skipNames -contains $nm)) -and
        (-not ($_.Name -match $skipNameRe))
    } | Sort-Object FullName

    if ($allFiles.Count -eq 0) {
        throw "Khong co tep nao hop le trong '$clsDir' de dong goi."
    }

    # 7. Ham nen ZIP dung chung
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    function Build-ExtensionZip {
        param(
            [string]$OutZipPath,
            [array]$Files,
            [bool]$WrapFolder = $false
        )
        if (Test-Path -LiteralPath $OutZipPath) {
            Remove-Item -LiteralPath $OutZipPath -Force
        }
        $zip = [System.IO.Compression.ZipFile]::Open($OutZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($f in $Files) {
                $rel = $f.FullName.Substring($clsDir.Length).TrimStart('\').Replace('\', '/')
                $entryName = if ($WrapFolder) { "cls-auto/$rel" } else { $rel }
                $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip,
                    $f.FullName,
                    $entryName,
                    [System.IO.Compression.CompressionLevel]::Optimal
                )
                Write-Host "  + $entryName" -ForegroundColor Gray
            }
        } finally {
            $zip.Dispose()
        }
    }

    # 7a. Nen cls-auto.zip (cho GitHub & Update.bat)
    Write-Host ''
    Write-Host "Dang nen $($allFiles.Count) tep vao cls-auto.zip..." -ForegroundColor Cyan
    Build-ExtensionZip -OutZipPath $zipPath -Files $allFiles -WrapFolder $false

    $zipSizeKB = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1KB, 1)
    Write-Host ''
    Write-Host "HOAN TAT cls-auto.zip (v$newVer - $($allFiles.Count) tep - $zipSizeKB KB)" -ForegroundColor Green

    # 7b. Tuy chon xuat rieng cls-auto-edge.zip (tu dong loai bo Update.bat & tep .bat)
    Write-Host ''
    $ansEdge = (Read-Host 'Xuat them cls-auto-edge.zip cho Microsoft Edge Add-ons? (Enter = Y, N = bo qua)').Trim()
    if ([string]::IsNullOrWhiteSpace($ansEdge) -or $ansEdge -match '^[Yy]$') {
        $edgeFiles = $allFiles | Where-Object { $_.Extension.ToLowerInvariant() -ne '.bat' }
        Write-Host "Dang nen $($edgeFiles.Count) tep vao cls-auto-edge.zip (da loai Update.bat)..." -ForegroundColor Cyan
        Build-ExtensionZip -OutZipPath $edgeZipPath -Files $edgeFiles -WrapFolder $false

        $edgeSizeKB = [math]::Round((Get-Item -LiteralPath $edgeZipPath).Length / 1KB, 1)
        Write-Host "HOAN TAT cls-auto-edge.zip (v$newVer - $($edgeFiles.Count) tep - $edgeSizeKB KB)" -ForegroundColor Green

        # Canh bao kiem duyet Edge Add-ons
        $hostPerms = @($manifestObj.host_permissions)
        if ($hostPerms -contains '<all_urls>') {
            Write-Host '[LUU Y EDGE STORE] manifest.json van dang de "<all_urls>" trong host_permissions.' -ForegroundColor Yellow
            Write-Host '  Nen thu hep ve 172.16.0.7, qtrungyb.github.io va firebase de duyet nhanh hon.' -ForegroundColor Yellow
        }
        $metaProbe = "$($manifestObj.name) $($manifestObj.description)"
        if ($metaProbe -match '(?i)\bchrome\b') {
            Write-Host '[LUU Y EDGE STORE] Ten hoac mo ta trong manifest.json co chu "Chrome" — nen bo truoc khi nop.' -ForegroundColor Yellow
        }
        if (-not (Test-Path -LiteralPath $privacyPath)) {
            Write-Host '[LUU Y EDGE STORE] Chua thay privacy.html o thu muc goc de dang lam Privacy Policy URL.' -ForegroundColor Yellow
        }
    }

    # 8. Tuy chon day len GitHub (day cls-auto, cls-auto.zip, main.js, index.html, privacy.html; KHONG day cls-auto-edge.zip)
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($gitCmd -and (Test-Path -LiteralPath (Join-Path $rootDir '.git'))) {
        Write-Host ''
        $ansGit = Read-Host 'Day ban cap nhat len GitHub luon khong? (Y/N)'
        if ($ansGit -match '^[Yy]$') {
            Push-Location -LiteralPath $rootDir
            try {
                $toStage = @('cls-auto')
                if (Test-Path -LiteralPath $mainJsPath)  { $toStage += 'main.js' }
                if (Test-Path -LiteralPath $indexPath)   { $toStage += 'index.html' }
                if (Test-Path -LiteralPath $privacyPath) { $toStage += 'privacy.html' }

                & git add -- @toStage
                & git add -f -- 'cls-auto.zip'

                $allStagedTargets = $toStage + @('cls-auto.zip')
                $status = & git status --porcelain -- @allStagedTargets
                if (-not $status) {
                    Write-Host 'Khong co thay doi moi de commit.' -ForegroundColor Yellow
                } else {
                    Write-Host 'Cac tep se duoc day len GitHub:' -ForegroundColor DarkGray
                    $status | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }

                    $defMsg = "Release CLS extension v$newVer"
                    $msg = (Read-Host "Nhap mo ta commit (Enter = '$defMsg')").Trim()
                    if (-not $msg) { $msg = $defMsg }

                    & git commit -m $msg
                    if ($LASTEXITCODE -ne 0) { throw 'git commit that bai.' }

                    & git push
                    if ($LASTEXITCODE -ne 0) { throw 'git push that bai.' }

                    Write-Host '[OK] Da day len GitHub thanh cong! Cho ~1 phut de GitHub Pages cap nhat.' -ForegroundColor Green
                }
            } finally {
                Pop-Location
            }
        }
    }
} catch {
    Write-Host ''
    Write-Host "[LOI] $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}