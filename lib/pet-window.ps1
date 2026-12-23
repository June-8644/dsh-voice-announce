param(
  [Parameter(Mandatory = $true)][string]$StateFile,
  [Parameter(Mandatory = $true)][int]$HostPid,
  [int]$Size = 150
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $StateFile
$logFile = Join-Path $scriptDir 'pet-window.log'

function Write-Log([string]$msg) {
  try {
    Add-Content -LiteralPath $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') + ' ' + $msg) -Encoding utf8
  } catch {
  }
}

try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  Add-Type -ReferencedAssemblies 'System.Windows.Forms', 'System.Drawing' -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class DshPetNative {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

  /** Restore a minimized window and bring it to the front. */
  public static void ActivateWindow(IntPtr hWnd) {
    ShowWindow(hWnd, 9);  // SW_RESTORE
    SetForegroundWindow(hWnd);
  }

  /** Ask a window to close gracefully (WM_CLOSE). */
  public static void CloseWindow(IntPtr hWnd) {
    PostMessageW(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

  /** Make `owner` the window's owner so it stays above the DeepSeek window. */
  public static void SetOwner(IntPtr hWnd, IntPtr owner) {
    SetWindowLongPtr(hWnd, -8, owner);  // GWLP_HWNDPARENT
  }

  /** Index of hWnd in the top-level z-order (0 = topmost); -1 when not found. */
  public static int ZOrderIndex(IntPtr hWnd) {
    int i = 0;
    for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero && i < 5000; h = GetWindow(h, 2), i++) {
      if (h == hWnd) return i;
    }
    return -1;
  }

  /** Re-assert topmost z-order without moving, resizing or activating the window. */
  public static void EnsureTopMost(IntPtr hWnd) {
    SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
  }

  public static bool IsTopMost(IntPtr hWnd) {
    return (GetWindowLong(hWnd, -20) & 0x00000008) != 0;
  }

  /** The window directly above hWnd in the z-order (GW_HWNDPREV). */
  public static IntPtr Above(IntPtr hWnd) {
    return GetWindow(hWnd, 3);
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  public static IntPtr FindLargest(int[] pids) {
    IntPtr best = IntPtr.Zero;
    long bestArea = 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      bool match = false;
      for (int i = 0; i < pids.Length; i++) {
        if ((int)pid == pids[i]) { match = true; break; }
      }
      if (!match) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      long w = r.Right - r.Left;
      long hh = r.Bottom - r.Top;
      if (w < 200 || hh < 150) return true;
      long area = w * hh;
      if (area > bestArea) { bestArea = area; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  public static int PidOf(IntPtr hWnd) {
    uint pid;
    GetWindowThreadProcessId(hWnd, out pid);
    return (int)pid;
  }
}

public class DshPetForm : System.Windows.Forms.Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override System.Windows.Forms.CreateParams CreateParams {
    get {
      var cp = base.CreateParams;
      cp.ExStyle |= 0x80;        // WS_EX_TOOLWINDOW
      cp.ExStyle |= 0x08000000;  // WS_EX_NOACTIVATE
      cp.ExStyle |= 0x80000;     // WS_EX_LAYERED (per-pixel alpha, no colour key)
      return cp;
    }
  }
}

/**
 * Per-pixel-alpha presentation: compose the sprite frame (and optional speech
 * bubble) into a 32bpp premultiplied bitmap and hand it to UpdateLayeredWindow.
 * This avoids the colour-key fringe a TransparencyKey window produces when an
 * indexed GIF is scaled, and keeps the antialiased edge of the artwork smooth.
 */
public static class DshPetRender {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx; public int cy; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLENDFUNCTION {
    public byte BlendOp; public byte BlendFlags; public byte SourceConstantAlpha; public byte AlphaFormat;
  }

  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hDC);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hDC);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(
    IntPtr hwnd, IntPtr hdcDst, IntPtr pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc,
    int crKey, ref BLENDFUNCTION pblend, int dwFlags);

  static readonly Font BubbleFont = new Font("Microsoft YaHei UI", 9f);
  static readonly StringFormat BubbleFormat = CreateBubbleFormat();

  static StringFormat CreateBubbleFormat() {
    var f = new StringFormat();
    f.Alignment = StringAlignment.Center;
    f.LineAlignment = StringAlignment.Center;
    f.Trimming = StringTrimming.EllipsisCharacter;
    f.FormatFlags = StringFormatFlags.NoWrap;
    return f;
  }

  static GraphicsPath Rounded(RectangleF r, float radius) {
    var p = new GraphicsPath();
    float d = radius * 2f;
    p.AddArc(r.X, r.Y, d, d, 180, 90);
    p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
    p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    p.CloseFigure();
    return p;
  }

  static void SelectFrame(Image sprite, int frameIndex) {
    if (sprite == null) return;
    try {
      var dims = sprite.FrameDimensionsList;
      if (dims == null || dims.Length == 0) return;
      var fd = new FrameDimension(dims[0]);
      int count = sprite.GetFrameCount(fd);
      if (count > 1) sprite.SelectActiveFrame(fd, ((frameIndex % count) + count) % count);
    } catch {
    }
  }

  public static int FrameCount(Image sprite) {
    try {
      if (sprite == null) return 1;
      var dims = sprite.FrameDimensionsList;
      if (dims == null || dims.Length == 0) return 1;
      return Math.Max(1, sprite.GetFrameCount(new FrameDimension(dims[0])));
    } catch {
      return 1;
    }
  }

  public static Bitmap Compose(Image sprite, int frameIndex, int width, int height, int spriteSize, int bubbleH, string text) {
    Bitmap straight = new Bitmap(width, height, PixelFormat.Format32bppArgb);
    using (Graphics g = Graphics.FromImage(straight)) {
      g.Clear(Color.Transparent);
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.PixelOffsetMode = PixelOffsetMode.HighQuality;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = TextRenderingHint.AntiAlias;
      if (sprite != null) {
        SelectFrame(sprite, frameIndex);
        int imgX = (width - spriteSize) / 2;
        int imgY = bubbleH > 0 ? bubbleH + 4 : 0;
        g.DrawImage(sprite, new Rectangle(imgX, imgY, spriteSize, spriteSize), 0, 0, sprite.Width, sprite.Height, GraphicsUnit.Pixel);
      }
      if (bubbleH > 0 && !string.IsNullOrEmpty(text)) {
        using (var path = Rounded(new RectangleF(0.5f, 0.5f, width - 1f, bubbleH - 1f), 9f)) {
          using (var fill = new SolidBrush(Color.FromArgb(246, 255, 255, 255))) g.FillPath(fill, path);
        }
        var rect = new RectangleF(8f, 0f, width - 16f, bubbleH);
        using (var ink = new SolidBrush(Color.FromArgb(255, 31, 42, 68))) {
          g.DrawString(text, BubbleFont, ink, rect, BubbleFormat);
        }
      }
    }

    Bitmap premul = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
    using (Graphics pg = Graphics.FromImage(premul)) {
      pg.CompositingMode = CompositingMode.SourceCopy;
      pg.DrawImage(straight, 0, 0, width, height);
    }
    straight.Dispose();
    return premul;
  }

  public static void Present(Form form, Bitmap bitmap) {
    IntPtr screenDc = GetDC(IntPtr.Zero);
    IntPtr memDc = CreateCompatibleDC(screenDc);
    IntPtr hBitmap = bitmap.GetHbitmap(Color.FromArgb(0));
    IntPtr old = SelectObject(memDc, hBitmap);
    try {
      SIZE size;
      size.cx = bitmap.Width;
      size.cy = bitmap.Height;
      POINT src;
      src.x = 0;
      src.y = 0;
      BLENDFUNCTION blend;
      blend.BlendOp = 0;
      blend.BlendFlags = 0;
      blend.SourceConstantAlpha = 255;
      blend.AlphaFormat = 1;  // AC_SRC_ALPHA
      UpdateLayeredWindow(form.Handle, screenDc, IntPtr.Zero, ref size, memDc, ref src, 0, ref blend, 2);  // ULW_ALPHA
    } finally {
      SelectObject(memDc, old);
      DeleteObject(hBitmap);
      DeleteDC(memDc);
      ReleaseDC(IntPtr.Zero, screenDc);
    }
  }
}
"@
} catch {
  Write-Log ('init-error ' + $_.Exception.Message)
  exit 1
}

try {
  [void][DshPetNative]::SetProcessDPIAware()
} catch {
}

$form = New-Object DshPetForm
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.ShowInTaskbar = $false
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Text = 'DSH Voice Pet'
$form.TopMost = $true
$form.Width = 220
$form.Height = 150

$script:currentSprite = ''
$script:currentText = ''
$script:currentSize = $Size
$script:currentImage = $null
$script:frameCount = 1
$script:frameIndex = 0
$script:frameDelays = @(100)
$script:frameElapsed = 0
$script:totalW = 220
$script:totalH = 150
$script:bubbleH = 0
$script:lastPidCheck = [DateTime]::MinValue
$script:dshPids = @()

# Drag support: the whale remembers where the user put it (relative to the
# DSH window's top-left, so it still moves with the window) in a small file.
$script:anchorFile = Join-Path $scriptDir 'pet-anchor.json'
$script:anchor = $null
$script:loggedShow = $false
$script:dragging = $false
$script:dragPointer = New-Object System.Drawing.Point(0, 0)
$script:dragForm = New-Object System.Drawing.Point(0, 0)

function Load-Anchor {
  try {
    if (-not (Test-Path -LiteralPath $script:anchorFile)) { return }
    $a = ConvertFrom-Json (Get-Content -LiteralPath $script:anchorFile -Raw -Encoding UTF8)
    if ($null -ne $a.dx -and $null -ne $a.dy) {
      $script:anchor = @{ dx = [int]$a.dx; dy = [int]$a.dy }
      Write-Log ('anchor-loaded dx=' + $script:anchor.dx + ' dy=' + $script:anchor.dy)
    }
  } catch {
  }
}

function Save-Anchor {
  try {
    if ($script:dshPids.Count -eq 0) { $script:dshPids = Get-DshPids }
    $handle = [DshPetNative]::FindLargest($script:dshPids)
    $rect = New-Object DshPetNative+RECT
    if ($handle -ne [IntPtr]::Zero -and [DshPetNative]::GetWindowRect($handle, [ref]$rect)) {
      $a = @{ dx = ($form.Location.X - $rect.Left); dy = ($form.Location.Y - $rect.Top) }
      $script:anchor = $a
      Set-Content -LiteralPath $script:anchorFile -Value ($a | ConvertTo-Json -Compress) -Encoding utf8
      Write-Log ('anchor-saved dx=' + $a.dx + ' dy=' + $a.dy)
    }
  } catch {
    Write-Log ('anchor-error ' + $_.Exception.Message)
  }
}

$onMouseDown = {
  param($sender, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    $script:dragging = $true
    $script:dragPointer = [System.Windows.Forms.Cursor]::Position
    $script:dragForm = $form.Location
    $form.Capture = $true
  }
}

$onMouseMove = {
  param($sender, $e)
  if (-not $script:dragging) { return }
  $p = [System.Windows.Forms.Cursor]::Position
  $nx = $script:dragForm.X + ($p.X - $script:dragPointer.X)
  $ny = $script:dragForm.Y + ($p.Y - $script:dragPointer.Y)
  $form.Location = New-Object System.Drawing.Point($nx, $ny)
}

$onMouseUp = {
  param($sender, $e)
  if (-not $script:dragging) { return }
  $script:dragging = $false
  $form.Capture = $false
  Save-Anchor
}

$form.Add_MouseDown($onMouseDown)
$form.Add_MouseMove($onMouseMove)
$form.Add_MouseUp($onMouseUp)

Load-Anchor

# ── right-click menu on the whale ────────────────────────────────────────────
$script:petMuted = $false
$script:menuMute = $null
$script:menu = $null

function Send-PetCommand([string]$action) {
  try {
    $payload = @{ seq = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); action = $action } | ConvertTo-Json -Compress
    Set-Content -LiteralPath (Join-Path $scriptDir 'pet-command.json') -Value $payload -Encoding UTF8
  } catch {
    Write-Log ('command-error ' + $_.Exception.Message)
  }
}

