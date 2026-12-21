param(
  [string]$NsipsDir = "",
  [string]$OutboxDir = "",
  [string]$SsdDir = "",
  [int]$Port = 8787,
  [int]$MaxFiles = 120,
  [switch]$PickFolder
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

if ($PickFolder) {
  Add-Type -AssemblyName System.Windows.Forms
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.Description = "レセコンが出力する NSIPS / SIPS1 フォルダを選択してください"
  if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    $NsipsDir = $dlg.SelectedPath
  }
}

if ([string]::IsNullOrWhiteSpace($NsipsDir)) {
  if ($env:NSIPS_DIR -and (Test-Path $env:NSIPS_DIR)) {
    $NsipsDir = $env:NSIPS_DIR
  } elseif (Test-Path "C:\SIPS1") {
    $NsipsDir = "C:\SIPS1"
  } elseif (Test-Path "C:\NSIPS") {
    $NsipsDir = "C:\NSIPS"
  } else {
    $NsipsDir = Join-Path $RootDir "nsips-sample"
  }
}

$NsipsDir = (Resolve-Path -LiteralPath $NsipsDir).ProviderPath
if ([string]::IsNullOrWhiteSpace($OutboxDir)) {
  $OutboxDir = if ($env:OUTBOX_DIR) { $env:OUTBOX_DIR } else { Join-Path $NsipsDir "OUTBOX" }
}
if ([string]::IsNullOrWhiteSpace($SsdDir) -and $env:SSD_DIR) {
  $SsdDir = $env:SSD_DIR
}
$DataDir = Join-Path $RootDir ".data"
$StateFile = Join-Path $DataDir "rx-state.json"
if (-not (Test-Path $DataDir)) {
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

$WorkflowState = @{}
if (Test-Path $StateFile) {
  try {
    $rawState = Get-Content -Path $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($prop in $rawState.PSObject.Properties) {
      $WorkflowState[$prop.Name] = $prop.Value
    }
  } catch {}
}

$script:FileCache = @{}
$script:TotalFiles = 0
$script:AutoCopyOnExport = $true
$script:LastClipboard = $null

function Save-WorkflowState {
  try {
    $json = $WorkflowState | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($StateFile, $json, [System.Text.UTF8Encoding]::new($false))
  } catch {}
}

function Set-WindowsClipboard([string]$text) {
  if ([string]::IsNullOrEmpty($text)) { return $false }
  $normalized = [regex]::Replace($text, "\r\n|\r|\n", "`r`n")
  for ($attempt = 0; $attempt -lt 3; $attempt++) {
    try {
      Set-Clipboard -Value $normalized -ErrorAction Stop
      return $true
    } catch {
      try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        [System.Windows.Forms.Clipboard]::SetText($normalized)
        return $true
      } catch {
        Start-Sleep -Milliseconds 60
      }
    }
  }
  return $false
}

function New-ClipboardMeta([string]$id, [string]$patientName, [string]$patientId, [string]$section, [string]$label, [string]$text) {
  $single = [regex]::Replace([string]$text, "\s+", " ").Trim()
  $preview = if ($single.Length -gt 90) { $single.Substring(0, 90) } else { $single }
  return [ordered]@{
    id          = [string]$id
    patientName = [string]$patientName
    patientId   = [string]$patientId
    section     = [string]$section
    label       = [string]$label
    copiedAt    = (Get-Date).ToUniversalTime().ToString("o")
    charCount   = ([string]$text).Length
    preview     = $preview
  }
}

function Read-JsonBody($req) {
  $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
  try {
    $bodyText = $reader.ReadToEnd()
  } finally {
    $reader.Close()
  }
  if ([string]::IsNullOrWhiteSpace($bodyText)) { return $null }
  return ($bodyText | ConvertFrom-Json)
}

function Get-LocalLanIps {
  $ips = @()
  try {
    $addrs = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName())
    foreach ($a in $addrs) {
      if ($a.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and -not [System.Net.IPAddress]::IsLoopback($a)) {
        $ips += $a.IPAddressToString
      }
    }
  } catch {}
  return $ips
}

function Decode-NsipsBytes([byte[]]$bytes) {
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3)
  }
  $utf8Strict = [System.Text.UTF8Encoding]::new($false, $true)
  try {
    return $utf8Strict.GetString($bytes)
  } catch {
    $sjis = [System.Text.Encoding]::GetEncoding(932)
    return $sjis.GetString($bytes)
  }
}

