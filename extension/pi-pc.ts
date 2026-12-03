/**
 * Sway PC control for pi: the agent sees the screen and uses the mouse, keyboard, windows and apps
 * like a person would, plus Windows UI Automation so it can find buttons and fields by name instead of
 * guessing pixels.
 *
 * Windows: a small C# helper compiled by PowerShell (Windows ships the compiler, nothing to install),
 * kept running for speed. Emergency stop: move the mouse into the top-left corner of the main screen.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { providedElsewhere } from "./pi-tools.ts";

const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const HELPER_DIR = join(AGENT_DIR, "sway-pc");

export const CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

public static class SwayPc {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("user32.dll")] static extern short VkKeyScan(char c);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  delegate bool EnumProc(IntPtr h, IntPtr l);

  struct POINT { public int X, Y; }
  struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  const uint MOUSE_MOVE = 0x1, L_DOWN = 0x2, L_UP = 0x4, R_DOWN = 0x8, R_UP = 0x10, M_DOWN = 0x20, M_UP = 0x40, WHEEL = 0x800, HWHEEL = 0x1000;
  const uint K_EXT = 0x1, K_UP = 0x2, K_UNI = 0x4;

  static JavaScriptSerializer J = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
  // Where the last screenshot came from, so coordinates the model gives (in that picture) map back to the screen.
  static double shotScale = 1; static int shotLeft = 0, shotTop = 0;
  static List<AutomationElement> lastEls = new List<AutomationElement>();

  public static void Init() { try { SetProcessDPIAware(); } catch { } }

  public static string Run(string b64) {
    var res = new Dictionary<string, object>();
    try {
      var line = Encoding.UTF8.GetString(Convert.FromBase64String(b64));
      var c = J.Deserialize<Dictionary<string, object>>(line);
      res["ok"] = true;
      res["r"] = Do(c);
    } catch (Exception e) {
      res["ok"] = false;
      res["error"] = (e.InnerException ?? e).Message;
    }
    return Convert.ToBase64String(Encoding.UTF8.GetBytes(J.Serialize(res)));
  }

  static string S(Dictionary<string, object> c, string k, string d = "") { object v; return c.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : d; }
  static int I(Dictionary<string, object> c, string k, int d = 0) { object v; return c.TryGetValue(k, out v) && v != null ? Convert.ToInt32(v) : d; }
  static bool B(Dictionary<string, object> c, string k) { object v; return c.TryGetValue(k, out v) && v is bool && (bool)v; }

  static void Guard() {
    POINT p; GetCursorPos(out p);
    var b = Screen.PrimaryScreen.Bounds;
    if (p.X <= b.Left + 1 && p.Y <= b.Top + 1) throw new Exception("Emergency stop: the mouse is in the top-left corner of the main screen. Ask the user before doing anything else on the PC.");
  }

  static object Do(Dictionary<string, object> c) {
    string a = S(c, "action");
    switch (a) {
      case "ping": return "pong";
      case "screenshot": return Shot(I(c, "screen", -1), I(c, "max", 1280));
      case "screens": return Screen.AllScreens.Select((s, i) => new Dictionary<string, object> { { "index", i }, { "primary", s.Primary }, { "x", s.Bounds.X }, { "y", s.Bounds.Y }, { "w", s.Bounds.Width }, { "h", s.Bounds.Height } }).ToList();
      case "cursor": { POINT p; GetCursorPos(out p); return new Dictionary<string, object> { { "x", (int)((p.X - shotLeft) * shotScale) }, { "y", (int)((p.Y - shotTop) * shotScale) } }; }
      case "move": Guard(); MoveTo(c); return "moved";
      case "click": Guard(); MoveTo(c); Click(S(c, "button", "left"), Math.Max(1, I(c, "count", 1))); return "clicked";
      case "drag": {
        Guard(); MoveTo(c); Thread.Sleep(60); Mouse(L_DOWN, 0);
        int tx = I(c, "toX"), ty = I(c, "toY"); var t = Map(tx, ty);
        var start = Cursor.Position;
        for (int i = 1; i <= 15; i++) { SetCursorPos(start.X + (t.X - start.X) * i / 15, start.Y + (t.Y - start.Y) * i / 15); Thread.Sleep(12); }
        Thread.Sleep(60); Mouse(L_UP, 0); return "dragged";
      }
      case "scroll": {
        Guard(); if (c.ContainsKey("x")) MoveTo(c);
        int amt = I(c, "amount", 5); string dir = S(c, "direction", "down");
        if (dir == "left" || dir == "right") Mouse(HWHEEL, (dir == "right" ? 1 : -1) * 120 * amt);
        else Mouse(WHEEL, (dir == "up" ? 1 : -1) * 120 * amt);
        return "scrolled";
      }
      case "type": Guard(); TypeText(S(c, "text")); return "typed";
      case "key": Guard(); Keys(S(c, "keys")); return "pressed";
      case "windows": return Windows();
      case "focus": return Focus(S(c, "window"));
      case "window": return WindowCmd(S(c, "window"), S(c, "state"));
      case "elements": return Elements(S(c, "window"), I(c, "max", 200), S(c, "filter"));
      case "click_element": {
        Guard(); var e = El(I(c, "index"));
        if (B(c, "invoke")) { object p; if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { ((InvokePattern)p).Invoke(); return "invoked"; } }
        var r = e.Current.BoundingRectangle; SetCursorPos((int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2)); Thread.Sleep(40);
        Click(S(c, "button", "left"), Math.Max(1, I(c, "count", 1))); return "clicked";
      }
      case "set_value": {
        Guard(); var e = El(I(c, "index")); object p;
        if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) { ((ValuePattern)p).SetValue(S(c, "text")); return "set"; }
        e.SetFocus(); Thread.Sleep(60); Keys("ctrl+a"); TypeText(S(c, "text")); return "typed";
      }
      case "open": return Open(S(c, "target"), S(c, "args"));
      case "clipboard_get": return Sta(() => Clipboard.ContainsText() ? Clipboard.GetText() : "");
      case "clipboard_set": Sta(() => { Clipboard.SetText(S(c, "text")); return ""; }); return "copied";
      case "wait": Thread.Sleep(Math.Min(30000, Math.Max(0, I(c, "ms", 500)))); return "waited";
      default: throw new Exception("Unknown action " + a);
    }
  }

  static object Sta(Func<object> f) {
    object r = null; Exception err = null;
    var t = new Thread(() => { try { r = f(); } catch (Exception e) { err = e; } });
    t.SetApartmentState(ApartmentState.STA); t.Start(); t.Join();
    if (err != null) throw err; return r;
  }

  static Point Map(int x, int y) { return new Point(shotLeft + (int)Math.Round(x / shotScale), shotTop + (int)Math.Round(y / shotScale)); }
  static void MoveTo(Dictionary<string, object> c) {
    if (!c.ContainsKey("x")) return;
    var p = Map(I(c, "x"), I(c, "y"));
    SetCursorPos(p.X, p.Y); Thread.Sleep(30);
  }

  static void Mouse(uint flags, int data) {
    var inp = new INPUT[1]; inp[0].type = 0; inp[0].u.mi.dwFlags = flags; inp[0].u.mi.mouseData = (uint)data;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }
  static void Click(string button, int count) {
    uint d = L_DOWN, u = L_UP;
    if (button == "right") { d = R_DOWN; u = R_UP; } else if (button == "middle") { d = M_DOWN; u = M_UP; }
    for (int i = 0; i < count; i++) { Mouse(d, 0); Thread.Sleep(20); Mouse(u, 0); Thread.Sleep(60); }
  }

  static void TypeText(string t) {
    foreach (char ch in t.Replace("\r\n", "\n")) {
      if (ch == '\n') { Tap(0x0D, false); continue; }
      if (ch == '\t') { Tap(0x09, false); continue; }
      var inp = new INPUT[2];
      inp[0].type = 1; inp[0].u.ki.wScan = ch; inp[0].u.ki.dwFlags = K_UNI;
      inp[1].type = 1; inp[1].u.ki.wScan = ch; inp[1].u.ki.dwFlags = K_UNI | K_UP;
      SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
      Thread.Sleep(4);
    }
  }

  static readonly Dictionary<string, byte> VK = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase) {
    {"ctrl",0x11},{"control",0x11},{"shift",0x10},{"alt",0x12},{"win",0x5B},{"windows",0x5B},{"cmd",0x5B},{"super",0x5B},{"meta",0x5B},
    {"enter",0x0D},{"return",0x0D},{"tab",0x09},{"esc",0x1B},{"escape",0x1B},{"backspace",0x08},{"delete",0x2E},{"del",0x2E},{"insert",0x2D},
    {"home",0x24},{"end",0x23},{"pageup",0x21},{"pagedown",0x22},{"up",0x26},{"down",0x28},{"left",0x25},{"right",0x27},{"space",0x20},
    {"printscreen",0x2C},{"capslock",0x14},{"menu",0x5D},{"apps",0x5D},{"volumeup",0xAF},{"volumedown",0xAE},{"mute",0xAD},{"playpause",0xB3},
    {"minus",0xBD},{"plus",0xBB},{"equals",0xBB},{"comma",0xBC},{"period",0xBE},{"slash",0xBF},{"backslash",0xDC},{"semicolon",0xBA},{"quote",0xDE},{"backtick",0xC0},{"lbracket",0xDB},{"rbracket",0xDD}
  };
  static readonly HashSet<byte> EXT = new HashSet<byte> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5D };

  static byte Vk(string k) {
    byte v; if (VK.TryGetValue(k, out v)) return v;
    if (k.Length >= 2 && (k[0] == 'f' || k[0] == 'F')) { int n; if (int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 24) return (byte)(0x6F + n); }
    if (k.Length == 1) { char ch = char.ToUpperInvariant(k[0]); if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) return (byte)ch; return (byte)(VkKeyScan(k[0]) & 0xFF); }
    throw new Exception("Unknown key '" + k + "'");
  }
  static void Tap(byte vk, bool hold) { uint f = EXT.Contains(vk) ? K_EXT : 0; keybd_event(vk, 0, f, UIntPtr.Zero); if (!hold) { Thread.Sleep(15); keybd_event(vk, 0, f | K_UP, UIntPtr.Zero); } }
  static void Keys(string combo) {
    foreach (var chord in combo.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)) {
      var parts = chord.Split('+').Where(p => p.Length > 0).Select(Vk).ToList();
      foreach (var p in parts) { keybd_event(p, 0, EXT.Contains(p) ? K_EXT : 0, UIntPtr.Zero); Thread.Sleep(15); }
      for (int i = parts.Count - 1; i >= 0; i--) { keybd_event(parts[i], 0, (EXT.Contains(parts[i]) ? K_EXT : 0) | K_UP, UIntPtr.Zero); Thread.Sleep(10); }
      Thread.Sleep(40);
    }
  }

  static object Shot(int screen, int max) {
    Rectangle b;
    if (screen == -2) b = SystemInformation.VirtualScreen;
    else { var all = Screen.AllScreens; b = (screen >= 0 && screen < all.Length ? all[screen] : Screen.PrimaryScreen).Bounds; }
    using (var bmp = new Bitmap(b.Width, b.Height, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(bmp)) {
        g.CopyFromScreen(b.Left, b.Top, 0, 0, b.Size, CopyPixelOperation.SourceCopy);
        POINT p; GetCursorPos(out p);
        int cx = p.X - b.Left, cy = p.Y - b.Top;
        if (cx >= 0 && cy >= 0 && cx < b.Width && cy < b.Height) {
          using (var pen = new Pen(Color.FromArgb(230, 255, 40, 80), 3)) { g.DrawEllipse(pen, cx - 9, cy - 9, 18, 18); g.DrawLine(pen, cx - 14, cy, cx + 14, cy); g.DrawLine(pen, cx, cy - 14, cx, cy + 14); }
        }
      }
      double scale = Math.Min(1.0, (double)Math.Max(320, max) / b.Width);
      int w = (int)(b.Width * scale), h = (int)(b.Height * scale);
      using (var outBmp = new Bitmap(w, h)) {
        using (var g2 = Graphics.FromImage(outBmp)) { g2.InterpolationMode = InterpolationMode.HighQualityBicubic; g2.DrawImage(bmp, 0, 0, w, h); }
        var enc = ImageCodecInfo.GetImageEncoders().First(e => e.MimeType == "image/jpeg");
        var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 72L);
        using (var ms = new MemoryStream()) {
          outBmp.Save(ms, enc, ps);
          shotScale = scale; shotLeft = b.Left; shotTop = b.Top;
          return new Dictionary<string, object> { { "data", Convert.ToBase64String(ms.ToArray()) }, { "w", w }, { "h", h }, { "screenW", b.Width }, { "screenH", b.Height }, { "screens", Screen.AllScreens.Length } };
        }
      }
    }
  }

  class Win { public IntPtr H; public string Title, Proc; public RECT R; public bool Min; }
  static List<Win> ListWins() {
    var list = new List<Win>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      int n = GetWindowTextLength(h); if (n == 0) return true;
      var sb = new StringBuilder(n + 1); GetWindowText(h, sb, sb.Capacity);
      RECT r; GetWindowRect(h, out r); bool min = IsIconic(h);
      if (!min && (r.R - r.L < 40 || r.B - r.T < 30)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); string pn = "";
      try { pn = Process.GetProcessById((int)pid).ProcessName; } catch { }
      list.Add(new Win { H = h, Title = sb.ToString(), Proc = pn, R = r, Min = min });
      return true;
    }, IntPtr.Zero);
    return list;
  }
  static object Windows() {
    var fg = GetForegroundWindow();
    return ListWins().Select(w => new Dictionary<string, object> { { "id", w.H.ToInt64() }, { "title", w.Title }, { "process", w.Proc }, { "minimized", w.Min }, { "focused", w.H == fg }, { "x", w.R.L }, { "y", w.R.T }, { "w", w.R.R - w.R.L }, { "h", w.R.B - w.R.T } }).ToList();
  }
  static IntPtr FindWin(string q) {
    if (string.IsNullOrEmpty(q)) return GetForegroundWindow();
    long id; if (long.TryParse(q, out id)) return new IntPtr(id);
    var all = ListWins();
    var w = all.FirstOrDefault(x => x.Title.Equals(q, StringComparison.OrdinalIgnoreCase))
         ?? all.FirstOrDefault(x => x.Title.IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0)
         ?? all.FirstOrDefault(x => x.Proc.Equals(q, StringComparison.OrdinalIgnoreCase) || x.Proc.IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0);
    if (w == null) throw new Exception("No open window matches '" + q + "'. Use action windows to list them, or open the app first.");
    return w.H;
  }
  static object Focus(string q) {
    var h = FindWin(q);
    if (IsIconic(h)) ShowWindow(h, 9);
    uint fgPid; uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out fgPid), me = GetCurrentThreadId();
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, K_UP, UIntPtr.Zero);
    AttachThreadInput(me, fgThread, true); BringWindowToTop(h); SetForegroundWindow(h); AttachThreadInput(me, fgThread, false);
    Thread.Sleep(150);
    var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
    return GetForegroundWindow() == h ? "focused: " + sb : "asked Windows to focus '" + sb + "' (it may be flashing in the taskbar)";
  }
  static object WindowCmd(string q, string state) {
    var h = FindWin(q);
    switch (state) {
      case "minimize": ShowWindow(h, 6); break;
      case "maximize": ShowWindow(h, 3); break;
      case "restore": ShowWindow(h, 9); break;
      case "close": PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); break;
      default: throw new Exception("state must be minimize, maximize, restore or close");
    }
    return state + "d";
  }

  static AutomationElement El(int i) {
    if (i < 1 || i > lastEls.Count) throw new Exception("No element " + i + ". List elements again: numbers change when the window changes.");
    return lastEls[i - 1];
  }
  static readonly HashSet<ControlType> USEFUL = new HashSet<ControlType> {
    ControlType.Button, ControlType.Edit, ControlType.MenuItem, ControlType.ListItem, ControlType.Hyperlink, ControlType.TabItem, ControlType.CheckBox,
    ControlType.ComboBox, ControlType.TreeItem, ControlType.RadioButton, ControlType.Document, ControlType.SplitButton, ControlType.MenuBar, ControlType.Menu,
    ControlType.Slider, ControlType.Spinner, ControlType.DataItem, ControlType.Text, ControlType.Header, ControlType.HeaderItem, ControlType.ToolBar
  };
  static object Elements(string q, int max, string filter) {
    var h = FindWin(q);
    var root = AutomationElement.FromHandle(h);
    var sw = Stopwatch.StartNew();
    var walker = TreeWalker.ControlViewWalker;
    var queue = new Queue<KeyValuePair<AutomationElement, int>>();
    queue.Enqueue(new KeyValuePair<AutomationElement, int>(root, 0));
    lastEls = new List<AutomationElement>();
    var outList = new List<string>();
    while (queue.Count > 0 && lastEls.Count < max && sw.ElapsedMilliseconds < 5000) {
      var kv = queue.Dequeue(); var e = kv.Key;
      try {
        var cur = e.Current;
        var r = cur.BoundingRectangle;
        string name = (cur.Name ?? "").Replace("\n", " ").Trim();
        if (name.Length > 70) name = name.Substring(0, 70) + "…";
        bool useful = USEFUL.Contains(cur.ControlType) && !r.IsEmpty && r.Width > 1 && r.Height > 1 && !cur.IsOffscreen && (name.Length > 0 || cur.ControlType == ControlType.Edit || cur.ControlType == ControlType.Button);
        if (useful && (string.IsNullOrEmpty(filter) || name.IndexOf(filter, StringComparison.OrdinalIgnoreCase) >= 0)) {
          string val = "";
          object p; if (cur.ControlType == ControlType.Edit && e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) { val = ((ValuePattern)p).Current.Value ?? ""; if (val.Length > 50) val = val.Substring(0, 50) + "…"; }
          lastEls.Add(e);
          int cx = (int)((r.X + r.Width / 2 - shotLeft) * shotScale), cy = (int)((r.Y + r.Height / 2 - shotTop) * shotScale);
          outList.Add("[" + lastEls.Count + "] " + cur.ControlType.ProgrammaticName.Replace("ControlType.", "") + " \"" + name + "\"" + (val.Length > 0 ? " = \"" + val + "\"" : "") + (cur.IsEnabled ? "" : " (disabled)") + " @" + cx + "," + cy);
        }
        if (kv.Value < 25) { var ch = walker.GetFirstChild(e); while (ch != null) { queue.Enqueue(new KeyValuePair<AutomationElement, int>(ch, kv.Value + 1)); ch = walker.GetNextSibling(ch); } }
      } catch { }
    }
    var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
    return "Window: " + sb + "\n" + (outList.Count == 0 ? "(no accessible elements; use a screenshot instead)" : string.Join("\n", outList)) + (sw.ElapsedMilliseconds >= 5000 ? "\n(stopped after 5s; use filter to narrow)" : "");
  }

  static object Open(string target, string args) {
    if (string.IsNullOrWhiteSpace(target)) throw new Exception("open needs a target: an app name, a file or folder path, or a URL");
    try {
      var p = Process.Start(new ProcessStartInfo(target, args ?? "") { UseShellExecute = true });
      return "opened " + target + (p != null ? " (pid " + p.Id + ")" : "");
    } catch (Exception first) {
      // Not on PATH: look for a Start menu shortcut with that name.
      var dirs = new[] { Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu), Environment.GetFolderPath(Environment.SpecialFolder.StartMenu) };
      var hits = dirs.Where(Directory.Exists).SelectMany(d => { try { return Directory.GetFiles(d, "*.lnk", SearchOption.AllDirectories); } catch { return new string[0]; } })
        .Where(f => Path.GetFileNameWithoutExtension(f).IndexOf(target, StringComparison.OrdinalIgnoreCase) >= 0)
        .OrderBy(f => Path.GetFileNameWithoutExtension(f).Length).ToList();
      if (hits.Count == 0) throw new Exception("Couldn't open '" + target + "': " + first.Message + ". No Start menu app matches that name either.");
      Process.Start(new ProcessStartInfo(hits[0], args ?? "") { UseShellExecute = true });
      return "opened " + Path.GetFileNameWithoutExtension(hits[0]) + " from the Start menu";
    }
  }
}
`;

export const PS_HOST = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
$refs = @(
  [System.Drawing.Bitmap].Assembly.Location,
  [System.Windows.Forms.Screen].Assembly.Location,
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location,
  [System.Web.Script.Serialization.JavaScriptSerializer].Assembly.Location,
  [System.Linq.Enumerable].Assembly.Location,
  [System.Diagnostics.Process].Assembly.Location
)
try {
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'SwayPc.cs'))) -ReferencedAssemblies $refs
} catch {
  [Console]::Out.WriteLine('FATAL ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.Exception.Message)))
  exit 1
}
[SwayPc]::Init()
[Console]::Out.WriteLine('READY')
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($null -eq $l) { break }
  [Console]::Out.WriteLine([SwayPc]::Run($l))
}
`;

class PcHost {
	private proc: ChildProcess | null = null;
	private ready: Promise<void> | null = null;
	private queue: ((line: string) => void)[] = [];

	start(): Promise<void> {
		if (this.ready && this.proc && this.proc.exitCode === null) return this.ready;
		mkdirSync(HELPER_DIR, { recursive: true });
		writeFileSync(join(HELPER_DIR, "SwayPc.cs"), CSHARP);
		writeFileSync(join(HELPER_DIR, "host.ps1"), PS_HOST);
		const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", join(HELPER_DIR, "host.ps1")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
		this.proc = proc;
		let errText = "";
		proc.stderr!.on("data", (d) => { errText = (errText + d).slice(-2000); });
		const rl = createInterface({ input: proc.stdout! });
		this.ready = new Promise((res, rej) => {
			const t = setTimeout(() => rej(new Error("PC control helper didn't start within 60s" + (errText ? `: ${errText}` : ""))), 60000);
			rl.on("line", (line) => {
				if (line === "READY") { clearTimeout(t); res(); return; }
				if (line.startsWith("FATAL ")) { clearTimeout(t); rej(new Error("PC control helper failed to compile: " + Buffer.from(line.slice(6), "base64").toString("utf8"))); return; }
				const next = this.queue.shift();
				if (next) next(line);
			});
			proc.on("exit", (code) => {
				clearTimeout(t);
				rej(new Error(`PC control helper exited (${code})${errText ? `: ${errText.trim()}` : ""}`));
				for (const q of this.queue.splice(0)) q(Buffer.from(JSON.stringify({ ok: false, error: `PC control helper exited (${code})` })).toString("base64"));
				this.proc = null;
				this.ready = null;
			});
		});
		this.ready.catch(() => {});
		return this.ready;
	}

	async call(cmd: Record<string, unknown>, timeout = 45000): Promise<any> {
		if (process.platform !== "win32") throw new Error("PC control currently works on Windows only. On this system, use bash for commands and the browser tool for websites.");
		await this.start();
		const line = await new Promise<string>((res, rej) => {
			const t = setTimeout(() => rej(new Error(`PC action '${cmd.action}' took longer than ${timeout / 1000}s`)), timeout);
			this.queue.push((l) => { clearTimeout(t); res(l); });
			this.proc!.stdin!.write(Buffer.from(JSON.stringify(cmd), "utf8").toString("base64") + "\n");
		});
		const r = JSON.parse(Buffer.from(line, "base64").toString("utf8"));
		if (!r.ok) throw new Error(r.error);
		return r.r;
	}

	stop() { try { this.proc?.kill(); } catch {} this.proc = null; this.ready = null; }
}

const host = new PcHost();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const canSee = (ctx: any) => !ctx?.model || !Array.isArray(ctx.model.input) || ctx.model.input.includes("image");

async function look(ctx: any, note: string, window?: string) {
	if (canSee(ctx)) {
		const s = await host.call({ action: "screenshot", max: 1366 });
		return {
			content: [
				{ type: "image", data: s.data, mimeType: "image/jpeg" },
				{ type: "text", text: `${note}\nScreenshot ${s.w}x${s.h} of the main screen (${s.screens} screen${s.screens > 1 ? "s" : ""}); the red ring is the mouse. Use coordinates in this picture.` },
			],
		};
	}
	// Text-only model: describe the screen through UI Automation instead.
	await host.call({ action: "screenshot", max: 1366 }).catch(() => {});
	const els = await host.call({ action: "elements", window: window || "", max: 120 });
	return { content: [{ type: "text", text: `${note}\n(This model can't see images, so here are the window's controls with their positions.)\n${els}` }] };
}

export default function piPc(pi: any) {
	pi.on("session_shutdown", async () => host.stop());

	if (providedElsewhere("computer", "pi-pc.ts")) return;
	pi.registerTool({
		name: "computer",
		label: "Use the PC",
		description:
			"Use the user's Windows PC like a person: see the screen, move and click the mouse, type, press keys and shortcuts, scroll, drag, list and focus windows, read a window's controls by name (UI Automation), open apps, files, folders and URLs, and use the clipboard. Coordinates are in the latest screenshot. Prefer 'elements' + 'click_element' (exact) over clicking pixels, and bash/PowerShell for anything a command can do faster.",
		promptSnippet: "Control the user's PC: screen, mouse, keyboard, windows and apps",
		promptGuidelines: [
			"Use computer for desktop apps and anything that needs the GUI. Use bash/PowerShell for files and commands, and the browser tool for websites, since both are faster and more reliable than clicking.",
			"Look before you act: take a screenshot (or list elements) first, and check the result after each important step.",
			"Find controls by name with action 'elements' and click them with 'click_element'; fall back to coordinates from the latest screenshot.",
			"Don't close or minimize the user's other windows unless the task needs it. Ask with ask_user before anything destructive or irreversible (deleting, sending, buying, publishing).",
			"If an action fails with 'Emergency stop', the user moved the mouse to the top-left corner: stop and ask them before touching the PC again.",
		],
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				action: {
					type: "string",
					enum: ["screenshot", "click", "double_click", "right_click", "move", "drag", "scroll", "type", "key", "windows", "focus", "window", "elements", "click_element", "set_value", "open", "clipboard_get", "clipboard_set", "wait", "cursor", "screens"],
				},
				x: { type: "number", description: "X in the latest screenshot" },
				y: { type: "number", description: "Y in the latest screenshot" },
				toX: { type: "number", description: "drag: end X" },
				toY: { type: "number", description: "drag: end Y" },
				text: { type: "string", description: "type/set_value/clipboard_set: the text" },
				keys: { type: "string", description: "key: e.g. 'ctrl+s', 'alt+tab', 'win+r', 'enter', 'ctrl+shift+esc'. Space-separate several chords." },
				direction: { type: "string", enum: ["up", "down", "left", "right"] },
				amount: { type: "number", description: "scroll: notches (default 5)" },
				window: { type: "string", description: "Window title (or part), process name, or id from 'windows'. Empty = the focused window." },
				state: { type: "string", enum: ["minimize", "maximize", "restore", "close"], description: "window: what to do" },
				index: { type: "number", description: "click_element/set_value: element number from 'elements'" },
				filter: { type: "string", description: "elements: only controls whose name contains this" },
				target: { type: "string", description: "open: app name (e.g. 'notepad', 'Visual Studio Code'), file/folder path, or URL" },
				args: { type: "string", description: "open: command-line arguments" },
				ms: { type: "number", description: "wait: milliseconds" },
				look: { type: "boolean", description: "Return a screenshot after the action (default true for actions that change the screen)" },
			},
			required: ["action"],
		},
		async execute(_id: string, p: any, _signal: any, _u: any, ctx: any) {
			const a = p.action;
			const after = async (note: string) => (p.look === false ? { content: [{ type: "text", text: note }] } : (await sleep(350), look(ctx, note, p.window)));
			switch (a) {
				case "screenshot": return look(ctx, "Current screen.", p.window);
				case "click": await host.call({ action: "click", x: p.x, y: p.y, button: "left", count: 1 }); return after(`Clicked at ${p.x},${p.y}.`);
				case "double_click": await host.call({ action: "click", x: p.x, y: p.y, button: "left", count: 2 }); return after(`Double-clicked at ${p.x},${p.y}.`);
				case "right_click": await host.call({ action: "click", x: p.x, y: p.y, button: "right", count: 1 }); return after(`Right-clicked at ${p.x},${p.y}.`);
				case "move": await host.call({ action: "move", x: p.x, y: p.y }); return { content: [{ type: "text", text: `Mouse at ${p.x},${p.y}.` }] };
				case "drag": await host.call({ action: "drag", x: p.x, y: p.y, toX: p.toX, toY: p.toY }); return after(`Dragged from ${p.x},${p.y} to ${p.toX},${p.toY}.`);
				case "scroll": await host.call({ action: "scroll", ...(p.x != null ? { x: p.x, y: p.y } : {}), direction: p.direction || "down", amount: p.amount || 5 }); return after(`Scrolled ${p.direction || "down"}.`);
				case "type": await host.call({ action: "type", text: String(p.text ?? "") }, 120000); return after(`Typed ${String(p.text ?? "").length} characters.`);
				case "key": await host.call({ action: "key", keys: String(p.keys || p.text || "") }); return after(`Pressed ${p.keys || p.text}.`);
				case "open": {
					const r = await host.call({ action: "open", target: p.target || p.text, args: p.args || "" });
					await sleep(1500);
					return after(String(r));
				}
				case "focus": { const r = await host.call({ action: "focus", window: p.window || "" }); return after(String(r)); }
				case "window": { const r = await host.call({ action: "window", window: p.window || "", state: p.state }); return after(`Window ${r}.`); }
				case "windows": {
					const list: any[] = await host.call({ action: "windows" });
					return { content: [{ type: "text", text: list.map((w) => `${w.focused ? "▶ " : "  "}[${w.id}] ${w.title} — ${w.process}${w.minimized ? " (minimized)" : ` @${w.x},${w.y} ${w.w}x${w.h}`}`).join("\n") || "(no windows)" }] };
				}
				case "elements": return { content: [{ type: "text", text: String(await host.call({ action: "elements", window: p.window || "", filter: p.filter || "", max: 200 }, 30000)) }] };
				case "click_element": await host.call({ action: "click_element", index: p.index }); return after(`Clicked element ${p.index}.`);
				case "set_value": await host.call({ action: "set_value", index: p.index, text: String(p.text ?? "") }); return after(`Set element ${p.index}.`);
				case "clipboard_get": return { content: [{ type: "text", text: String(await host.call({ action: "clipboard_get" })) || "(clipboard has no text)" }] };
				case "clipboard_set": await host.call({ action: "clipboard_set", text: String(p.text ?? "") }); return { content: [{ type: "text", text: "Copied to the clipboard." }] };
				case "wait": await host.call({ action: "wait", ms: p.ms || 1000 }); return after(`Waited ${p.ms || 1000} ms.`);
				case "cursor": return { content: [{ type: "text", text: JSON.stringify(await host.call({ action: "cursor" })) }] };
				case "screens": return { content: [{ type: "text", text: JSON.stringify(await host.call({ action: "screens" }), null, 1) }] };
				default: throw new Error(`Unknown action ${a}`);
			}
		},
	});
}