function Update-MuteItem {
  if (-not $script:menuMute) { return }
  if ($script:petMuted) {
    $script:menuMute.Text = '取消静音'
    $script:menuMute.Checked = $true
  } else {
    $script:menuMute.Text = '静音播报'
    $script:menuMute.Checked = $false
  }
}

function Get-DshWindowHandle {
  if ($script:dshPids.Count -eq 0) { $script:dshPids = Get-DshPids }
  return [DshPetNative]::FindLargest($script:dshPids)
}

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$script:menu = $menu

$itemOpen = New-Object System.Windows.Forms.ToolStripMenuItem
$itemOpen.Text = '打开 DeepSeek Harness 窗口'
$itemOpen.Add_Click({
  try {
    $handle = Get-DshWindowHandle
    if ($handle -ne [IntPtr]::Zero) { [DshPetNative]::ActivateWindow($handle) }
  } catch {
    Write-Log ('open-error ' + $_.Exception.Message)
  }
})

$itemClose = New-Object System.Windows.Forms.ToolStripMenuItem
$itemClose.Text = '关闭 DeepSeek Harness 窗口'
$itemClose.Add_Click({
  try {
    $handle = Get-DshWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return }
    $answer = [System.Windows.Forms.MessageBox]::Show(
      '确定要关闭 DeepSeek Harness 窗口吗？',
      '语音播报桌宠',
      [System.Windows.Forms.MessageBoxButtons]::YesNo,
      [System.Windows.Forms.MessageBoxIcon]::Question)
    if ($answer -eq [System.Windows.Forms.DialogResult]::Yes) {
      [DshPetNative]::CloseWindow($handle)
    }
  } catch {
    Write-Log ('close-error ' + $_.Exception.Message)
  }
})

