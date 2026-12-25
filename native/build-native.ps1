$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$binDir = Join-Path $PSScriptRoot 'bin'
$assetsDir = Join-Path $root 'assets'
New-Item -ItemType Directory -Force -Path $binDir, $assetsDir | Out-Null

# 1. Generate crisp custom WinDeck Explorer app icons (PNG + multi-size ICO)
Add-Type -AssemblyName System.Drawing

function Draw-WinDeckIcon([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = [float]$size
    # Rounded square blue gradient background
    $pad = $s * 0.06
    $rect = New-Object System.Drawing.RectangleF($pad, $pad, ($s - 2*$pad), ($s - 2*$pad))
    $rad = $s * 0.22
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $rad * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()

    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF($s, $s)),
        [System.Drawing.Color]::FromArgb(255, 37, 99, 235),
        [System.Drawing.Color]::FromArgb(255, 29, 78, 216)
    )
    $g.FillPath($bgBrush, $path)

    # Amber stylized folder body inside
    $fx = $s * 0.19; $fy = $s * 0.28; $fw = $s * 0.62; $fh = $s * 0.48
    # Back tab
    $amberDark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 245, 158, 11))
    $amberLight = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 252, 211, 77))
    $g.FillRectangle($amberDark, $fx, $fy, $fw * 0.44, $fh * 0.28)
    $g.FillRectangle($amberLight, $fx, ($fy + $fh * 0.18), $fw, $fh * 0.82)

    # Crisp white pin badge dot on top-right of folder
    $bx = $s * 0.56; $by = $s * 0.46; $bs = $s * 0.26
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 37, 99, 235))
    $g.FillEllipse($whiteBrush, $bx, $by, $bs, $bs)
    $g.FillEllipse($accentBrush, ($bx + $bs * 0.28), ($by + $bs * 0.28), ($bs * 0.44), ($bs * 0.44))

    $bgBrush.Dispose(); $amberDark.Dispose(); $amberLight.Dispose(); $whiteBrush.Dispose(); $accentBrush.Dispose(); $path.Dispose(); $g.Dispose()
    return $bmp
}

$iconPng = Join-Path $assetsDir 'icon.png'
$trayPng = Join-Path $assetsDir 'tray-icon.png'
$iconIco = Join-Path $assetsDir 'icon.ico'

$bmp256 = Draw-WinDeckIcon 256
$bmp256.Save($iconPng, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp32 = Draw-WinDeckIcon 32
$bmp32.Save($trayPng, [System.Drawing.Imaging.ImageFormat]::Png)

# Write valid multi-size ICO (PNG-compressed entries for 256, 48, 32, 16)
$sizes = @(16, 32, 48, 256)
$entries = @()
foreach ($sz in $sizes) {
    $b = Draw-WinDeckIcon $sz
    $ms = New-Object System.IO.MemoryStream
    $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $entries += ,@{ Size = $sz; Bytes = $ms.ToArray() }
    $ms.Dispose(); $b.Dispose()
}
$bmp256.Dispose(); $bmp32.Dispose()

$fs = [System.IO.File]::Open($iconIco, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)             # reserved
$bw.Write([UInt16]1)             # type = ICO
$bw.Write([UInt16]$entries.Count)
$offset = 6 + (16 * $entries.Count)
foreach ($e in $entries) {
    $dim = if ($e.Size -ge 256) { [byte]0 } else { [byte]$e.Size }
    $bw.Write($dim)
    $bw.Write($dim)
    $bw.Write([byte]0)           # palette
    $bw.Write([byte]0)           # reserved
    $bw.Write([UInt16]1)         # planes
    $bw.Write([UInt16]32)        # bpp
    $bw.Write([UInt32]$e.Bytes.Length)
    $bw.Write([UInt32]$offset)
    $offset += $e.Bytes.Length
}
foreach ($e in $entries) { $bw.Write($e.Bytes) }
$bw.Close(); $fs.Close()
Write-Output "Generated icons: $iconIco, $iconPng"

# 2. Compile native Windows C# helpers using built-in .NET Framework 4 csc.exe
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "csc.exe not found at $csc" }

Write-Output "Compiling WinDeckShellHelper.exe..."
$out1 = Join-Path $binDir 'WinDeckShellHelper.exe'
$src1 = Join-Path $PSScriptRoot 'WinDeckShellHelper.cs'
$net4Dir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$winmdDir = 'C:\Windows\System32\WinMetadata'
& $csc /nologo /optimize+ /platform:x64 /target:exe `
    /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:Microsoft.CSharp.dll /r:System.Core.dll `
    "/r:$net4Dir\System.Runtime.dll" `
    "/r:$winmdDir\Windows.Foundation.winmd" `
    "/r:$winmdDir\Windows.Storage.winmd" `
    "/r:$winmdDir\Windows.System.winmd" `
    "/out:$out1" "$src1"
if ($LASTEXITCODE -ne 0) { throw "Failed compiling WinDeckShellHelper.cs" }

Write-Output "Compiling WinDeckLauncher.exe..."
$out2 = Join-Path $binDir 'WinDeckLauncher.exe'
$src2 = Join-Path $PSScriptRoot 'WinDeckLauncher.cs'
& $csc /nologo /optimize+ /platform:x64 /target:winexe `
    "/win32icon:$iconIco" `
    /r:System.Web.Extensions.dll `
    "/out:$out2" "$src2"
if ($LASTEXITCODE -ne 0) { throw "Failed compiling WinDeckLauncher.cs" }

Write-Output "Compiling WinDeckWatcher.exe..."
$out3 = Join-Path $binDir 'WinDeckWatcher.exe'
$src3 = Join-Path $PSScriptRoot 'WinDeckWatcher.cs'
& $csc /nologo /optimize+ /platform:x64 /target:winexe `
    "/win32icon:$iconIco" `
    /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll /r:System.Core.dll `
    "/out:$out3" "$src3"
if ($LASTEXITCODE -ne 0) { throw "Failed compiling WinDeckWatcher.cs" }

Write-Output "All native Windows helpers built successfully!"
Get-ChildItem $binDir | Select-Object Name, Length
