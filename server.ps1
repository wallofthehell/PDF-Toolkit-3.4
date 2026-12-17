# ════════════════════════════════════════════════════════════
#  실행 중인 서버가 이 파일과 같은 버전인지 확인하는 표식.
#  PowerShell은 시작 시점에 스크립트를 읽으므로, 파일을 고쳐도
#  이미 돌고 있는 프로세스는 예전 코드를 계속 쓴다.
#  브라우저에서 http://localhost:8080/api/status 를 열어
#  아래 값과 같은지 보면 재시작 여부를 바로 알 수 있다.
# ════════════════════════════════════════════════════════════
$SERVER_VERSION = "6.0-2026-12-09-local-ocr-multiscale"

# Windows PowerShell 5.1은 System.Net.Http 어셈블리를 기본 로드하지 않는다.
# 이 줄이 없으면 OCR 프록시의 [System.Net.Http.HttpClient]::new() 가
# "Unable to find type" 예외를 던지고 catch에 걸려 502로 변환된다.
Add-Type -AssemblyName System.Net.Http

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:8080/")

try {
    $listener.Start()
} catch {
    # Start() 실패는 포트 점유뿐 아니라 권한 거부일 수도 있다. 원인을 그대로 보여준다.
    Write-Host "[Error] Could not bind http://localhost:8080/ — $($_.Exception.Message)"
    Write-Host "[Hint] 이미 다른 서버가 8080을 쓰고 있을 수 있습니다. 확인: netstat -ano | findstr :8080"
    exit 0
}

Write-Host "Server running at http://localhost:8080/ (Hidden mode with Watchdog)"
Write-Host "[Version] $SERVER_VERSION"
Write-Host "Press Ctrl+C to stop"

$root = $PSScriptRoot
. (Join-Path $root "doc_converter.ps1")
. (Join-Path $root "local_ocr.ps1")

# 1. Custom URL Protocol (pdftoolkit://) 자동 레지스트리 등록
try {
    $vbsPath = Join-Path $root "run_hidden_server.vbs"
    $regKey = "HKCU:\Software\Classes\pdftoolkit"
    if (-not (Test-Path $regKey)) { New-Item -Path $regKey -Force -ErrorAction SilentlyContinue | Out-Null }
    Set-ItemProperty -Path $regKey -Name "(Default)" -Value "URL:PDF Toolkit Protocol" -ErrorAction SilentlyContinue | Out-Null
    Set-ItemProperty -Path $regKey -Name "URL Protocol" -Value "" -ErrorAction SilentlyContinue | Out-Null
    
    $regCmd = "$regKey\shell\open\command"
    if (-not (Test-Path $regCmd)) { New-Item -Path $regCmd -Force -ErrorAction SilentlyContinue | Out-Null }
    $execVal = "`"C:\Windows\System32\wscript.exe`" `"//B`" `"$vbsPath`" `"%1`""
    Set-ItemProperty -Path $regCmd -Name "(Default)" -Value $execVal -ErrorAction SilentlyContinue | Out-Null
    Write-Host "[Success] Registered URL Protocol: pdftoolkit://"
} catch {
    Write-Host "[Warning] Could not register URL protocol: $_"
}

# 2. 탐색기 맞춤형 아이콘 (폴더 아이콘 및 전용 실행 바로가기) 설정
try {
    $icoPath = Join-Path $root "favicon.ico"
    $iniPath = Join-Path $root "desktop.ini"
    
    # 폴더 시스템 속성 부여 (desktop.ini 아이콘 반영)
    if (Test-Path $iniPath) {
        attrib.exe +s $root
        attrib.exe +h +s $iniPath
    }

    # 탐색기 전용 멋진 아이콘이 입혀진 바로가기(.lnk) 파일 자동 생성
    $lnkPath = Join-Path $root "PDF Toolkit v6.0 (아이콘 실행).lnk"
    $WshShell = New-Object -ComObject WScript.Shell
    $shortcut = $WshShell.CreateShortcut($lnkPath)
    $shortcut.TargetPath = "C:\Windows\System32\wscript.exe"
    $shortcut.Arguments = "`"//B`" `"$vbsPath`""
    if (Test-Path $icoPath) {
        $shortcut.IconLocation = "$icoPath, 0"
    }
    $shortcut.Description = "PDF Toolkit v6.0 - 숨김 모드 브라우저 실행"
    $shortcut.WorkingDirectory = $root
    $shortcut.Save()
    Write-Host "[Success] Configured Explorer folder icon and application shortcut."
} catch {
    Write-Host "[Warning] Could not create Explorer shortcut: $_"
}

$mimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".svg"  = "image/svg+xml"
    ".ico"  = "image/x-icon"
}

$lastActivityTime = Get-Date

while ($listener.IsListening) {
    # 5분(300초) 비활성화 시 자동 종료를 위한 비동기 대기 루프
    $asyncResult = $listener.BeginGetContext($null, $null)
    while (-not $asyncResult.AsyncWaitHandle.WaitOne(1000)) {
        $elapsed = ((Get-Date) - $lastActivityTime).TotalSeconds
        if ($elapsed -ge 300) {
            Write-Host "[Watchdog] 5 minutes of inactivity elapsed. Auto-terminating server."
            $listener.Stop()
            exit 0
        }
    }

    try {
        $context = $listener.EndGetContext($asyncResult)
    } catch {
        break
    }

    $request = $context.Request
    $response = $context.Response
    $path = $request.Url.LocalPath

    if ($request.HttpMethod -eq 'OPTIONS') {
        $response.AddHeader("Access-Control-Allow-Origin", "*")
        $response.AddHeader("Access-Control-Allow-Headers", "*")
        $response.AddHeader("Access-Control-Expose-Headers", "X-Convert-Engine")
        $response.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        $response.StatusCode = 204
        $response.Close()
        continue
    }

    # 상태 조회 (타이머 리셋하지 않음)
    if ($path -eq "/api/status") {
        $response.ContentType = "application/json"
        $response.AddHeader("Access-Control-Allow-Origin", "*")
        $rem = [math]::max(0, 300 - [int]((Get-Date) - $lastActivityTime).TotalSeconds)
        # version 은 실행 중인 프로세스가 어느 버전의 스크립트로 시작됐는지 알려준다
        $statusJson = @{
            status = 'online'
            remainingSeconds = $rem
            version = $SERVER_VERSION
            localOcr = (Get-LocalOcrInfo)
        } | ConvertTo-Json -Depth 4 -Compress
        $msg = [System.Text.Encoding]::UTF8.GetBytes($statusJson)
        try {
            $response.OutputStream.Write($msg, 0, $msg.Length)
            $response.Close()
        } catch {}
        continue
    }

    # 활동 유지 신호 (타이머 리셋)
    if ($path -eq "/api/keep-alive") {
        $lastActivityTime = Get-Date
        $response.ContentType = "application/json"
        $response.AddHeader("Access-Control-Allow-Origin", "*")
        $msg = [System.Text.Encoding]::UTF8.GetBytes("`{" + "`"status`":`"refreshed`"" + "`}")
        $response.OutputStream.Write($msg, 0, $msg.Length)
        $response.Close()
        continue
    }

    # 서버 종료 요청 (다른 탭으로 이동 시 혹은 수동 종료 시)
    if ($path -eq "/api/shutdown") {
        Write-Host "[Command] Shutdown received from frontend."
        $response.ContentType = "application/json"
        $response.AddHeader("Access-Control-Allow-Origin", "*")
        $msg = [System.Text.Encoding]::UTF8.GetBytes("`{" + "`"status`":`"shutting_down`"" + "`}")
        $response.OutputStream.Write($msg, 0, $msg.Length)
        $response.Close()
        Start-Sleep -Milliseconds 200
        $listener.Stop()
        exit 0
    }

    # 다중 문서(HWP/HWPX, XLSX/XLS/CELL, MD, TXT, HTML) -> 인쇄형 PDF 변환 요청
    if (($path -eq "/api/convert-doc" -or $path -eq "/api/convert-hwp") -and $request.HttpMethod -eq 'POST') {
        $lastActivityTime = Get-Date
        $fileNameHeader = $request.Headers["X-File-Name"]
        $decodedName = if ($fileNameHeader) { [System.Uri]::UnescapeDataString($fileNameHeader) } else { "document.hwp" }
        $ext = [System.IO.Path]::GetExtension($decodedName).ToLowerInvariant()
        if (-not $ext) { $ext = ".hwp" }

        $forceSingleHeader = $request.Headers["X-Force-Single-Page"]
        $forceSinglePage = ($forceSingleHeader -ne "0")

        $baseTemp = [System.IO.Path]::GetTempFileName()
        Remove-Item $baseTemp -Force -ErrorAction SilentlyContinue

        $tempInput = $baseTemp -replace '\.tmp$', $ext
        $tempPdf = $baseTemp -replace '\.tmp$', '.pdf'

        try {
            $stream = $request.InputStream
            $fileStream = [System.IO.File]::Create($tempInput)
            try {
                $stream.CopyTo($fileStream)
            } finally {
                $fileStream.Close()
            }

            Write-Host "[DocConvert] Converting '$decodedName' ($ext, force1up=$forceSinglePage) -> PDF..."
            $convRes = $null
            if ($ext -eq ".hwp" -or $ext -eq ".hwpx") {
                $convRes = Convert-HwpToPdf -InputPath $tempInput -PdfPath $tempPdf -RootDir $root -ForceSinglePage $forceSinglePage
            } elseif ($ext -eq ".xlsx" -or $ext -eq ".xls" -or $ext -eq ".cell") {
                $convRes = Convert-SpreadsheetToPdf -InputPath $tempInput -PdfPath $tempPdf -Extension $ext
            } elseif ($ext -eq ".md" -or $ext -eq ".markdown") {
                $convRes = Convert-MarkdownToPdf -InputPath $tempInput -PdfPath $tempPdf -Title $decodedName
            } elseif ($ext -eq ".txt") {
                $convRes = Convert-TxtToPdf -InputPath $tempInput -PdfPath $tempPdf -Title $decodedName
            } elseif ($ext -eq ".html" -or $ext -eq ".htm") {
                $convRes = Convert-HtmlToPdf -InputPath $tempInput -PdfPath $tempPdf
            } else {
                $response.StatusCode = 400
                $response.AddHeader("Access-Control-Allow-Origin", "*")
                $response.ContentType = "text/plain; charset=utf-8"
                $badMsg = [System.Text.Encoding]::UTF8.GetBytes("지원되지 않는 변환 형식입니다: $ext")
                $response.OutputStream.Write($badMsg, 0, $badMsg.Length)
                continue
            }

            if (Test-Path $tempPdf) {
                $engineName = if ($convRes -and $convRes.Engine) { [string]$convRes.Engine } else { "unknown" }
                $response.ContentType = "application/pdf"
                $response.AddHeader("Access-Control-Allow-Origin", "*")
                $response.AddHeader("Access-Control-Expose-Headers", "X-Convert-Engine")
                $response.AddHeader("X-Convert-Engine", $engineName)
                $bytes = [System.IO.File]::ReadAllBytes($tempPdf)
                $response.ContentLength64 = $bytes.Length
                try {
                    $response.OutputStream.Write($bytes, 0, $bytes.Length)
                    Write-Host "[DocConvert] Success ($engineName, $($bytes.Length) bytes)"
                } catch {
                    Write-Host "[DocConvert] Client aborted before PDF write completed."
                }
            } else {
                throw "PDF 변환 파일이 생성되지 않았습니다."
            }
        } catch {
            $errText = "$_"
            Write-Host "[DocConvert] Error: $errText"
            try {
                $response.StatusCode = if ($errText -match '한셀|설치되지 않은|설치되어 있지') { 422 } else { 500 }
                $response.AddHeader("Access-Control-Allow-Origin", "*")
                $response.ContentType = "text/plain; charset=utf-8"
                $msg = [System.Text.Encoding]::UTF8.GetBytes($errText)
                $response.OutputStream.Write($msg, 0, $msg.Length)
            } catch {}
        } finally {
            if (Test-Path $tempInput) { Remove-Item $tempInput -Force -ErrorAction SilentlyContinue }
            if (Test-Path $tempPdf) { Remove-Item $tempPdf -Force -ErrorAction SilentlyContinue }
            try { $response.Close() } catch {}
            $lastActivityTime = Get-Date
        }
        continue
    }

    # Windows 내장 로컬 OCR 요청 — 브라우저가 렌더링한 페이지 PNG를 받아 WinRT OCR + 단어 좌표 반환
    if ($path -eq "/api/local-ocr" -and $request.HttpMethod -eq 'POST') {
        $lastActivityTime = Get-Date
        $rawMode = $request.Headers["X-OCR-Mode"]
        $ocrMode = if ($rawMode -and @("fast", "standard", "ultra") -contains $rawMode.ToLowerInvariant().Trim()) {
            $rawMode.ToLowerInvariant().Trim()
        } else {
            "ultra"
        }

        $baseTempImg = [System.IO.Path]::GetTempFileName()
        Remove-Item $baseTempImg -Force -ErrorAction SilentlyContinue
        $tempImg = $baseTempImg -replace '\.tmp$', '.png'

        try {
            $stream = $request.InputStream
            $fileStream = [System.IO.File]::Create($tempImg)
            try {
                $stream.CopyTo($fileStream)
            } finally {
                $fileStream.Close()
            }

            $ocrResult = Invoke-LocalOcr -ImagePath $tempImg -Mode $ocrMode
            Write-Host "[LocalOCR] mode=$ocrMode w=$($ocrResult.width) h=$($ocrResult.height) lines=$($ocrResult.lines.Count) passes=$($ocrResult.passes -join ',')"
            $json = $ocrResult | ConvertTo-Json -Depth 6 -Compress

            $response.StatusCode = 200
            $response.ContentType = "application/json; charset=utf-8"
            $response.AddHeader("Access-Control-Allow-Origin", "*")
            $responseBytes = [System.Text.Encoding]::UTF8.GetBytes($json)
            $response.ContentLength64 = $responseBytes.Length
            try {
                $response.OutputStream.Write($responseBytes, 0, $responseBytes.Length)
            } catch {
                Write-Host "[LocalOCR] Client aborted before JSON write completed."
            }
        } catch {
            $errMsgText = "$_"
            Write-Host "[LocalOCR] Error: $errMsgText"
            try {
                $isUnavailable = ($errMsgText -match '\[OCR_UNAVAILABLE\]')
                $response.StatusCode = if ($isUnavailable) { 503 } else { 500 }
                $response.AddHeader("Access-Control-Allow-Origin", "*")
                $response.ContentType = "application/json; charset=utf-8"
                $errObj = @{ error = $errMsgText }
                if ($isUnavailable) { $errObj.code = "OCR_UNAVAILABLE" }
                $errJson = $errObj | ConvertTo-Json -Compress
                $errBytes = [System.Text.Encoding]::UTF8.GetBytes($errJson)
                $response.OutputStream.Write($errBytes, 0, $errBytes.Length)
            } catch {}
        } finally {
            if (Test-Path $tempImg) { Remove-Item $tempImg -Force -ErrorAction SilentlyContinue }
            try { $response.Close() } catch {}
            $lastActivityTime = Get-Date
        }
        continue
    }

    # 정적 파일 서빙 (일반 요청)
    # 페이지를 http://localhost:8080/ 으로 열어 쓰는 경우, 정적 요청도 활동으로 인정해야
    # 워치독이 사용 중인 서버를 5분 뒤 종료하지 않는다.
    $lastActivityTime = Get-Date

    if ($path -eq "/") { $path = "/index.html" }
    $filePath = Join-Path $root $path.TrimStart("/")

    if (Test-Path $filePath) {
        $ext = [System.IO.Path]::GetExtension($filePath)
        $contentType = $mimeTypes[$ext]
        if (-not $contentType) { $contentType = "application/octet-stream" }

        $response.ContentType = $contentType
        $bytes = [System.IO.File]::ReadAllBytes($filePath)
        $response.ContentLength64 = $bytes.Length
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
        Write-Host "$($request.HttpMethod) $path -> 200"
    } else {
        $response.StatusCode = 404
        $msg = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        $response.OutputStream.Write($msg, 0, $msg.Length)
        Write-Host "$($request.HttpMethod) $path -> 404"
    }
    $response.Close()
}
