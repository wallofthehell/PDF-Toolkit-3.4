# ==============================================================================
#  PDF Toolkit - Offline Multi-Format Document-to-PDF Converter (PS 5.1 Safe)
#  Supports: HWP/HWPX (1-up forced), XLSX/XLS/CELL (PrintArea aware),
#            MD, TXT, HTML/HTM
# ==============================================================================

Add-Type -AssemblyName System.IO.Compression.FileSystem
$script:DocConverterRoot = $PSScriptRoot
$script:CachedPyMuPdfExe = $null

function Find-PyMuPdfPython {
    param([string]$RootDir = $script:DocConverterRoot)
    if ($null -ne $script:CachedPyMuPdfExe) {
        return $script:CachedPyMuPdfExe
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    if ($RootDir) {
        $candidates.Add((Join-Path $RootDir "python_portable\python.exe"))
        $parent1 = Split-Path $RootDir -Parent
        if ($parent1) {
            $candidates.Add((Join-Path $parent1 "HWP-HWPX-Toolkit\python_portable\python.exe"))
            $parent2 = Split-Path $parent1 -Parent
            if ($parent2) {
                $candidates.Add((Join-Path $parent2 "HWP-HWPX-Toolkit\python_portable\python.exe"))
            }
        }
    }
    $candidates.Add("python")

    foreach ($cand in $candidates) {
        try {
            if ($cand -ne "python" -and -not (Test-Path $cand)) { continue }
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = $cand
            $psi.Arguments = "-c `"import pymupdf`""
            $psi.UseShellExecute = $false
            $psi.CreateNoWindow = $true
            $p = [System.Diagnostics.Process]::Start($psi)
            if ($p.WaitForExit(5000) -and $p.ExitCode -eq 0) {
                $script:CachedPyMuPdfExe = $cand
                return $cand
            }
        } catch {}
    }

    $script:CachedPyMuPdfExe = ""
    return ""
}

function Find-HeadlessBrowser {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
    )
    foreach ($p in $candidates) {
        if ($p -and (Test-Path $p)) {
            return $p
        }
    }
    return $null
}

function Read-TextSmart {
    param([Parameter(Mandatory = $true)][string]$Path)

    $bytes = [System.IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -eq 0) { return "" }

    # Check BOM
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3)
    }
    if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) {
        return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2)
    }
    if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF) {
        return [System.Text.Encoding]::BigEndianUnicode.GetString($bytes, 2, $bytes.Length - 2)
    }

    # Strict UTF-8 validation; fallback to Korean CP949 on invalid sequences
    $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
    try {
        return $strictUtf8.GetString($bytes)
    } catch {
        return [System.Text.Encoding]::GetEncoding(949).GetString($bytes)
    }
}

function Convert-HtmlFileToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$HtmlPath,
        [Parameter(Mandatory = $true)][string]$PdfPath,
        [int]$TimeoutSec = 20
    )

    $absHtml = [System.IO.Path]::GetFullPath($HtmlPath)
    $absPdf = [System.IO.Path]::GetFullPath($PdfPath)

    # Primary fast offline renderer: PyMuPDF Story (no browser sandbox dependencies)
    $htmlPyScript = if ($script:DocConverterRoot) { Join-Path $script:DocConverterRoot "html_to_pdf.py" } else { $null }
    $pyExe = Find-PyMuPdfPython -RootDir $script:DocConverterRoot
    if ($pyExe -and $htmlPyScript -and (Test-Path $htmlPyScript)) {
        try {
            if (Test-Path $absPdf) { Remove-Item $absPdf -Force -ErrorAction SilentlyContinue }
            $pyProc = Start-Process -FilePath $pyExe -ArgumentList "`"$htmlPyScript`"", "`"$absHtml`"", "`"$absPdf`"" -NoNewWindow -Wait -PassThru -ErrorAction Stop
            if ($pyProc.ExitCode -eq 0 -and (Test-Path $absPdf) -and ((Get-Item $absPdf).Length -gt 0)) {
                return
            }
        } catch {
            Write-Host "[HTML->PDF PyMuPDF] fallback to browser: $_"
        }
    }

    # Fallback renderer: Headless Edge / Chrome (for PCs without Python/PyMuPDF)
    $browser = Find-HeadlessBrowser
    if (-not $browser) {
        throw "인쇄용 PDF 렌더링 엔진(PyMuPDF 또는 Microsoft Edge/Chrome)을 찾을 수 없습니다."
    }

    $fileUri = ([System.Uri]$absHtml).AbsoluteUri
    $attempts = @("--headless=new", "--headless")
    $lastErr = ""

    foreach ($headlessFlag in $attempts) {
        if (Test-Path $absPdf) { Remove-Item $absPdf -Force -ErrorAction SilentlyContinue }
        $profileDir = Join-Path ([System.IO.Path]::GetTempPath()) ("pdftk_edge_" + [System.Guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Path $profileDir -Force | Out-Null

        $proc = $null
        try {
            $argList = @(
                $headlessFlag,
                "--disable-gpu",
                "--no-sandbox",
                "--disable-extensions",
                "--no-first-run",
                "--disable-background-networking",
                "--allow-file-access-from-files",
                "--no-pdf-header-footer",
                "`"--user-data-dir=$profileDir`"",
                "`"--print-to-pdf=$absPdf`"",
                "`"$fileUri`""
            )

            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = $browser
            $psi.Arguments = ($argList -join " ")
            $psi.UseShellExecute = $false
            $psi.CreateNoWindow = $true
            $psi.RedirectStandardError = $true

            $proc = [System.Diagnostics.Process]::Start($psi)
            $exited = $proc.WaitForExit($TimeoutSec * 1000)
            if (-not $exited) {
                try { $proc.Kill() } catch {}
                throw "브라우저 PDF 인쇄 변환 시간이 초과되었습니다 (${TimeoutSec}초)."
            }
            $stderr = ""
            try { $stderr = $proc.StandardError.ReadToEnd() } catch {}

            if ((Test-Path $absPdf) -and ((Get-Item $absPdf).Length -gt 0)) {
                return
            }
            $lastErr = "ExitCode=$($proc.ExitCode) $stderr"
        } finally {
            if ($proc) {
                try { $proc.Dispose() } catch {}
            }
            Start-Sleep -Milliseconds 120
            Remove-Item $profileDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    throw "HTML→PDF 인쇄 변환에 실패했습니다. ($lastErr)"
}

function Convert-HtmlToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath
    )

    $html = Read-TextSmart -Path $InputPath
    if ($html -notmatch '<meta[^>]+charset\s*=') {
        $charsetTag = '<meta charset="utf-8">'
        if ($html -match '(?i)<head[^>]*>') {
            $html = [regex]::Replace($html, '(?i)(<head[^>]*>)', "`$1`r`n$charsetTag", 1)
        } else {
            $html = "<!DOCTYPE html><html><head>$charsetTag<style>@page{size:A4;margin:12mm;}</style></head><body>$html</body></html>"
        }
    }

    $tempHtml = [System.IO.Path]::ChangeExtension([System.IO.Path]::GetTempFileName(), ".html")
    try {
        [System.IO.File]::WriteAllText($tempHtml, $html, (New-Object System.Text.UTF8Encoding($false)))
        Convert-HtmlFileToPdf -HtmlPath $tempHtml -PdfPath $PdfPath
        return @{ Engine = "edge-html" }
    } finally {
        if (Test-Path $tempHtml) { Remove-Item $tempHtml -Force -ErrorAction SilentlyContinue }
    }
}

