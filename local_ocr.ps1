# ==============================================================================
#  Windows 내장 OCR (Windows.Media.Ocr.OcrEngine) 로컬 엔진 모듈
#  Windows PowerShell 5.1 WinRT 인터롭 전용 (외부 패키지/네트워크 불필요)
#  지원 기능:
#    - fast:     정방향(0°) 전체 1회
#    - standard: 정방향(0°) 전체 + 겹치는 1.5x 타일 분할 (작은 글씨 대응)
#    - ultra:    4방향(0°/90°/180°/270°) + 정방향 타일 분할 + 회전 텍스트 감지 시 회전 타일 추가
# ==============================================================================

Add-Type -AssemblyName System.Runtime.WindowsRuntime

if (-not $script:WinRtAsTaskGeneric) {
    $script:WinRtAsTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
}

# WinRT 런타임 타입 사전 로드 (PS 5.1)
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapInterpolationMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapRotation, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapBounds, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.ExifOrientationMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.ColorManagementMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null

$script:LocalOcrEngine = $null
$script:LocalOcrInitAttempted = $false

function Await-WinRtTask {
    param(
        [Parameter(Mandatory = $true)] $WinRtTask,
        [Parameter(Mandatory = $true)] [Type] $ResultType
    )
    $asTask = $script:WinRtAsTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

function Get-LocalOcrEngine {
    if ($script:LocalOcrInitAttempted) {
        return $script:LocalOcrEngine
    }
    $script:LocalOcrInitAttempted = $true

    try {
        $koLang = [Windows.Globalization.Language]::new('ko')
        if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($koLang)) {
            $script:LocalOcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($koLang)
        }
    } catch {
        $script:LocalOcrEngine = $null
    }

    if ($null -eq $script:LocalOcrEngine) {
        try {
            $script:LocalOcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        } catch {
            $script:LocalOcrEngine = $null
        }
    }

    if ($null -eq $script:LocalOcrEngine) {
        try {
            $avail = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
            if ($avail.Count -gt 0) {
                $script:LocalOcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($avail[0])
            }
        } catch {
            $script:LocalOcrEngine = $null
        }
    }

    return $script:LocalOcrEngine
}

function Get-LocalOcrInfo {
    $engine = Get-LocalOcrEngine
    $installed = @()
    try {
        foreach ($lang in @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)) {
            if ($null -ne $lang -and $lang.LanguageTag) {
                $installed += [string]$lang.LanguageTag
            }
        }
    } catch {}

    $maxDim = 10000
    try {
        $maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    } catch {}

    $activeTag = if ($null -ne $engine -and $engine.RecognizerLanguage) {
        [string]$engine.RecognizerLanguage.LanguageTag
    } else {
        ""
    }

    return @{
        available          = [bool]($null -ne $engine)
        language           = $activeTag
        maxImageDimension  = $maxDim
        installedLanguages = @($installed)
    }
}

function Get-WinRtRotationEnum {
    param([int]$Angle)
    switch ($Angle) {
        90  { return [Windows.Graphics.Imaging.BitmapRotation]::Clockwise90Degrees }
        180 { return [Windows.Graphics.Imaging.BitmapRotation]::Clockwise180Degrees }
        270 { return [Windows.Graphics.Imaging.BitmapRotation]::Clockwise270Degrees }
        default { return [Windows.Graphics.Imaging.BitmapRotation]::None }
    }
}

function ConvertFrom-RotatedRect {
    param(
        [double]$X,
        [double]$Y,
        [double]$W,
        [double]$H,
        [int]$Angle,
        [int]$OrigW,
        [int]$OrigH
    )
    switch ($Angle) {
        90 {
            return @{
                x = [math]::Max(0.0, $Y)
                y = [math]::Max(0.0, $OrigH - ($X + $W))
                w = $H
                h = $W
            }
        }
        180 {
            return @{
                x = [math]::Max(0.0, $OrigW - ($X + $W))
                y = [math]::Max(0.0, $OrigH - ($Y + $H))
                w = $W
                h = $H
            }
        }
        270 {
            return @{
                x = [math]::Max(0.0, $OrigW - ($Y + $H))
                y = [math]::Max(0.0, $X)
                w = $H
                h = $W
            }
        }
        default {
            return @{
                x = [math]::Max(0.0, $X)
                y = [math]::Max(0.0, $Y)
                w = $W
                h = $H
            }
        }
    }
}

