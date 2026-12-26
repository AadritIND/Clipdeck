# ClipDeck clipboard guard (Windows).
# Reports one JSON line for every new clipboard item: the foreground app name
# and the Windows clipboard privacy flags attached to the copy. It never reads
# or prints the clipboard content itself.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$code = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ClipDeckGuard {
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr hMem);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr hMem);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr hMem);

  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref uint size);

  static string ForegroundApp() {
    try {
      IntPtr hwnd = GetForegroundWindow();
      if (hwnd == IntPtr.Zero) return "";
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid == 0) return "";
      IntPtr handle = OpenProcess(0x1000, false, pid);
      if (handle == IntPtr.Zero) return "";
      try {
        StringBuilder buffer = new StringBuilder(1024);
        uint size = (uint)buffer.Capacity;
        if (!QueryFullProcessImageName(handle, 0, buffer, ref size)) return "";
        return System.IO.Path.GetFileNameWithoutExtension(buffer.ToString());
      } finally {
        CloseHandle(handle);
      }
    } catch {
      return "";
    }
  }

  // Returns 0 when history is refused, 1 when allowed, 2 when absent and
  // -1 when the format is present but its value could not be read.
  static int ReadCanInclude() {
    uint format = RegisterClipboardFormat("CanIncludeInClipboardHistory");
    if (format == 0 || !IsClipboardFormatAvailable(format)) return 2;
    IntPtr handle = GetClipboardData(format);
    if (handle == IntPtr.Zero) return -1;
    IntPtr pointer = GlobalLock(handle);
    if (pointer == IntPtr.Zero) return -1;
    try {
      int length = (int)Math.Min((ulong)GlobalSize(handle).ToUInt64(), 64UL);
      if (length <= 0) return -1;
      byte[] bytes = new byte[length];
      Marshal.Copy(pointer, bytes, 0, length);
      if (length >= 4) {
        int dword = BitConverter.ToInt32(bytes, 0);
        if (dword == 0) return 0;
        if (dword == 1) return 1;
      }
      if (length >= 2) {
        string text = Encoding.Unicode.GetString(bytes, 0, length).TrimEnd('\0').Trim();
        if (text == "0") return 0;
        if (text == "1") return 1;
      }
      return -1;
    } finally {
      GlobalUnlock(handle);
    }
  }

  public static string Describe() {
    uint sequence = GetClipboardSequenceNumber();
    string app = ForegroundApp();
    bool flagsOk = false;
    bool exclude = false;
    bool ignore = false;
    int canInclude = 2;
    for (int attempt = 0; attempt < 12; attempt++) {
      if (OpenClipboard(IntPtr.Zero)) {
        try {
          uint excludeFormat = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
          uint ignoreFormat = RegisterClipboardFormat("Clipboard Viewer Ignore");
          exclude = excludeFormat != 0 && IsClipboardFormatAvailable(excludeFormat);
          ignore = ignoreFormat != 0 && IsClipboardFormatAvailable(ignoreFormat);
          canInclude = ReadCanInclude();
          flagsOk = true;
          break;
        } finally {
          CloseClipboard();
        }
      }
      System.Threading.Thread.Sleep(25);
    }
    return "{\"seq\":" + sequence
      + ",\"app\":\"" + app.Replace("\\", "\\\\").Replace("\"", "\\\"")
      + "\",\"exclude\":" + (exclude ? "true" : "false")
      + ",\"viewerIgnore\":" + (ignore ? "true" : "false")
      + ",\"canInclude\":" + canInclude
      + ",\"flagsOk\":" + (flagsOk ? "true" : "false") + "}";
  }
}
'@

Add-Type -TypeDefinition $code -Language CSharp

$parent = 0
[void][int]::TryParse([string]$env:CLIPDECK_GUARD_PARENT, [ref]$parent)

$last = [uint32]::MaxValue
$ticks = 0
while ($true) {
  try {
    $ticks++
    if ($parent -gt 0 -and ($ticks % 25) -eq 0) {
      if (-not (Get-Process -Id $parent -ErrorAction SilentlyContinue)) { break }
    }
    $line = [ClipDeckGuard]::Describe()
    $seq = (ConvertFrom-Json $line).seq
    if ($seq -ne $last) {
      $last = $seq
      [Console]::Out.WriteLine($line)
      [Console]::Out.Flush()
    }
  } catch {
    Start-Sleep -Milliseconds 300
  }
  Start-Sleep -Milliseconds 80
}