function Convert-TxtToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath,
        [string]$Title = "Document"
    )

    $raw = Read-TextSmart -Path $InputPath
    $escaped = [System.Net.WebUtility]::HtmlEncode($raw)
    $escapedTitle = [System.Net.WebUtility]::HtmlEncode($Title)

    $html = @"
<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>$escapedTitle</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  html, body {
    margin: 0; padding: 0;
    color: #111827; background: #ffffff;
    font-family: 'Malgun Gothic', '맑은 고딕', 'NanumGothic', 'Consolas', sans-serif;
    font-size: 10.5pt; line-height: 1.58;
  }
  pre.txt-body {
    margin: 0; padding: 0;
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    tab-size: 4;
  }
</style>
</head>
<body><pre class="txt-body">$escaped</pre></body>
</html>
"@

    $tempHtml = [System.IO.Path]::ChangeExtension([System.IO.Path]::GetTempFileName(), ".html")
    try {
        [System.IO.File]::WriteAllText($tempHtml, $html, (New-Object System.Text.UTF8Encoding($false)))
        Convert-HtmlFileToPdf -HtmlPath $tempHtml -PdfPath $PdfPath
        return @{ Engine = "edge-txt" }
    } finally {
        if (Test-Path $tempHtml) { Remove-Item $tempHtml -Force -ErrorAction SilentlyContinue }
    }
}