$itemMute = New-Object System.Windows.Forms.ToolStripMenuItem
$itemMute.Text = '静音播报'
$itemMute.Add_Click({
  if ($script:petMuted) { Send-PetCommand 'unmute' } else { Send-PetCommand 'mute' }
})
$script:menuMute = $itemMute
Update-MuteItem

$itemTest = New-Object System.Windows.Forms.ToolStripMenuItem
$itemTest.Text = '试听播报'
$itemTest.Add_Click({ Send-PetCommand 'test' })

$itemReset = New-Object System.Windows.Forms.ToolStripMenuItem
$itemReset.Text = '回到右下角'
$itemReset.Add_Click({
  $script:anchor = $null
  try { Remove-Item -LiteralPath $script:anchorFile -ErrorAction SilentlyContinue } catch {
  }
})

$itemExit = New-Object System.Windows.Forms.ToolStripMenuItem
$itemExit.Text = '退出桌宠'
$itemExit.Add_Click({
  try { Save-Anchor } catch {
  }
  $form.Close()
})

[void]$menu.Items.Add($itemOpen)
[void]$menu.Items.Add($itemClose)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($itemMute)
[void]$menu.Items.Add($itemTest)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($itemReset)
[void]$menu.Items.Add($itemExit)

$form.ContextMenuStrip = $menu