function Get-WatchDirs {
  $dirs = @()
  $sub = Join-Path $script:NsipsDir "DATA"
  if (Test-Path $sub -PathType Container) { $dirs += $sub }
  if (Test-Path $script:NsipsDir -PathType Container) { $dirs += $script:NsipsDir }
  return $dirs
}

function Read-NsipsFiles([int]$Limit = 120, [string]$DateFilter = "") {
  if ($Limit -lt 1) { $Limit = 1 }
  if ($Limit -gt 500) { $Limit = 500 }

  $allFiles = @()
  foreach ($dir in (Get-WatchDirs)) {
    $found = Get-ChildItem -Path $dir -File -ErrorAction SilentlyContinue | Where-Object {
      $_.Extension -match '^\.(txt|csv|dat|nsips)$' -and -not $_.Name.StartsWith('.') -and -not $_.Name.StartsWith('~$') -and $_.Name -ne 'active-port.txt' -and $_.Length -gt 0
    }
    if ($found) {
      $allFiles += $found
    }
  }

  $script:TotalFiles = $allFiles.Count
  if ($allFiles.Count -eq 0) {
    return @()
  }

  $sorted = $allFiles | Sort-Object -Property LastWriteTimeUtc -Descending

  $cleanDate = ([string]$DateFilter) -replace '[^\d]', ''
  if ($cleanDate.Length -eq 8) {
    $sorted = $sorted | Where-Object {
      ($_.Name -like "*$cleanDate*") -or ($_.LastWriteTime.ToString("yyyyMMdd") -eq $cleanDate)
    }
  }

  if ($script:FileCache.Count -gt 600) {
    $script:FileCache.Clear()
  }

  $results = @()
  $seenIds = @{}
  foreach ($f in $sorted) {
    $id = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
    if ($seenIds.ContainsKey($id)) { continue }
    $seenIds[$id] = $true

    $cacheKey = "$($f.FullName)|$($f.LastWriteTimeUtc.Ticks)|$($f.Length)"
    if ($script:FileCache.ContainsKey($cacheKey)) {
      $results += $script:FileCache[$cacheKey]
    } else {
      try {
        $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
        $text = Decode-NsipsBytes $bytes
        $entry = [ordered]@{
          id         = $id
          fileName   = $f.Name
          receivedAt = $f.LastWriteTimeUtc.ToString("o")
          text       = $text
        }
        $script:FileCache[$cacheKey] = $entry
        $results += $entry
      } catch {}
    }

    if ($results.Count -ge $Limit) { break }
  }

  return $results
}

function Send-Json($res, [int]$status, $obj) {
  $res.StatusCode = $status
  $res.ContentType = "application/json; charset=utf-8"
  $res.Headers["Access-Control-Allow-Origin"] = "*"
  $res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
  $res.Headers["Access-Control-Allow-Headers"] = "Content-Type"
  $res.Headers["Cache-Control"] = "no-store"
  $json = $obj | ConvertTo-Json -Depth 12 -Compress
  $buf = [System.Text.Encoding]::UTF8.GetBytes($json)
  $res.ContentLength64 = $buf.Length
  $res.OutputStream.Write($buf, 0, $buf.Length)
  $res.OutputStream.Close()
}

function Get-MimeType([string]$ext) {
  switch ($ext.ToLower()) {
    ".html" { return "text/html; charset=utf-8" }
    ".css"  { return "text/css; charset=utf-8" }
    ".js"   { return "application/javascript; charset=utf-8" }
    ".json" { return "application/json; charset=utf-8" }
    ".svg"  { return "image/svg+xml" }
    ".png"  { return "image/png" }
    ".jpg"  { return "image/jpeg" }
    default { return "application/octet-stream" }
  }
}

$tryPorts = @()
foreach ($cand in @($Port, ($Port + 1), ($Port + 2), 8787, 8788, 3000)) {
  if ($cand -gt 0 -and $cand -le 65535 -and -not ($tryPorts -contains $cand)) {
    $tryPorts += $cand
  }
}

$listener = $null
$boundPort = $null
$accessDenied = $false