function Convert-InlineMarkdown {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return "" }

    $codeTokens = New-Object System.Collections.Generic.List[string]
    $withTokens = [regex]::Replace($Text, '`([^`]+)`', {
        param($m)
        $idx = $codeTokens.Count
        $codeTokens.Add("<code>" + [System.Net.WebUtility]::HtmlEncode($m.Groups[1].Value) + "</code>")
        return "__MD_CODE_TOKEN_${idx}__"
    })

    $safe = [System.Net.WebUtility]::HtmlEncode($withTokens)

    # Images ![alt](url)
    $safe = [regex]::Replace($safe, '!\[([^\]]*)\]\(([^)\s]+)\)', {
        param($m)
        $alt = $m.Groups[1].Value
        $src = $m.Groups[2].Value
        if ($src -match '^(?i)javascript:') { $src = '' }
        return "<img src=`"$src`" alt=`"$alt`" style=`"max-width:100%;height:auto;`">"
    })

    # Links [text](url)
    $safe = [regex]::Replace($safe, '\[([^\]]+)\]\(([^)\s]+)\)', {
        param($m)
        $lbl = $m.Groups[1].Value
        $href = $m.Groups[2].Value
        if ($href -match '^(?i)javascript:') { $href = '#' }
        return "<a href=`"$href`">$lbl</a>"
    })

    # Bold + Italic / Bold / Italic / Strike
    $safe = [regex]::Replace($safe, '\*\*\*(.+?)\*\*\*', '<strong><em>$1</em></strong>')
    $safe = [regex]::Replace($safe, '\*\*(.+?)\*\*|__(.+?)__', {
        param($m)
        $val = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
        return "<strong>$val</strong>"
    })
    $safe = [regex]::Replace($safe, '(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)', '<em>$1</em>')
    $safe = [regex]::Replace($safe, '~~(.+?)~~', '<del>$1</del>')

    for ($i = 0; $i -lt $codeTokens.Count; $i++) {
        $safe = $safe.Replace("__MD_CODE_TOKEN_${i}__", $codeTokens[$i])
    }
    return $safe
}

function Split-MdTableRow {
    param([string]$Line)
    $trimmed = $Line.Trim()
    if ($trimmed.StartsWith('|')) { $trimmed = $trimmed.Substring(1) }
    if ($trimmed.EndsWith('|')) { $trimmed = $trimmed.Substring(0, $trimmed.Length - 1) }
    return @($trimmed -split '\|' | ForEach-Object { $_.Trim() })
}

function Convert-MarkdownToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath,
        [string]$Title = "Markdown Document"
    )

    $raw = Read-TextSmart -Path $InputPath
    $lines = $raw -split "\r?\n"

    $sb = New-Object System.Text.StringBuilder
    $inCode = $false
    $codeLang = ""
    $codeBuf = New-Object System.Text.StringBuilder
    $listType = ""     # "" | "ul" | "ol"
    $inQuote = $false
    $paraBuf = New-Object System.Collections.Generic.List[string]

    $flushPara = {
        if ($paraBuf.Count -gt 0) {
            $joined = ($paraBuf -join " ")
            $null = $sb.AppendLine("<p>" + (Convert-InlineMarkdown $joined) + "</p>")
            $paraBuf.Clear()
        }
    }
    $closeList = {
        if ($listType -ne "") {
            $null = $sb.AppendLine("</$listType>")
            $listType = ""
        }
    }
    $closeQuote = {
        if ($inQuote) {
            $null = $sb.AppendLine("</blockquote>")
            $inQuote = $false
        }
    }

    for ($idx = 0; $idx -lt $lines.Count; $idx++) {
        $line = $lines[$idx]

        # Fenced code block toggle
        if ($line -match '^\s*```(.*)$') {
            if ($inCode) {
                $codeSafe = [System.Net.WebUtility]::HtmlEncode($codeBuf.ToString().TrimEnd("`r", "`n"))
                $null = $sb.AppendLine("<pre><code>$codeSafe</code></pre>")
                $codeBuf.Clear() | Out-Null
                $inCode = $false
                $codeLang = ""
            } else {
                & $flushPara; & $closeList; & $closeQuote
                $inCode = $true
                $codeLang = $Matches[1].Trim()
            }
            continue
        }
        if ($inCode) {
            $null = $codeBuf.AppendLine($line)
            continue
        }

        # Blank line
        if ([string]::IsNullOrWhiteSpace($line)) {
            & $flushPara; & $closeList; & $closeQuote
            continue
        }

        # ATX Heading
        if ($line -match '^\s*(#{1,6})\s+(.+?)\s*#*\s*$') {
            & $flushPara; & $closeList; & $closeQuote
            $lvl = $Matches[1].Length
            $null = $sb.AppendLine("<h$lvl>" + (Convert-InlineMarkdown $Matches[2]) + "</h$lvl>")
            continue
        }

        # Horizontal Rule
        if ($line -match '^\s*([-*_])\s*\1\s*\1[\s\1]*$') {
            & $flushPara; & $closeList; & $closeQuote
            $null = $sb.AppendLine("<hr>")
            continue
        }

        # GFM Table (header + |---| separator)
        if ($line -match '\|' -and ($idx + 1 -lt $lines.Count) -and ($lines[$idx + 1] -match '^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$' -or $lines[$idx + 1] -match '^\s*\|?\s*:?-{3,}:?\s*\|?\s*$')) {
            & $flushPara; & $closeList; & $closeQuote
            $headers = Split-MdTableRow $line
            $null = $sb.AppendLine("<table><thead><tr>")
            foreach ($h in $headers) {
                $null = $sb.AppendLine("<th>" + (Convert-InlineMarkdown $h) + "</th>")
            }
            $null = $sb.AppendLine("</tr></thead><tbody>")
            $idx++ # skip separator line
            while (($idx + 1 -lt $lines.Count) -and ($lines[$idx + 1] -match '\|') -and (-not [string]::IsNullOrWhiteSpace($lines[$idx + 1]))) {
                $idx++
                $cells = Split-MdTableRow $lines[$idx]
                $null = $sb.AppendLine("<tr>")
                for ($c = 0; $c -lt [Math]::Max($headers.Count, $cells.Count); $c++) {
                    $cellVal = if ($c -lt $cells.Count) { $cells[$c] } else { "" }
                    $null = $sb.AppendLine("<td>" + (Convert-InlineMarkdown $cellVal) + "</td>")
                }
                $null = $sb.AppendLine("</tr>")
            }
            $null = $sb.AppendLine("</tbody></table>")
            continue
        }

        # Blockquote
        if ($line -match '^\s*>\s?(.*)$') {
            & $flushPara; & $closeList
            if (-not $inQuote) {
                $null = $sb.AppendLine("<blockquote>")
                $inQuote = $true
            }
            $null = $sb.AppendLine("<p>" + (Convert-InlineMarkdown $Matches[1]) + "</p>")
            continue
        } else {
            & $closeQuote
        }

        # Unordered list
        if ($line -match '^\s*[-*+]\s+(.+)$') {
            & $flushPara
            if ($listType -ne "ul") {
                & $closeList
                $listType = "ul"
                $null = $sb.AppendLine("<ul>")
            }
            $itemHtml = Convert-InlineMarkdown $Matches[1]
            $itemHtml = $itemHtml -replace '^\[ \]\s*', '<span class="chk">&#9744;</span> '
            $itemHtml = $itemHtml -replace '^\[[xX]\]\s*', '<span class="chk">&#9745;</span> '
            $null = $sb.AppendLine("<li>$itemHtml</li>")
            continue
        }

        # Ordered list
        if ($line -match '^\s*\d+\.\s+(.+)$') {
            & $flushPara
            if ($listType -ne "ol") {
                & $closeList
                $listType = "ol"
                $null = $sb.AppendLine("<ol>")
            }
            $null = $sb.AppendLine("<li>" + (Convert-InlineMarkdown $Matches[1]) + "</li>")
            continue
        }

        & $closeList
        $paraBuf.Add($line.Trim())
    }

    if ($inCode) {
        $codeSafe = [System.Net.WebUtility]::HtmlEncode($codeBuf.ToString().TrimEnd("`r", "`n"))
        $null = $sb.AppendLine("<pre><code>$codeSafe</code></pre>")
    }
    & $flushPara; & $closeList; & $closeQuote

    $escapedTitle = [System.Net.WebUtility]::HtmlEncode($Title)
    $bodyHtml = $sb.ToString()
    $html = @"