function Get-DshPids {
  try {
    return [int[]]@(Get-Process | Where-Object { $_.ProcessName -like '*DeepSeek*' } | ForEach-Object { $_.Id })
  } catch {
    return [int[]]@()
  }
}

function Update-PetState {
  try {
    if (-not (Test-Path -LiteralPath $StateFile)) { return }
    $raw = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8 -ErrorAction Stop
    if (-not $raw) { return }
    $s = ConvertFrom-Json $raw

    $muted = $false
    try { $muted = [bool]$s.muted } catch {
    }
    if ($muted -ne $script:petMuted) {
      $script:petMuted = $muted
      Update-MuteItem
    }

    $text = [string]$s.text
    if ($text -ne $script:currentText) { $script:currentText = $text }

    $size = [int]$s.size
    if ($size -lt 60) { $size = 60 } elseif ($size -gt 320) { $size = 320 }
    $script:currentSize = $size

    $sprite = [string]$s.sprite
    if ($sprite -and $sprite -ne $script:currentSprite -and (Test-Path -LiteralPath $sprite)) {
      try {
        $img = [System.Drawing.Image]::FromFile($sprite)
        $old = $script:currentImage
        $script:currentImage = $img
        $script:frameCount = [DshPetRender]::FrameCount($img)
        $script:frameIndex = 0
        $script:frameElapsed = 0
        $script:frameDelays = @(100)
        try {
          $prop = $img.GetPropertyItem(0x5100)
          if ($prop -and $prop.Value -and $prop.Value.Length -ge 4) {
            $delays = @()
            for ($i = 0; $i -lt $prop.Value.Length; $i += 4) {
              $v = [BitConverter]::ToInt32($prop.Value, $i)
              if ($v -le 0) { $v = 10 }
              $delays += ($v * 10)
            }
            if ($delays.Count -gt 0) { $script:frameDelays = $delays }
          }
        } catch {
        }
        $script:currentSprite = $sprite
        if ($old) { $old.Dispose() }
      } catch {
        Write-Log ('load-error ' + $_.Exception.Message)
      }
    }
  } catch {
  }
}