foreach ($p in $tryPorts) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://+:$p/")
  try {
    $l.Start()
    $listener = $l
    $boundPort = $p
    break
  } catch {
    $msg = $_.Exception.Message
    $errCode = 0
    if ($_.Exception -is [System.Net.HttpListenerException]) {
      $errCode = $_.Exception.ErrorCode
    } elseif ($_.Exception.InnerException -is [System.Net.HttpListenerException]) {
      $errCode = $_.Exception.InnerException.ErrorCode
    }
    try { $l.Close() } catch {}

    if ($errCode -eq 5 -or $msg -match 'Access is denied|アクセスが拒否') {
      $accessDenied = $true
      break
    } elseif ($errCode -eq 32 -or $msg -match 'another process|別のプロセス|already exists|使用されて') {
      Write-Host "[!] ポート $p は別アプリが使用中のため、次のポートを試します..." -ForegroundColor Yellow
      continue
    } else {
      Write-Host "[!] ポート $p で起動できませんでした ($msg)。次のポートを試します..." -ForegroundColor Yellow
      continue
    }
  }
}

if ($null -eq $listener) {
  if ($accessDenied) {
    Write-Host ""
    Write-Host "[!] ポート $Port の待受権限が不足しています。" -ForegroundColor Yellow
    Write-Host "    iPad から LAN 接続するには、初回のみ以下のコマンドを" -ForegroundColor Yellow
    Write-Host "    『管理者として実行』したバッチ (setup-windows-lan.bat) で許可してください。" -ForegroundColor Yellow
    Write-Host "    フォールバックとして localhost のみで起動を試みます..." -ForegroundColor Cyan
  } else {
    Write-Host ""
    Write-Host "[!] LAN待受ポートの確保に失敗したため、localhost のみで起動を試みます..." -ForegroundColor Yellow
  }

  foreach ($p in $tryPorts) {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    try {
      $l.Start()
      $listener = $l
      $boundPort = $p
      break
    } catch {
      $msg = $_.Exception.Message
      try { $l.Close() } catch {}
      Write-Host "[!] localhost:$p も使用中です ($msg)。次のポートを試します..." -ForegroundColor Yellow
    }
  }
}

if ($null -eq $listener) {
  throw "利用可能なポートが見つかりませんでした。試行ポート: $($tryPorts -join ', ')"
}

$Port = $boundPort
try {
  [System.IO.File]::WriteAllText((Join-Path $DataDir "active-port.txt"), "$Port", [System.Text.Encoding]::ASCII)
} catch {}

$ips = Get-LocalLanIps
Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "  Lily iPad コネクト (Windows標準 PowerShell版)" -ForegroundColor Green
Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "  監視フォルダ   : $NsipsDir"
Write-Host "  対象ファイル数 : 直近最大 $MaxFiles 件ずつ読込"
Write-Host "  ローカルURL    : http://localhost:$Port"
Write-Host "  PC転記パレット : http://localhost:$Port/pc-paste.html" -ForegroundColor Cyan
foreach ($ip in $ips) {
  Write-Host "  iPad LAN URL   : http://${ip}:$Port" -ForegroundColor Green
}
Write-Host "  終了するには Ctrl+C を押してください"
Write-Host "====================================================" -ForegroundColor Cyan