<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>$escapedTitle</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  html, body {
    margin: 0; padding: 0;
    color: #1f2937; background: #ffffff;
    font-family: 'Malgun Gothic', '맑은 고딕', 'NanumGothic', sans-serif;
    font-size: 10.5pt; line-height: 1.65;
    -webkit-print-color-adjust: exact;
  }
  h1, h2, h3, h4, h5, h6 {
    color: #0f172a; margin: 1.15em 0 0.45em; line-height: 1.3;
    break-after: avoid;
  }
  h1 { font-size: 1.75em; border-bottom: 2px solid #cbd5e1; padding-bottom: 6px; margin-top: 0; }
  h2 { font-size: 1.38em; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
  h3 { font-size: 1.15em; }
  p { margin: 0 0 0.7em; }
  ul, ol { margin: 0 0 0.8em; padding-left: 1.6em; }
  li { margin: 0.2em 0; }
  code {
    font-family: 'Consolas', 'D2Coding', monospace;
    background: #f1f5f9; color: #0f172a;
    padding: 1px 5px; border-radius: 4px; font-size: 0.9em;
  }
  pre {
    background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px;
    padding: 10px 12px; overflow-x: auto; break-inside: avoid;
    font-family: 'Consolas', 'D2Coding', monospace; font-size: 9pt; line-height: 1.48;
  }
  pre code { background: transparent; padding: 0; }
  blockquote {
    margin: 0.7em 0; padding: 6px 12px;
    border-left: 4px solid #3b82f6; background: #eff6ff; color: #1e3a8a;
    break-inside: avoid;
  }
  blockquote p:last-child { margin-bottom: 0; }
  hr { border: 0; border-top: 1px solid #cbd5e1; margin: 1.1em 0; }
  table {
    width: 100%; border-collapse: collapse; margin: 0.85em 0;
    font-size: 9.5pt;
  }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td {
    border: 1px solid #cbd5e1; padding: 6px 9px; text-align: left; vertical-align: top;
  }
  th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
  a { color: #2563eb; text-decoration: none; }
</style>
</head>
<body>
$bodyHtml
</body>
</html>
"@

    $tempHtml = [System.IO.Path]::ChangeExtension([System.IO.Path]::GetTempFileName(), ".html")
    try {
        [System.IO.File]::WriteAllText($tempHtml, $html, (New-Object System.Text.UTF8Encoding($false)))
        Convert-HtmlFileToPdf -HtmlPath $tempHtml -PdfPath $PdfPath
        return @{ Engine = "edge-md" }
    } finally {
        if (Test-Path $tempHtml) { Remove-Item $tempHtml -Force -ErrorAction SilentlyContinue }
    }
}

# ---- OOXML Excel helpers (for .xlsx fallback honoring Print_Area) ----
function Convert-ColNameToIndex {
    param([string]$ColName)
    $sum = 0
    foreach ($ch in $ColName.ToUpper().ToCharArray()) {
        if ($ch -ge 'A' -and $ch -le 'Z') {
            $sum = $sum * 26 + ([int][char]$ch - [int][char]'A' + 1)
        }
    }
    return $sum
}

function Convert-IndexToColName {
    param([int]$Index)
    $n = $Index
    $res = ""
    while ($n -gt 0) {
        $rem = ($n - 1) % 26
        $res = [char]([int][char]'A' + $rem) + $res
        $n = [int][Math]::Floor(($n - 1) / 26)
    }
    return $res
}

function Parse-A1Range {
    param([string]$RangeRef)
    $clean = ($RangeRef -replace '\$', '').Trim()
    # Ignore optional sheet prefix e.g. 'Sheet 1'!A1:C4 or Sheet1!A1:C4
    if ($clean -match '^[^!]+!(.+)$') {
        $clean = $Matches[1].Trim()
    }
    $parts = $clean -split ':'
    $start = $parts[0].Trim()
    $end = if ($parts.Count -gt 1) { $parts[1].Trim() } else { $start }

    $parsePart = {
        param([string]$Token, [bool]$IsEnd)
        if ($Token -match '^([A-Za-z]+)(\d+)$') {
            return @{ Col = (Convert-ColNameToIndex $Matches[1]); Row = [int]$Matches[2] }
        }
        if ($Token -match '^([A-Za-z]+)$') {
            return @{ Col = (Convert-ColNameToIndex $Matches[1]); Row = if ($IsEnd) { 1048576 } else { 1 } }
        }
        if ($Token -match '^(\d+)$') {
            return @{ Col = if ($IsEnd) { 16384 } else { 1 }; Row = [int]$Matches[1] }
        }
        return $null
    }

    $p1 = & $parsePart $start $false
    $p2 = & $parsePart $end $true
    if (-not $p1 -or -not $p2) { return $null }

    return @{
        MinCol = [Math]::Min($p1.Col, $p2.Col)
        MaxCol = [Math]::Max($p1.Col, $p2.Col)
        MinRow = [Math]::Min($p1.Row, $p2.Row)
        MaxRow = [Math]::Max($p1.Row, $p2.Row)
    }
}

function Split-PrintAreaList {
    param([string]$RawFormula)
    $results = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrWhiteSpace($RawFormula)) { return $results }
    $cur = New-Object System.Text.StringBuilder
    $inQuote = $false
    for ($i = 0; $i -lt $RawFormula.Length; $i++) {
        $ch = $RawFormula[$i]
        if ($ch -eq "'") {
            $inQuote = -not $inQuote
            $null = $cur.Append($ch)
        } elseif ($ch -eq ',' -and (-not $inQuote)) {
            $results.Add($cur.ToString().Trim())
            $cur.Clear() | Out-Null
        } else {
            $null = $cur.Append($ch)
        }
    }
    if ($cur.Length -gt 0) { $results.Add($cur.ToString().Trim()) }
    return $results
}

function Read-ZipXml {
    param($ZipArchive, [string]$EntryPath)
    $normTarget = $EntryPath.TrimStart('/').ToLowerInvariant()
    foreach ($entry in $ZipArchive.Entries) {
        if ($entry.FullName.ToLowerInvariant() -eq $normTarget) {
            $stream = $entry.Open()
            try {
                $doc = New-Object System.Xml.XmlDocument
                $doc.PreserveWhitespace = $true
                $doc.Load($stream)
                return $doc
            } finally {
                $stream.Dispose()
            }
        }
    }
    return $null
}

function Convert-XlsxOoxmlToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath
    )

    $zip = [System.IO.Compression.ZipFile]::OpenRead($InputPath)
    $tempHtml = $null
    try {
        $wbDoc = Read-ZipXml -ZipArchive $zip -EntryPath "xl/workbook.xml"
        if (-not $wbDoc) {
            throw "올바른 스프레드시트(.xlsx OOXML) 구조가 아닙니다."
        }

        # Shared Strings
        $sharedStrings = New-Object System.Collections.Generic.List[string]
        $sstDoc = Read-ZipXml -ZipArchive $zip -EntryPath "xl/sharedStrings.xml"
        if ($sstDoc) {
            foreach ($si in $sstDoc.SelectNodes("//*[local-name()='si']")) {
                $tNodes = $si.SelectNodes(".//*[local-name()='t' and not(ancestor::*[local-name()='rPh'])]")
                $txtBuf = New-Object System.Text.StringBuilder
                foreach ($tn in $tNodes) { $null = $txtBuf.Append($tn.InnerText) }
                $sharedStrings.Add($txtBuf.ToString())
            }
        }

        # Relationships (rId -> worksheet zip path)
        $relsDoc = Read-ZipXml -ZipArchive $zip -EntryPath "xl/_rels/workbook.xml.rels"
        $relMap = @{}
        if ($relsDoc) {
            foreach ($rel in $relsDoc.SelectNodes("//*[local-name()='Relationship']")) {
                $rid = $rel.GetAttribute("Id")
                $target = $rel.GetAttribute("Target")
                if ($rid -and $target) {
                    $cleanTarget = $target.TrimStart('/')
                    if ($cleanTarget.StartsWith('./')) { $cleanTarget = $cleanTarget.Substring(2) }
                    if (-not $cleanTarget.StartsWith('xl/')) { $cleanTarget = "xl/$cleanTarget" }
                    $relMap[$rid] = $cleanTarget
                }
            }
        }

        # Collect sheets in workbook order
        $sheetInfos = New-Object System.Collections.Generic.List[hashtable]
        $sheetIdx = 0
        foreach ($sh in $wbDoc.SelectNodes("//*[local-name()='sheets']/*[local-name()='sheet']")) {
            $name = $sh.GetAttribute("name")
            $state = $sh.GetAttribute("state")
            $rid = $sh.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
            if (-not $rid) { $rid = $sh.GetAttribute("r:id") }
            $sheetPath = if ($rid -and $relMap.ContainsKey($rid)) { $relMap[$rid] } else { $null }
            $sheetInfos.Add(@{
                LocalIdx = $sheetIdx
                Name = $name
                State = $state
                Path = $sheetPath
            })
            $sheetIdx++
        }

        # Parse Print_Area definedNames
        $printAreasByLocalIdx = @{}
        $printAreasByName = @{}
        foreach ($dn in $wbDoc.SelectNodes("//*[local-name()='definedNames']/*[local-name()='definedName']")) {
            $dnName = $dn.GetAttribute("name")
            if ($dnName -ne "_xlnm.Print_Area") { continue }
            $localIdAttr = $dn.GetAttribute("localSheetId")
            $areaTokens = Split-PrintAreaList $dn.InnerText
            if (-not [string]::IsNullOrWhiteSpace($localIdAttr)) {
                $lid = [int]$localIdAttr
                if (-not $printAreasByLocalIdx.ContainsKey($lid)) {
                    $printAreasByLocalIdx[$lid] = New-Object System.Collections.Generic.List[hashtable]
                }
                foreach ($tok in $areaTokens) {
                    $r = Parse-A1Range $tok
                    if ($r) { $printAreasByLocalIdx[$lid].Add($r) }
                }
            } else {
                foreach ($tok in $areaTokens) {
                    if ($tok -match "^'?([^'!]+)'?!(.+)$") {
                        $sName = $Matches[1].Replace("''", "'")
                        $r = Parse-A1Range $tok
                        if ($r) {
                            if (-not $printAreasByName.ContainsKey($sName)) {
                                $printAreasByName[$sName] = New-Object System.Collections.Generic.List[hashtable]
                            }
                            $printAreasByName[$sName].Add($r)
                        }
                    }
                }
            }
        }

        $sectionsHtml = New-Object System.Collections.Generic.List[string]
        $anyLandscape = $false

        foreach ($sInfo in $sheetInfos) {
            if ($sInfo.State -eq "hidden" -or $sInfo.State -eq "veryHidden") { continue }
            if (-not $sInfo.Path) { continue }
            $wsDoc = Read-ZipXml -ZipArchive $zip -EntryPath $sInfo.Path
            if (-not $wsDoc) { continue }

            $psNode = $wsDoc.SelectSingleNode("//*[local-name()='pageSetup']")
            $orient = if ($psNode) { $psNode.GetAttribute("orientation") } else { "" }
            if ($orient -eq "landscape") { $anyLandscape = $true }

            # Build cell map "row:col" -> string value
            $cells = @{}
            $dataMinRow = 9999999; $dataMaxRow = 0
            $dataMinCol = 9999999; $dataMaxCol = 0

            foreach ($cNode in $wsDoc.SelectNodes("//*[local-name()='sheetData']//*[local-name()='c']")) {
                $ref = $cNode.GetAttribute("r")
                if ($ref -notmatch '^([A-Za-z]+)(\d+)$') { continue }
                $colIdx = Convert-ColNameToIndex $Matches[1]
                $rowIdx = [int]$Matches[2]
                $cType = $cNode.GetAttribute("t")

                $valStr = ""
                if ($cType -eq "s") {
                    $vNode = $cNode.SelectSingleNode("*[local-name()='v']")
                    if ($vNode -and $vNode.InnerText -match '^\d+$') {
                        $sPos = [int]$vNode.InnerText
                        if ($sPos -ge 0 -and $sPos -lt $sharedStrings.Count) {
                            $valStr = $sharedStrings[$sPos]
                        }
                    }
                } elseif ($cType -eq "inlineStr") {
                    $isNodes = $cNode.SelectNodes("*[local-name()='is']//*[local-name()='t']")
                    $ib = New-Object System.Text.StringBuilder
                    foreach ($it in $isNodes) { $null = $ib.Append($it.InnerText) }
                    $valStr = $ib.ToString()
                } elseif ($cType -eq "b") {
                    $vNode = $cNode.SelectSingleNode("*[local-name()='v']")
                    if ($vNode) { $valStr = if ($vNode.InnerText -eq "1") { "TRUE" } else { "FALSE" } }
                } else {
                    $vNode = $cNode.SelectSingleNode("*[local-name()='v']")
                    if ($vNode) { $valStr = $vNode.InnerText }
                }

                $key = "${rowIdx}:${colIdx}"
                $cells[$key] = $valStr
                if (-not [string]::IsNullOrEmpty($valStr)) {
                    if ($rowIdx -lt $dataMinRow) { $dataMinRow = $rowIdx }
                    if ($rowIdx -gt $dataMaxRow) { $dataMaxRow = $rowIdx }
                    if ($colIdx -lt $dataMinCol) { $dataMinCol = $colIdx }
                    if ($colIdx -gt $dataMaxCol) { $dataMaxCol = $colIdx }
                }
            }

            # Merge cells map
            $mergeAnchors = @{}
            $mergeCovered = @{}
            foreach ($mc in $wsDoc.SelectNodes("//*[local-name()='mergeCells']/*[local-name()='mergeCell']")) {
                $mRef = $mc.GetAttribute("ref")
                $mr = Parse-A1Range $mRef
                if ($mr) {
                    $rowSpan = $mr.MaxRow - $mr.MinRow + 1
                    $colSpan = $mr.MaxCol - $mr.MinCol + 1
                    $mergeAnchors["$($mr.MinRow):$($mr.MinCol)"] = @{ RowSpan = $rowSpan; ColSpan = $colSpan }
                    for ($r = $mr.MinRow; $r -le $mr.MaxRow; $r++) {
                        for ($c = $mr.MinCol; $c -le $mr.MaxCol; $c++) {
                            if (-not ($r -eq $mr.MinRow -and $c -eq $mr.MinCol)) {
                                $mergeCovered["${r}:${c}"] = $true
                            }
                        }
                    }
                }
            }

            # Determine print areas for this sheet
            $targetRanges = New-Object System.Collections.Generic.List[hashtable]
            if ($printAreasByLocalIdx.ContainsKey($sInfo.LocalIdx)) {
                foreach ($r in $printAreasByLocalIdx[$sInfo.LocalIdx]) { $targetRanges.Add($r) }
            } elseif ($printAreasByName.ContainsKey($sInfo.Name)) {
                foreach ($r in $printAreasByName[$sInfo.Name]) { $targetRanges.Add($r) }
            }

            if ($targetRanges.Count -eq 0) {
                if ($dataMaxRow -eq 0 -or $dataMaxCol -eq 0) { continue }
                $targetRanges.Add(@{
                    MinCol = $dataMinCol; MaxCol = $dataMaxCol
                    MinRow = $dataMinRow; MaxRow = $dataMaxRow
                })
            }

            foreach ($rng in $targetRanges) {
                # Clamp whole-column / whole-row print areas to populated rows/cols
                $rMin = [Math]::Max(1, $rng.MinRow)
                $rMax = if ($rng.MaxRow -ge 1048576 -and $dataMaxRow -gt 0) { $dataMaxRow } else { [Math]::Min($rng.MaxRow, [Math]::Max($dataMaxRow, $rng.MinRow + 200)) }
                $cMin = [Math]::Max(1, $rng.MinCol)
                $cMax = if ($rng.MaxCol -ge 16384 -and $dataMaxCol -gt 0) { $dataMaxCol } else { [Math]::Min($rng.MaxCol, [Math]::Max($dataMaxCol, $rng.MinCol + 100)) }
                if ($rng.MaxRow -lt 1048576) { $rMax = $rng.MaxRow }
                if ($rng.MaxCol -lt 16384) { $cMax = $rng.MaxCol }

                $tbl = New-Object System.Text.StringBuilder
                $safeSheetTitle = [System.Net.WebUtility]::HtmlEncode($sInfo.Name)
                $rangeLabel = "$(Convert-IndexToColName $cMin)${rMin}:$(Convert-IndexToColName $cMax)${rMax}"
                $null = $tbl.AppendLine("<div class='sheet-block'>")
                $null = $tbl.AppendLine("<div class='sheet-title'>$safeSheetTitle <span class='sheet-range'>($rangeLabel)</span></div>")
                $null = $tbl.AppendLine("<table><tbody>")

                for ($r = $rMin; $r -le $rMax; $r++) {
                    $null = $tbl.AppendLine("<tr>")
                    for ($c = $cMin; $c -le $cMax; $c++) {
                        $cellKey = "${r}:${c}"
                        if ($mergeCovered.ContainsKey($cellKey)) { continue }

                        $attrs = ""
                        if ($mergeAnchors.ContainsKey($cellKey)) {
                            $mInfo = $mergeAnchors[$cellKey]
                            $rs = [Math]::Min($mInfo.RowSpan, $rMax - $r + 1)
                            $cs = [Math]::Min($mInfo.ColSpan, $cMax - $c + 1)
                            if ($rs -gt 1) { $attrs += " rowspan='$rs'" }
                            if ($cs -gt 1) { $attrs += " colspan='$cs'" }
                        }

                        $rawVal = if ($cells.ContainsKey($cellKey)) { $cells[$cellKey] } else { "" }
                        $safeVal = [System.Net.WebUtility]::HtmlEncode($rawVal) -replace "\r?\n", "<br>"
                        $cls = if ($rawVal -match '^-?\d+(,\d{3})*(\.\d+)?$') { " class='num'" } else { "" }
                        $null = $tbl.AppendLine("<td$attrs$cls>$safeVal</td>")
                    }
                    $null = $tbl.AppendLine("</tr>")
                }

                $null = $tbl.AppendLine("</tbody></table></div>")
                $sectionsHtml.Add($tbl.ToString())
            }
        }

        if ($sectionsHtml.Count -eq 0) {
            throw "스프레드시트에 인쇄할 데이터가 없습니다."
        }

        $pageSizeCss = if ($anyLandscape) { "A4 landscape" } else { "A4 portrait" }
        $joinedSections = ($sectionsHtml -join "`r`n")
        $html = @"
<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<style>
  @page { size: $pageSizeCss; margin: 12mm; }
  html, body {
    margin: 0; padding: 0;
    color: #111827; background: #ffffff;
    font-family: 'Malgun Gothic', '맑은 고딕', 'NanumGothic', sans-serif;
    font-size: 9.5pt;
    -webkit-print-color-adjust: exact;
  }
  .sheet-block { page-break-after: always; }
  .sheet-block:last-child { page-break-after: auto; }
  .sheet-title {
    font-size: 11pt; font-weight: 700; color: #0f172a;
    margin-bottom: 8px; padding-bottom: 4px; border-bottom: 2px solid #334155;
  }
  .sheet-range { font-size: 8.5pt; font-weight: 400; color: #64748b; }
  table {
    width: 100%; border-collapse: collapse; table-layout: auto;
  }
  tr { break-inside: avoid; }
  td {
    border: 1px solid #94a3b8; padding: 5px 7px; vertical-align: middle;
    word-break: break-word;
  }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
$joinedSections
</body>
</html>
"@

        $tempHtml = [System.IO.Path]::ChangeExtension([System.IO.Path]::GetTempFileName(), ".html")
        [System.IO.File]::WriteAllText($tempHtml, $html, (New-Object System.Text.UTF8Encoding($false)))
        Convert-HtmlFileToPdf -HtmlPath $tempHtml -PdfPath $PdfPath
        return @{ Engine = "xlsx-xml-edge" }
    } finally {
        if ($zip) { $zip.Dispose() }
        if ($tempHtml -and (Test-Path $tempHtml)) { Remove-Item $tempHtml -Force -ErrorAction SilentlyContinue }
    }
}

function Convert-SpreadsheetToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath,
        [Parameter(Mandatory = $true)][string]$Extension
    )

    $extLower = $Extension.ToLowerInvariant()
    $absIn = [System.IO.Path]::GetFullPath($InputPath)
    $absOut = [System.IO.Path]::GetFullPath($PdfPath)

    $progIds = if ($extLower -eq ".cell") {
        @("HCell.Application", "Cell.Application")
    } else {
        @("Excel.Application", "HCell.Application", "Cell.Application")
    }

    # Tier 1: Native Office COM automation (honors native PrintArea & PageSetup)
    foreach ($progId in $progIds) {
        $regExists = [bool](Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$progId" -ErrorAction SilentlyContinue)
        if (-not $regExists) { continue }

        $app = $null
        $wb = $null
        try {
            $app = New-Object -ComObject $progId
            try { $app.Visible = $false } catch {}
            try { $app.DisplayAlerts = $false } catch {}

            $wb = $app.Workbooks.Open($absIn, 0, $true)
            if (-not $wb) { throw "Workbooks.Open returned null" }

            $exported = $false
            try {
                # Type=0 (PDF), Quality=0 (Standard), IncludeDocProperties=$true, IgnorePrintAreas=$false
                $wb.ExportAsFixedFormat(0, $absOut, 0, $true, $false)
                $exported = (Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0)
            } catch {}

            if (-not $exported) {
                try {
                    $wb.ExportAsFixedFormat(0, $absOut)
                    $exported = (Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0)
                } catch {}
            }

            if (-not $exported -and $wb.ActiveSheet) {
                try {
                    $wb.ActiveSheet.ExportAsFixedFormat(0, $absOut, 0, $true, $false)
                    $exported = (Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0)
                } catch {}
            }

            if ($exported) {
                return @{ Engine = "com-$progId" }
            }
        } catch {
            Write-Host "[Spreadsheet COM $progId] Fallback needed: $_"
        } finally {
            if ($wb) {
                try { $wb.Close($false) } catch {}
                try { [System.Runtime.Interopservices.Marshal]::ReleaseComObject($wb) | Out-Null } catch {}
            }
            if ($app) {
                try { $app.Quit() } catch {}
                try { [System.Runtime.Interopservices.Marshal]::ReleaseComObject($app) | Out-Null } catch {}
            }
            [GC]::Collect()
            [GC]::WaitForPendingFinalizers()
        }
    }

    # Tier 2: Pure PowerShell OOXML fallback for .xlsx (or OOXML-packaged .cell)
    $isZip = $false
    try {
        $zTest = [System.IO.Compression.ZipFile]::OpenRead($absIn)
        $hasWb = $null -ne ($zTest.Entries | Where-Object { $_.FullName -ieq "xl/workbook.xml" } | Select-Object -First 1)
        $zTest.Dispose()
        $isZip = $hasWb
    } catch {
        $isZip = $false
    }

    if ($isZip) {
        return (Convert-XlsxOoxmlToPdf -InputPath $absIn -PdfPath $absOut)
    }

    if ($extLower -eq ".cell") {
        throw "한컴오피스 한셀(HCell)이 설치되지 않은 환경에서는 .cell 파일을 직접 변환할 수 없습니다. 한셀이 설치된 PC에서 실행하거나 .xlsx 형식으로 저장 후 다시 시도해 주세요."
    }
    throw "스프레드시트($extLower) 변환에 실패했습니다. Excel 또는 한셀이 설치되어 있는지 확인해 주세요."
}

