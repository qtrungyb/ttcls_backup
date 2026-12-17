@echo off
chcp 65001 >nul
title Cap nhat tien ich Tom tat CLS
set "BAT_FILE=%~f0"
set "SCRIPT_DIR=%~dp0"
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

$zipUrlBase = 'https://qtrungyb.github.io/ttcls/cls-auto.zip'
$workDir    = Join-Path $env:TEMP ("cls_auto_upd_" + [Guid]::NewGuid().ToString('N'))

try {
    # 1. Xac dinh thu muc dich cls-auto
    $scriptDir = $env:SCRIPT_DIR.TrimEnd('\')
    if (Test-Path -LiteralPath (Join-Path $scriptDir 'manifest.json')) {
        $targetDir = $scriptDir
    } elseif (Test-Path -LiteralPath (Join-Path $scriptDir 'cls-auto\manifest.json')) {
        $targetDir = Join-Path $scriptDir 'cls-auto'
    } else {
        $targetDir = $scriptDir
    }

    Write-Host '=====================================================' -ForegroundColor Cyan
    Write-Host '         CAP NHAT TIEN ICH TOM TAT CLS               ' -ForegroundColor Cyan
    Write-Host '=====================================================' -ForegroundColor Cyan
    Write-Host "Thu muc cai dat : $targetDir"

    # 2. Kiem tra quyen ghi
    $probeFile = Join-Path $targetDir ('.cls_write_test_' + [Guid]::NewGuid().ToString('N'))
    try {
        [System.IO.File]::WriteAllText($probeFile, 'ok', $utf8NoBom)
        Remove-Item -LiteralPath $probeFile -Force
    } catch {
        throw "Khong co quyen ghi vao thu muc '$targetDir'. Hay chay voi quyen Administrator hoac chuyen thu muc ra ngoai o C:\Program Files."
    }

    # 3. Doc phien ban hien tai tren may
    $oldVer = ''
    $localManifest = Join-Path $targetDir 'manifest.json'
    if (Test-Path -LiteralPath $localManifest) {
        try {
            $oldObj = ([System.IO.File]::ReadAllText($localManifest, $utf8NoBom)) | ConvertFrom-Json
            $oldVer = [string]$oldObj.version
        } catch {}
    }
    if ($oldVer) {
        Write-Host "Phien ban hien tai : v$oldVer" -ForegroundColor Gray
    } else {
        Write-Host 'Phien ban hien tai : (chua cai dat / moi)' -ForegroundColor Gray
    }

    # 4. Tai cls-auto.zip chong cache GitHub Pages
    $null = New-Item -ItemType Directory -Path $workDir -Force
    $tmpZip      = Join-Path $workDir 'cls-auto.zip'
    $stageDir    = Join-Path $workDir 'extracted'
    $stamp       = Get-Date -Format 'yyyyMMddHHmmss'
    $downloadUrl = "${zipUrlBase}?t=${stamp}"

    Write-Host ''
    Write-Host 'Dang tai ban moi nhat tu GitHub...' -ForegroundColor Cyan

    $downloaded = $false
    $curlCmd = Get-Command 'curl.exe' -ErrorAction SilentlyContinue
    if ($curlCmd) {
        & $curlCmd.Source -f -L -sS --connect-timeout 15 --max-time 60 `
            -H 'Cache-Control: no-cache, no-store' `
            -H 'Pragma: no-cache' `
            -o $tmpZip $downloadUrl
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $tmpZip)) {
            $downloaded = $true
        }
    }

    if (-not $downloaded) {
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        } catch {}
        Invoke-WebRequest -Uri $downloadUrl -OutFile $tmpZip -UseBasicParsing -TimeoutSec 60 -Headers @{
            'Cache-Control' = 'no-cache, no-store'
            'Pragma'        = 'no-cache'
        }
        $downloaded = Test-Path -LiteralPath $tmpZip
    }

    if (-not $downloaded) {
        throw 'Khong tai duoc cls-auto.zip. Hay kiem tra ket noi mang.'
    }

    # Kiem tra tep ZIP hop le (chu ky PK & dung luong > 10 KB)
    $zipInfo = Get-Item -LiteralPath $tmpZip
    if ($zipInfo.Length -lt 10240) {
        throw "Tep tai ve qua nho ($($zipInfo.Length) bytes) — co the link tai dang loi."
    }
    $headBytes = New-Object byte[] 2
    $fs = [System.IO.File]::OpenRead($tmpZip)
    try { $null = $fs.Read($headBytes, 0, 2) } finally { $fs.Dispose() }
    if ($headBytes[0] -ne 0x50 -or $headBytes[1] -ne 0x4B) {
        throw 'Tep tai ve khong phai dinh dang ZIP hop le.'
    }

    # 5. Giai nen vao thu muc tam
    $null = New-Item -ItemType Directory -Path $stageDir -Force
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    try {
        [System.IO.Compression.ZipFile]::ExtractToDirectory($tmpZip, $stageDir)
    } catch {
        $tarCmd = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
        if ($tarCmd) {
            & $tarCmd.Source -xf $tmpZip -C $stageDir
            if ($LASTEXITCODE -ne 0) { throw 'Khong giai nen duoc cls-auto.zip.' }
        } else {
            throw "Loi giai nen ZIP: $($_.Exception.Message)"
        }
    }

    # Tu nhan dien goc goi (nam thang trong zip hay boc trong thu muc cls-auto/)
    if (Test-Path -LiteralPath (Join-Path $stageDir 'manifest.json')) {
        $srcDir = $stageDir
    } elseif (Test-Path -LiteralPath (Join-Path $stageDir 'cls-auto\manifest.json')) {
        $srcDir = Join-Path $stageDir 'cls-auto'
    } else {
        throw 'Goi tai ve khong chua manifest.json.'
    }

    # 6. Kiem tra du tep cot loi & so sanh phien ban
    $mustHave = @(
        'manifest.json',
        'background.js',
        'shared_cls.js',
        'his_xhr_hook.js',
        'his_watcher.js',
        'offscreen.html',
        'offscreen.js',
        'lib\pdf.min.js',
        'lib\pdf.worker.min.js'
    )
    $missing = @()
    foreach ($rel in $mustHave) {
        if (-not (Test-Path -LiteralPath (Join-Path $srcDir $rel))) {
            $missing += $rel
        }
    }
    if ($missing.Count -gt 0) {
        Write-Host '[LOI] Goi tai ve bi thieu tep quan trong:' -ForegroundColor Red
        foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Red }
        throw 'Huy cap nhat de bao ve ban hien tai tren may.'
    }

    $newManifestObj = ([System.IO.File]::ReadAllText((Join-Path $srcDir 'manifest.json'), $utf8NoBom)) | ConvertFrom-Json
    $newVer = [string]$newManifestObj.version
    Write-Host "Phien ban tren mang : v$newVer ($([math]::Round($zipInfo.Length / 1KB, 1)) KB)" -ForegroundColor Green

    if ($oldVer -and $newVer -and ($oldVer -match '^\d+(\.\d+){1,3}$') -and ($newVer -match '^\d+(\.\d+){1,3}$')) {
        if ([version]$newVer -lt [version]$oldVer) {
            Write-Host ''
            Write-Host "[CANH BAO] Ban tren mang (v$newVer) CU HON ban tren may (v$oldVer)!" -ForegroundColor Red
            $ansDown = Read-Host 'Ban co chac chan muon ghi de ha cap khong? (Y/N)'
            if ($ansDown -notmatch '^[Yy]$') {
                Write-Host 'Da giu nguyen phien ban hien tai.' -ForegroundColor Yellow
                exit 0
            }
        } elseif ([version]$newVer -eq [version]$oldVer) {
            Write-Host ''
            Write-Host "May ban da o phien ban moi nhat (v$newVer)." -ForegroundColor Yellow
            $ansSame = Read-Host 'Van muon tai va ghi de lai toan bo tep? (Y/N)'
            if ($ansSame -notmatch '^[Yy]$') {
                Write-Host 'Khong co thay doi nao duoc thuc hien.' -ForegroundColor Yellow
                exit 0
            }
        }
    }

    # 7. Sao luu nhanh ban cu ra %TEMP%\cls-auto-backup (khong de rac trong thu muc cls-auto)
    if ($oldVer) {
        $bakRoot = Join-Path $env:TEMP 'cls-auto-backup'
        $bakDir  = Join-Path $bakRoot ("v${oldVer}_${stamp}")
        $null = New-Item -ItemType Directory -Path $bakDir -Force
        $oldFiles = Get-ChildItem -LiteralPath $targetDir -Recurse -File | Where-Object {
            $rel = $_.FullName.Substring($targetDir.Length).TrimStart('\')
            -not ($rel -match '(^|\\)(_backup|\.git)(\\|$)')
        }
        foreach ($of in $oldFiles) {
            $rel = $of.FullName.Substring($targetDir.Length).TrimStart('\')
            $dst = Join-Path $bakDir $rel
            $dstParent = Split-Path -Parent $dst
            if (-not (Test-Path -LiteralPath $dstParent)) {
                $null = [System.IO.Directory]::CreateDirectory($dstParent)
            }
            Copy-Item -LiteralPath $of.FullName -Destination $dst -Force
        }
        Write-Host "Da sao luu ban cu tai: $bakDir" -ForegroundColor DarkGray
    }

    # 8. Chep de de quy toan bo tep (bao gom thu muc lib/ va cac tep moi)
    $newFiles = Get-ChildItem -LiteralPath $srcDir -Recurse -File | Sort-Object FullName
    $copiedCount = 0
    Write-Host ''
    Write-Host "Dang cap nhat $($newFiles.Count) tep..." -ForegroundColor Cyan

    foreach ($nf in $newFiles) {
        $rel = $nf.FullName.Substring($srcDir.Length).TrimStart('\')
        $dst = Join-Path $targetDir $rel
        $dstParent = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dstParent)) {
            $null = [System.IO.Directory]::CreateDirectory($dstParent)
        }
        Copy-Item -LiteralPath $nf.FullName -Destination $dst -Force
        $copiedCount++
        Write-Host "  + $rel" -ForegroundColor Gray
    }

    Write-Host ''
    Write-Host "CAP NHAT THANH CONG -> v$newVer ($copiedCount tep)!" -ForegroundColor Green
    Write-Host '-----------------------------------------------------' -ForegroundColor DarkGray
    Write-Host 'Buoc cuoi: Vao edge://extensions (hoac chrome://extensions),' -ForegroundColor Yellow
    Write-Host 'bam nut Tai lai (Refresh) o the "Tom tat CLS", roi nhan F5 tren tab HIS.' -ForegroundColor Yellow
} catch {
    Write-Host ''
    Write-Host "[LOI] $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    if (Test-Path -LiteralPath $workDir) {
        Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}