function Invoke-OcrPass {
    param(
        [Parameter(Mandatory = $true)] $Decoder,
        [Parameter(Mandatory = $true)] $Engine,
        [Parameter(Mandatory = $true)] [int]$OrigW,
        [Parameter(Mandatory = $true)] [int]$OrigH,
        [Parameter(Mandatory = $true)] [int]$MaxDim,
        [int]$Angle = 0,
        [string]$SourceName = "full_0",
        [double]$EffScale = 1.0,
        $CropBounds = $null
    )

    $rotW = if ($Angle -eq 90 -or $Angle -eq 270) { $OrigH } else { $OrigW }
    $rotH = if ($Angle -eq 90 -or $Angle -eq 270) { $OrigW } else { $OrigH }

    $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $transform.Rotation = Get-WinRtRotationEnum -Angle $Angle

    $cropX = 0.0
    $cropY = 0.0

    if ($null -eq $CropBounds) {
        if ($OrigW -gt $MaxDim -or $OrigH -gt $MaxDim) {
            $EffScale = [math]::Min(($MaxDim / [double]$OrigW), ($MaxDim / [double]$OrigH))
        }
        if ($EffScale -ne 1.0) {
            $transform.ScaledWidth  = [uint32][math]::Max(1, [math]::Round($OrigW * $EffScale))
            $transform.ScaledHeight = [uint32][math]::Max(1, [math]::Round($OrigH * $EffScale))
            $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
        }
    } else {
        $transform.ScaledWidth  = [uint32][math]::Max(1, [math]::Round($OrigW * $EffScale))
        $transform.ScaledHeight = [uint32][math]::Max(1, [math]::Round($OrigH * $EffScale))
        $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant

        $rotScaledW = if ($Angle -eq 90 -or $Angle -eq 270) { [int]$transform.ScaledHeight } else { [int]$transform.ScaledWidth }
        $rotScaledH = if ($Angle -eq 90 -or $Angle -eq 270) { [int]$transform.ScaledWidth } else { [int]$transform.ScaledHeight }

        $bx = [int][math]::Max(0, [math]::Min($CropBounds.X, $rotScaledW - 16))
        $by = [int][math]::Max(0, [math]::Min($CropBounds.Y, $rotScaledH - 16))
        $bw = [int][math]::Max(16, [math]::Min($CropBounds.Width, $rotScaledW - $bx))
        $bh = [int][math]::Max(16, [math]::Min($CropBounds.Height, $rotScaledH - $by))

        $bStruct = New-Object Windows.Graphics.Imaging.BitmapBounds
        $bStruct.X = [uint32]$bx
        $bStruct.Y = [uint32]$by
        $bStruct.Width  = [uint32]$bw
        $bStruct.Height = [uint32]$bh
        $transform.Bounds = $bStruct

        $cropX = [double]$bx
        $cropY = [double]$by
    }

    $bitmap = $null
    $linesOut = @()
    $meaningfulChars = 0
    $hasPassportHint = $false

    try {
        $bitmap = Await-WinRtTask (
            $Decoder.GetSoftwareBitmapAsync(
                $Decoder.BitmapPixelFormat,
                $Decoder.BitmapAlphaMode,
                $transform,
                [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
                [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
            )
        ) ([Windows.Graphics.Imaging.SoftwareBitmap])

        $ocrRes = Await-WinRtTask ($Engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

        if ($null -ne $ocrRes -and $null -ne $ocrRes.Lines) {
            foreach ($line in @($ocrRes.Lines)) {
                if ($null -eq $line) { continue }
                $lineText = [string]$line.Text
                $cleaned = $lineText -replace '[^0-9A-Za-z가-힣]', ''
                $meaningfulChars += $cleaned.Length
                if ($lineText -match '여\s*권|p\s*a\s*s\s*s\s*p\s*[o0]\s*r\s*t|p<[a-z]{3}') {
                    $hasPassportHint = $true
                }

                $wordsOut = @()
                $minRx = [double]::PositiveInfinity
                $minRy = [double]::PositiveInfinity
                $maxRx = [double]::NegativeInfinity
                $maxRy = [double]::NegativeInfinity

                if ($null -ne $line.Words) {
                    foreach ($word in @($line.Words)) {
                        if ($null -eq $word) { continue }
                        $rect = $word.BoundingRect
                        $rx = ($cropX + [double]$rect.X) / $EffScale
                        $ry = ($cropY + [double]$rect.Y) / $EffScale
                        $rw = [double]$rect.Width / $EffScale
                        $rh = [double]$rect.Height / $EffScale

                        # 0도 기준 이미지 좌표로 역변환
                        $mapped = ConvertFrom-RotatedRect -X $rx -Y $ry -W $rw -H $rh -Angle $Angle -OrigW $OrigW -OrigH $OrigH

                        if ($rx -lt $minRx) { $minRx = $rx }
                        if ($ry -lt $minRy) { $minRy = $ry }
                        if (($rx + $rw) -gt $maxRx) { $maxRx = $rx + $rw }
                        if (($ry + $rh) -gt $maxRy) { $maxRy = $ry + $rh }

                        $wordsOut += @{
                            text = [string]$word.Text
                            x    = [math]::Round($mapped.x, 2)
                            y    = [math]::Round($mapped.y, 2)
                            w    = [math]::Round($mapped.w, 2)
                            h    = [math]::Round($mapped.h, 2)
                            rx   = [math]::Round($rx, 2)
                            ry   = [math]::Round($ry, 2)
                            rw   = [math]::Round($rw, 2)
                            rh   = [math]::Round($rh, 2)
                        }
                    }
                }

                if ($wordsOut.Count -eq 0) { continue }

                $linesOut += @{
                    text   = $lineText
                    angle  = $Angle
                    source = $SourceName
                    rx     = [math]::Round($minRx, 2)
                    ry     = [math]::Round($minRy, 2)
                    rw     = [math]::Round(($maxRx - $minRx), 2)
                    rh     = [math]::Round(($maxRy - $minRy), 2)
                    words  = @($wordsOut)
                }
            }
        }
    } finally {
        if ($null -ne $bitmap) {
            try { $bitmap.Dispose() } catch {}
        }
    }

    return @{
        lines           = @($linesOut)
        meaningfulChars = $meaningfulChars
        hasPassportHint = $hasPassportHint
    }
}

function Invoke-TiledOcrPass {
    param(
        [Parameter(Mandatory = $true)] $Decoder,
        [Parameter(Mandatory = $true)] $Engine,
        [Parameter(Mandatory = $true)] [int]$OrigW,
        [Parameter(Mandatory = $true)] [int]$OrigH,
        [Parameter(Mandatory = $true)] [int]$MaxDim,
        [int]$Angle = 0,
        [double]$TileScale = 1.5
    )

    $rotW = if ($Angle -eq 90 -or $Angle -eq 270) { $OrigH } else { $OrigW }
    $rotH = if ($Angle -eq 90 -or $Angle -eq 270) { $OrigW } else { $OrigH }

    # 너무 작은 이미지는 타일 분할 불필요
    if ($rotW -lt 400 -and $rotH -lt 400) {
        return @{ lines = @(); tileCount = 0 }
    }

    if ($rotH -ge $rotW) {
        $cols = 2; $rows = 3
    } else {
        $cols = 3; $rows = 2
    }

    # 전체 확대 크기가 과도하지 않게 클램프 (메모리·WinRT 제한 보호)
    $effScale = $TileScale
    $maxScaledDim = [math]::Min($MaxDim, 8500)
    if (($rotW * $effScale) -gt $maxScaledDim -or ($rotH * $effScale) -gt $maxScaledDim) {
        $effScale = [math]::Max(1.0, [math]::Min(($maxScaledDim / [double]$rotW), ($maxScaledDim / [double]$rotH)))
    }

    $scaledRotW = [double]$rotW * $effScale
    $scaledRotH = [double]$rotH * $effScale
    $tileW = $scaledRotW / $cols
    $tileH = $scaledRotH / $rows
    $overlapX = $tileW * 0.15
    $overlapY = $tileH * 0.15

    $collected = @()
    $tileIdx = 0

    for ($r = 0; $r -lt $rows; $r++) {
        for ($c = 0; $c -lt $cols; $c++) {
            $x0 = [math]::Max(0, [math]::Floor(($c * $tileW) - $(if ($c -gt 0) { $overlapX } else { 0 })))
            $y0 = [math]::Max(0, [math]::Floor(($r * $tileH) - $(if ($r -gt 0) { $overlapY } else { 0 })))
            $x1 = [math]::Min([math]::Ceiling($scaledRotW), [math]::Ceiling((($c + 1) * $tileW) + $(if ($c -lt ($cols - 1)) { $overlapX } else { 0 })))
            $y1 = [math]::Min([math]::Ceiling($scaledRotH), [math]::Ceiling((($r + 1) * $tileH) + $(if ($r -lt ($rows - 1)) { $overlapY } else { 0 })))

            $crop = @{
                X      = [int]$x0
                Y      = [int]$y0
                Width  = [int]($x1 - $x0)
                Height = [int]($y1 - $y0)
            }
            if ($crop.Width -lt 32 -or $crop.Height -lt 32) { continue }

            $tileRes = Invoke-OcrPass `
                -Decoder $Decoder `
                -Engine $Engine `
                -OrigW $OrigW `
                -OrigH $OrigH `
                -MaxDim $MaxDim `
                -Angle $Angle `
                -SourceName "tile_${Angle}_${r}_${c}" `
                -EffScale $effScale `
                -CropBounds $crop

            if ($tileRes.lines.Count -gt 0) {
                $collected += $tileRes.lines
            }
            $tileIdx++
        }
    }

    return @{ lines = @($collected); tileCount = $tileIdx }
}

function Invoke-LocalOcr {
    param(
        [Parameter(Mandatory = $true)] [string] $ImagePath,
        [string] $Mode = "fast"
    )

    if (-not (Test-Path -LiteralPath $ImagePath)) {
        throw "이미지 파일을 찾을 수 없습니다: $ImagePath"
    }

    $normMode = if ($Mode) { $Mode.ToLowerInvariant().Trim() } else { "fast" }
    if (@("fast", "standard", "ultra") -notcontains $normMode) {
        $normMode = "fast"
    }

    $engine = Get-LocalOcrEngine
    if ($null -eq $engine) {
        throw "[OCR_UNAVAILABLE] Windows 내장 OCR 언어 팩이 설치되어 있지 않습니다. Windows 설정 > 시간 및 언어 > 언어에서 '한국어'의 필기/광학 문자 인식 기능을 설치하세요."
    }

    $stream = $null
    try {
        $fullPath = [System.IO.Path]::GetFullPath($ImagePath)
        $storageFile = Await-WinRtTask ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
        $stream = Await-WinRtTask ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Await-WinRtTask ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])

        $origW = [int]$decoder.PixelWidth
        $origH = [int]$decoder.PixelHeight
        $maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension

        $allLines = @()
        $passes = @()

        # 1) 0도 정방향 전체 패스 (모든 모드 공통)
        $p0 = Invoke-OcrPass -Decoder $decoder -Engine $engine -OrigW $origW -OrigH $origH -MaxDim $maxDim -Angle 0 -SourceName "full_0" -EffScale 1.0
        $allLines += $p0.lines
        $passes += "full_0"

        if ($normMode -eq "standard" -or $normMode -eq "ultra") {
            # 2) 작은 글씨 대응: 정방향(0도) 1.5x 겹침 타일 분할 OCR
            $t0 = Invoke-TiledOcrPass -Decoder $decoder -Engine $engine -OrigW $origW -OrigH $origH -MaxDim $maxDim -Angle 0 -TileScale 1.5
            $allLines += $t0.lines
            $passes += "tile_0($($t0.tileCount))"
        }

        if ($normMode -eq "ultra") {
            # 3) 90° / 180° / 270° 회전 전체 패스 + 적응형 회전 타일 분할
            $rotAngles = @(90, 180, 270)
            foreach ($ang in $rotAngles) {
                $pRot = Invoke-OcrPass -Decoder $decoder -Engine $engine -OrigW $origW -OrigH $origH -MaxDim $maxDim -Angle $ang -SourceName "full_$ang" -EffScale 1.0
                $allLines += $pRot.lines
                $passes += "full_$ang"

                # 해당 회전 방향에서 텍스트가 유의미하게 감지되면 회전 타일도 1회 추가 실행
                $isSignificant = ($pRot.meaningfulChars -ge 12) -or
                                 ($p0.meaningfulChars -gt 0 -and $pRot.meaningfulChars -ge [math]::Max(6, [int]($p0.meaningfulChars * 0.25))) -or
                                 $pRot.hasPassportHint
                if ($isSignificant) {
                    $tRot = Invoke-TiledOcrPass -Decoder $decoder -Engine $engine -OrigW $origW -OrigH $origH -MaxDim $maxDim -Angle $ang -TileScale 1.5
                    $allLines += $tRot.lines
                    $passes += "tile_$ang($($tRot.tileCount))"
                }
            }
        }

        $reportedW = if ($origW -gt $maxDim -or $origH -gt $maxDim) {
            $sc = [math]::Min(($maxDim / [double]$origW), ($maxDim / [double]$origH))
            [int][math]::Max(1, [math]::Round($origW * $sc))
        } else { $origW }
        $reportedH = if ($origW -gt $maxDim -or $origH -gt $maxDim) {
            $sc = [math]::Min(($maxDim / [double]$origW), ($maxDim / [double]$origH))
            [int][math]::Max(1, [math]::Round($origH * $sc))
        } else { $origH }

        return @{
            width    = $reportedW
            height   = $reportedH
            language = [string]$engine.RecognizerLanguage.LanguageTag
            mode     = $normMode
            passes   = @($passes)
            lines    = @($allLines)
        }
    } finally {
        if ($null -ne $stream) {
            try { $stream.Dispose() } catch {}
        }
    }
}