function Convert-HwpToPdf {
    param(
        [Parameter(Mandatory = $true)][string]$InputPath,
        [Parameter(Mandatory = $true)][string]$PdfPath,
        [Parameter(Mandatory = $true)][string]$RootDir,
        [bool]$ForceSinglePage = $true
    )

    $absIn = [System.IO.Path]::GetFullPath($InputPath)
    $absOut = [System.IO.Path]::GetFullPath($PdfPath)
    $pythonScript = Join-Path $RootDir "hwp_to_pdf.py"
    $modeFlag = if ($ForceSinglePage) { "--force-1up" } else { "--keep-nup" }

    if (Test-Path $pythonScript) {
        $parent1 = Split-Path $RootDir -Parent
        $parent2 = if ($parent1) { Split-Path $parent1 -Parent } else { $null }
        $pyCandidates = @(
            (Join-Path $RootDir "python_portable\python.exe"),
            $(if ($parent1) { Join-Path $parent1 "HWP-HWPX-Toolkit\python_portable\python.exe" } else { "" }),
            $(if ($parent2) { Join-Path $parent2 "HWP-HWPX-Toolkit\python_portable\python.exe" } else { "" }),
            "python"
        ) | Where-Object { $_ }
        foreach ($pyExe in $pyCandidates) {
            try {
                if ($pyExe -ne "python" -and -not (Test-Path $pyExe)) { continue }
                $proc = Start-Process -FilePath $pyExe -ArgumentList "`"$pythonScript`"", "`"$absIn`"", $modeFlag -NoNewWindow -Wait -PassThru -ErrorAction Stop
                if ((Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0)) {
                    return @{ Engine = "hwp-py" }
                }
            } catch {
                Write-Host "[HWP Python $pyExe] Fallback to COM: $_"
            }
        }
    }

    # Native PowerShell HWP COM fallback
    $hwpInstalled = [bool](Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\HwpFrame.HwpObject" -ErrorAction SilentlyContinue)
    if (-not $hwpInstalled) {
        throw "한컴오피스 한글(HWPFrame.HwpObject)이 설치되어 있지 않아 HWP/HWPX 파일을 변환할 수 없습니다."
    }

    $hwp = $null
    try {
        $hwp = New-Object -ComObject HwpFrame.HwpObject
        $hwp.RegisterModule("FilePathCheckDLL", "FilePathCheckerModuleExample") | Out-Null
        $opened = $hwp.Open($absIn, "", "forceopen:true")
        if (-not $opened) {
            throw "한글 COM에서 파일을 열 수 없습니다."
        }

        if ($ForceSinglePage) {
            try {
                $pset = $hwp.HParameterSet.HPrint
                $hwp.HAction.GetDefault("PrintToPDFEx", $pset.HSet)
                try { $pset.PrinterName = "Hancom PDF" } catch {}
                $pset.PrintMethod = 0
                try { $pset.PrintRange = 0 } catch {}
                try { $pset.UsingPagenum = 0 } catch {}
                try { $pset.PrintToFile = 1 } catch {}
                $pset.FileName = $absOut
                $hwp.HAction.Execute("PrintToPDFEx", $pset.HSet) | Out-Null
            } catch {
                Write-Host "[HWP COM PrintToPDFEx] fallback to SaveAs: $_"
            }
        }

        if (-not ((Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0))) {
            $hwp.SaveAs($absOut, "PDF", "")
        }

        if ((Test-Path $absOut) -and ((Get-Item $absOut).Length -gt 0)) {
            return @{ Engine = "hwp-com" }
        }
        throw "한글 COM PDF 출력 파일이 생성되지 않았습니다."
    } finally {
        if ($hwp) {
            try { $hwp.Quit() } catch {}
            try { [System.Runtime.Interopservices.Marshal]::ReleaseComObject($hwp) | Out-Null } catch {}
        }
    }
}