$simCounter = 100

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $path = $req.Url.AbsolutePath

      if ($req.HttpMethod -eq "OPTIONS") {
        $res.StatusCode = 204
        $res.Headers["Access-Control-Allow-Origin"] = "*"
        $res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        $res.Headers["Access-Control-Allow-Headers"] = "Content-Type"
        $res.OutputStream.Close()
        continue
      }

      if ($path -eq "/api/health" -and $req.HttpMethod -eq "GET") {
        $files = Read-NsipsFiles -Limit $MaxFiles
        Send-Json $res 200 ([ordered]@{
          ok         = $true
          mode       = "live"
          sse        = $false
          pollMs     = 1500
          nsipsDir   = $NsipsDir
          outboxDir  = $OutboxDir
          ssdDir     = $SsdDir
          watchDirs  = @(Get-WatchDirs)
          count      = @($files).Count
          totalFiles         = $script:TotalFiles
          localIps           = @($ips)
          clipboardSupported = $true
          autoCopyOnExport   = $script:AutoCopyOnExport
          pastePaletteUrl    = "http://localhost:$Port/pc-paste.html"
          lastClipboard      = $script:LastClipboard
        })
        continue
      }

      if ($path -eq "/api/prescriptions" -and $req.HttpMethod -eq "GET") {
        $limitVal = $MaxFiles
        $rawLimit = $req.QueryString["limit"]
        if ($rawLimit) {
          $parsedLimit = 0
          if ([int]::TryParse($rawLimit, [ref]$parsedLimit)) {
            $limitVal = $parsedLimit
          }
        }
        $dateVal = [string]$req.QueryString["date"]
        $files = Read-NsipsFiles -Limit $limitVal -DateFilter $dateVal
        Send-Json $res 200 ([ordered]@{
          ok            = $true
          nsipsDir      = $NsipsDir
          outboxDir     = $OutboxDir
          ssdDir        = $SsdDir
          totalFiles    = $script:TotalFiles
          rawFiles         = @($files)
          workflowState    = $WorkflowState
          autoCopyOnExport = $script:AutoCopyOnExport
          lastClipboard    = $script:LastClipboard
        })
        continue
      }

      if ($path -match '^/api/prescriptions/([^/]+)/state$' -and $req.HttpMethod -eq "POST") {
        $id = [System.Uri]::UnescapeDataString($Matches[1])
        $bodyObj = Read-JsonBody $req
        $merged = [ordered]@{}
        if ($WorkflowState.ContainsKey($id) -and $null -ne $WorkflowState[$id]) {
          $existing = $WorkflowState[$id]
          if ($existing -is [System.Collections.IDictionary]) {
            foreach ($k in $existing.Keys) {
              $merged[[string]$k] = $existing[$k]
            }
          } elseif ($null -ne $existing.PSObject) {
            foreach ($prop in $existing.PSObject.Properties) {
              $merged[$prop.Name] = $prop.Value
            }
          }
        }
        if ($null -ne $bodyObj -and $null -ne $bodyObj.PSObject) {
          foreach ($prop in $bodyObj.PSObject.Properties) {
            $merged[$prop.Name] = $prop.Value
          }
        }
        $merged["updatedAt"] = (Get-Date).ToUniversalTime().ToString("o")
        $WorkflowState[$id] = $merged
        Save-WorkflowState
        Send-Json $res 200 ([ordered]@{ ok = $true; id = $id; workflow = $merged })
        continue
      }

      if ($path -eq "/api/clipboard" -and $req.HttpMethod -eq "GET") {
        Send-Json $res 200 ([ordered]@{
          ok                 = $true
          clipboardSupported = $true
          autoCopyOnExport   = $script:AutoCopyOnExport
          lastClipboard      = $script:LastClipboard
        })
        continue
      }

      if ($path -eq "/api/clipboard" -and $req.HttpMethod -eq "POST") {
        $bodyObj = Read-JsonBody $req
        $clipText = if ($null -ne $bodyObj -and $bodyObj.PSObject.Properties.Name -contains "text") { [string]$bodyObj.text } else { "" }
        if ([string]::IsNullOrWhiteSpace($clipText)) {
          Send-Json $res 400 ([ordered]@{ ok = $false; error = "コピーするテキストが空です" })
          continue
        }
        $copied = Set-WindowsClipboard $clipText
        $clipId = if ($bodyObj.PSObject.Properties.Name -contains "id") { [string]$bodyObj.id } else { "" }
        $clipPatientName = if ($bodyObj.PSObject.Properties.Name -contains "patientName") { [string]$bodyObj.patientName } else { "" }
        $clipPatientId = if ($bodyObj.PSObject.Properties.Name -contains "patientId") { [string]$bodyObj.patientId } else { "" }
        $clipSection = if ($bodyObj.PSObject.Properties.Name -contains "section" -and -not [string]::IsNullOrWhiteSpace([string]$bodyObj.section)) { [string]$bodyObj.section } else { "FULL" }
        $clipLabel = if ($bodyObj.PSObject.Properties.Name -contains "label" -and -not [string]::IsNullOrWhiteSpace([string]$bodyObj.label)) { [string]$bodyObj.label } else { "PCコピー" }
        $script:LastClipboard = New-ClipboardMeta $clipId $clipPatientName $clipPatientId $clipSection $clipLabel $clipText
        Send-Json $res 200 ([ordered]@{
          ok            = $true
          hostClipboard = $copied
          lastClipboard = $script:LastClipboard
        })
        continue
      }

      if ($path -eq "/api/export-yakureki" -and $req.HttpMethod -eq "POST") {
        $bodyObj = Read-JsonBody $req
        $safeId = ([string]$bodyObj.id) -replace '[^\w.-]', '_'
        if ([string]::IsNullOrWhiteSpace($safeId)) { $safeId = "rx_$(Get-Date -Format 'yyyyMMddHHmmss')" }

        $czkData = Join-Path $OutboxDir "JAHISCZK\DATA"
        $czkIdx = Join-Path $OutboxDir "JAHISCZK\INDEX"
        New-Item -ItemType Directory -Path $czkData -Force | Out-Null
        New-Item -ItemType Directory -Path $czkIdx -Force | Out-Null

        $sjis = [System.Text.Encoding]::GetEncoding(932)
        $czkPath = Join-Path $czkData "CZK_${safeId}.csv"
        $idxPath = Join-Path $czkIdx "IDX_CZK_${safeId}.csv"
        $txtPath = Join-Path $OutboxDir "SOAP_${safeId}.txt"

        if ($bodyObj.jahisCsv) {
          [System.IO.File]::WriteAllText($czkPath, [string]$bodyObj.jahisCsv, $sjis)
        }
        if ($bodyObj.indexLine) {
          [System.IO.File]::WriteAllText($idxPath, [string]$bodyObj.indexLine, $sjis)
        }
        if ($bodyObj.yakurekiText) {
          [System.IO.File]::WriteAllText($txtPath, [string]$bodyObj.yakurekiText, [System.Text.UTF8Encoding]::new($false))
        }

        $written = @($czkPath, $txtPath)
        if (-not [string]::IsNullOrWhiteSpace($SsdDir)) {
          $ym = Get-Date -Format "yyyy-MM"
          $ssdMonth = Join-Path $SsdDir $ym
          New-Item -ItemType Directory -Path $ssdMonth -Force | Out-Null
          $ssdCsv = Join-Path $ssdMonth "CZK_${safeId}.csv"
          $ssdTxt = Join-Path $ssdMonth "SOAP_${safeId}.txt"
          if ($bodyObj.jahisCsv) { [System.IO.File]::WriteAllText($ssdCsv, [string]$bodyObj.jahisCsv, $sjis) }
          if ($bodyObj.yakurekiText) { [System.IO.File]::WriteAllText($ssdTxt, [string]$bodyObj.yakurekiText, [System.Text.UTF8Encoding]::new($false)) }
          $written += @($ssdCsv, $ssdTxt)
        }

        $soapToCopy = ""
        if ($null -ne $bodyObj) {
          if ($bodyObj.PSObject.Properties.Name -contains "soapText" -and -not [string]::IsNullOrWhiteSpace([string]$bodyObj.soapText)) {
            $soapToCopy = [string]$bodyObj.soapText
          } elseif ($bodyObj.PSObject.Properties.Name -contains "workflow" -and $null -ne $bodyObj.workflow -and $bodyObj.workflow.PSObject.Properties.Name -contains "soapText" -and -not [string]::IsNullOrWhiteSpace([string]$bodyObj.workflow.soapText)) {
            $soapToCopy = [string]$bodyObj.workflow.soapText
          } elseif ($bodyObj.PSObject.Properties.Name -contains "yakurekiText" -and -not [string]::IsNullOrWhiteSpace([string]$bodyObj.yakurekiText)) {
            $soapToCopy = [string]$bodyObj.yakurekiText
          }
        }
        $shouldCopy = $script:AutoCopyOnExport
        if ($null -ne $bodyObj -and $bodyObj.PSObject.Properties.Name -contains "copyToPcClipboard" -and $null -ne $bodyObj.copyToPcClipboard) {
          $shouldCopy = [bool]$bodyObj.copyToPcClipboard
        }
        $copiedToPc = $false
        if ($shouldCopy -and -not [string]::IsNullOrWhiteSpace($soapToCopy)) {
          $copiedToPc = Set-WindowsClipboard $soapToCopy
          $pName = ""
          $pId = ""
          if ($null -ne $bodyObj -and $bodyObj.PSObject.Properties.Name -contains "prescription" -and $null -ne $bodyObj.prescription -and $bodyObj.prescription.PSObject.Properties.Name -contains "patient" -and $null -ne $bodyObj.prescription.patient) {
            if ($bodyObj.prescription.patient.PSObject.Properties.Name -contains "name") { $pName = [string]$bodyObj.prescription.patient.name }
            if ($bodyObj.prescription.patient.PSObject.Properties.Name -contains "id") { $pId = [string]$bodyObj.prescription.patient.id }
          }
          $script:LastClipboard = New-ClipboardMeta $safeId $pName $pId "FULL" "iPad自動同期(全文)" $soapToCopy
        }

        Send-Json $res 200 ([ordered]@{
          ok            = $true
          outboxDir     = $OutboxDir
          ssdDir        = $SsdDir
          files         = $written
          copiedToPc    = $copiedToPc
          lastClipboard = $script:LastClipboard
        })
        continue
      }

      if ($path -eq "/api/simulate" -and $req.HttpMethod -eq "POST") {
        $simCounter++
        $now = Get-Date
        $ymd = $now.ToString("yyyyMMdd")
        $hm = $now.ToString("HHmm")
        $targetDir = Join-Path $NsipsDir "DATA"
        if (-not (Test-Path $targetDir)) { $targetDir = $NsipsDir }
        $fname = "${ymd}${hm}_${simCounter}.txt"
        $lines = @(
          "NSIPS1,1,$ymd,$hm",
          "1,00009$simCounter,伊藤 美和 (テスト),イトウ ミワ,2,19780514",
          "2,$simCounter,$ymd,$hm,さくら循環器内科,1310001,小林 誠,循環器内科",
          "3,1,内服,1日2回朝夕食後,14,日分",
          "4,1,1,622219701,エリキュース錠5mg,2,錠",
          "3,2,内服,1日1回朝食後,14,日分",
          "4,2,1,622051201,アムロジピンOD錠5mg,1,錠"
        )
        $sjis = [System.Text.Encoding]::GetEncoding(932)
        [System.IO.File]::WriteAllText((Join-Path $targetDir $fname), ($lines -join "`r`n") + "`r`n", $sjis)
        Send-Json $res 200 ([ordered]@{ ok = $true; fileName = $fname })
        continue
      }

      if ($path -eq "/api/config" -and $req.HttpMethod -eq "POST") {
        $bodyObj = Read-JsonBody $req
        if ($bodyObj.nsipsDir) {
          if (-not (Test-Path $bodyObj.nsipsDir -PathType Container)) {
            Send-Json $res 400 ([ordered]@{ ok = $false; error = "指定フォルダが見つかりません" })
            continue
          }
          $NsipsDir = (Resolve-Path -LiteralPath $bodyObj.nsipsDir).ProviderPath
          $script:FileCache.Clear()
        }
        if ($bodyObj.outboxDir) {
          $OutboxDir = [string]$bodyObj.outboxDir
          New-Item -ItemType Directory -Path $OutboxDir -Force | Out-Null
        }
        if ($null -ne $bodyObj.ssdDir) {
          $SsdDir = [string]$bodyObj.ssdDir
          if (-not [string]::IsNullOrWhiteSpace($SsdDir)) {
            New-Item -ItemType Directory -Path $SsdDir -Force | Out-Null
          }
        }
        if ($null -ne $bodyObj -and $bodyObj.PSObject.Properties.Name -contains "autoCopyOnExport" -and $null -ne $bodyObj.autoCopyOnExport) {
          $script:AutoCopyOnExport = [bool]$bodyObj.autoCopyOnExport
        }
        $files = Read-NsipsFiles -Limit $MaxFiles
        Send-Json $res 200 ([ordered]@{
          ok               = $true
          nsipsDir         = $NsipsDir
          outboxDir        = $OutboxDir
          ssdDir           = $SsdDir
          count            = @($files).Count
          totalFiles       = $script:TotalFiles
          autoCopyOnExport = $script:AutoCopyOnExport
        })
        continue
      }

      # Static file handler
      $rel = if ($path -eq "/") { "index.html" } else { $path.TrimStart('/') -replace '/', '\' }
      $full = [System.IO.Path]::GetFullPath((Join-Path $RootDir $rel))
      if (-not $full.StartsWith($RootDir) -or -not (Test-Path $full -PathType Leaf)) {
        $res.StatusCode = 404
        $res.OutputStream.Close()
        continue
      }

      $ext = [System.IO.Path]::GetExtension($full)
      $res.StatusCode = 200
      $res.ContentType = Get-MimeType $ext
      $res.Headers["Cache-Control"] = "no-cache"
      $bytes = [System.IO.File]::ReadAllBytes($full)
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
      $res.OutputStream.Close()
    } catch {
      Write-Host "[ERR] $($_.Exception.Message)" -ForegroundColor Red
      try {
        $res.StatusCode = 500
        $res.OutputStream.Close()
      } catch {}
    }
  }
} finally {
  $listener.Stop()
}