function Update-Layout {
  $size = $script:currentSize
  $bubbleVisible = $script:currentText.Length -gt 0
  $bubbleH = 0
  if ($bubbleVisible) { $bubbleH = 34 }
  $w = [Math]::Max(220, $size)
  $h = $size
  if ($bubbleVisible) { $h = $size + $bubbleH + 4 }
  $script:totalW = $w
  $script:totalH = $h
  $script:bubbleH = $bubbleH
  if ($form.Width -ne $w) { $form.Width = $w }
  if ($form.Height -ne $h) { $form.Height = $h }
}

function Update-Position {
  if ($script:dragging) { return }
  $handle = [DshPetNative]::FindLargest($script:dshPids)
  $rect = New-Object DshPetNative+RECT
  $show = $false
  if ($handle -ne [IntPtr]::Zero -and [DshPetNative]::GetWindowRect($handle, [ref]$rect)) {
    $fg = [DshPetNative]::GetForegroundWindow()
    $fgPid = [DshPetNative]::PidOf($fg)
    if ($script:dshPids -contains $fgPid) {
      $show = $true
    }
  }
  if ($show) {
    if ($script:anchor) {
      $left = $rect.Left + $script:anchor.dx
      $top = $rect.Top + $script:anchor.dy
    } else {
      $left = $rect.Right - $form.Width - 12
      $top = $rect.Bottom - $form.Height - 12
    }
    # Keep the whole pet inside the work area so it can never be dragged away.
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    if ($left -lt $area.Left) { $left = $area.Left }
    if ($top -lt $area.Top) { $top = $area.Top }
    if ($left + $form.Width -gt $area.Right) { $left = $area.Right - $form.Width }
    if ($top + $form.Height -gt $area.Bottom) { $top = $area.Bottom - $form.Height }
    $form.Location = New-Object System.Drawing.Point([int]$left, [int]$top)
    if (-not $form.Visible) {
      $form.Visible = $true
      Render-Pet
    }
    [DshPetNative]::EnsureTopMost($form.Handle)
    if (-not $script:loggedShow) {
      $script:loggedShow = $true
      Write-Log ('shown at ' + [int]$left + ',' + [int]$top + ' anchor=' + [bool]$script:anchor)
    }
  } else {
    if ($form.Visible) { $form.Visible = $false }
  }
}

function Render-Pet {
  if (-not $form.Visible) { return }
  $bmp = $null
  try {
    $bmp = [DshPetRender]::Compose($script:currentImage, $script:frameIndex, $script:totalW, $script:totalH, $script:currentSize, $script:bubbleH, $script:currentText)
    [DshPetRender]::Present($form, $bmp)
  } catch {
    Write-Log ('render-error ' + $_.Exception.Message)
  } finally {
    if ($bmp) { $bmp.Dispose() }
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
  try {
    $now = Get-Date
    if (($now - $script:lastPidCheck).TotalSeconds -ge 2) {
      $script:lastPidCheck = $now
      $alive = $false
      try {
        $p = [System.Diagnostics.Process]::GetProcessById($HostPid)
        if ($p -and -not $p.HasExited) { $alive = $true }
      } catch {
      }
      if (-not $alive) {
        Write-Log ('host-exit ' + $HostPid)
        $timer.Stop()
        $form.Close()
        return
      }
      $script:dshPids = Get-DshPids
    }
    Update-PetState
    Update-Layout
    Update-Position
  } catch {
    Write-Log ('tick-error ' + $_.Exception.Message)
  }
})

$animTimer = New-Object System.Windows.Forms.Timer
$animTimer.Interval = 50
$animTimer.Add_Tick({
  try {
    if ($script:frameCount -gt 1) {
      $script:frameElapsed += 50
      $delay = 100
      if ($script:frameDelays.Count -gt 0) {
        $delay = $script:frameDelays[$script:frameIndex % $script:frameDelays.Count]
      }
      if ($script:frameElapsed -ge $delay) {
        $script:frameElapsed = 0
        $script:frameIndex = ($script:frameIndex + 1) % $script:frameCount
      }
    }
    Render-Pet
  } catch {
    Write-Log ('anim-error ' + $_.Exception.Message)
  }
})

try {
  Write-Log ('start state=' + $StateFile + ' hostPid=' + $HostPid + ' size=' + $Size + ' pid=' + $PID)
  $timer.Start()
  $animTimer.Start()
  [System.Windows.Forms.Application]::Run($form)
} catch {
  Write-Log ('run-error ' + $_.Exception.Message)
}
