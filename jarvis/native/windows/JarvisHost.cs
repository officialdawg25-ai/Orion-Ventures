// JarvisHost: the only component that touches Windows. It runs as the signed-in user, opens no network port,
// and talks to the desktop app over its own stdin/stdout. It accepts a fixed list of operations; there is no
// operation that runs a command line. It exits when the app's pipe closes.
// Written for C# 5 so that the compiler included with Windows (.NET Framework 4.x csc.exe) can build it.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class JarvisHost {
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
  static StreamWriter output;
  static readonly BlockingCollection<Dictionary<string, object>> work = new BlockingCollection<Dictionary<string, object>>();
  static volatile bool buttonDown;

  static void Main() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch { } }
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    var t = new Thread(Work) { IsBackground = true }; t.SetApartmentState(ApartmentState.STA); t.Start(); // Shell and audio COM need STA
    string line;
    while ((line = input.ReadLine()) != null) {
      if (line.Length == 0) continue;
      try {
        if (line[0] != '{') { Fast(line); continue; } // pointer messages never wait behind slow requests
        work.Add(Json.Deserialize<Dictionary<string, object>>(line));
      } catch { }
    }
    if (buttonDown) Mouse(0, 0, 0, MOUSEEVENTF_LEFTUP); // never leave the button stuck
  }

  static void Fast(string line) {
    var p = line.Split(' ');
    if (p[0] == "p" && p.Length == 3) { double x = D(p[1]), y = D(p[2]); Mouse((int)Math.Round(Clamp(x) * 65535), (int)Math.Round(Clamp(y) * 65535), 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE); }
    else if (p[0] == "b" && p.Length == 2) { bool down = p[1] == "1"; if (down == buttonDown) return; buttonDown = down; Mouse(0, 0, 0, down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP); }
    else if (p[0] == "w" && p.Length == 3) { int dx = (int)D(p[1]), dy = (int)D(p[2]); if (dy != 0) Mouse(0, 0, dy, MOUSEEVENTF_WHEEL); if (dx != 0) Mouse(0, 0, dx, MOUSEEVENTF_HWHEEL); }
  }
  static double D(string s) { return double.Parse(s, CultureInfo.InvariantCulture); }
  static double Clamp(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  static void Work() {
    foreach (var m in work.GetConsumingEnumerable()) {
      var r = new Dictionary<string, object>(); r["i"] = m.ContainsKey("i") ? m["i"] : 0;
      try { r["r"] = Handle((string)m["op"], m.ContainsKey("a") ? m["a"] as Dictionary<string, object> ?? new Dictionary<string, object>() : new Dictionary<string, object>()); }
      catch (Exception e) { r["e"] = e.Message.Trim(); }
      output.WriteLine(Json.Serialize(r));
    }
  }
  static int I(Dictionary<string, object> a, string k) { return Convert.ToInt32(a[k], CultureInfo.InvariantCulture); }
  static string S(Dictionary<string, object> a, string k) { return Convert.ToString(a[k], CultureInfo.InvariantCulture); }

  static object Handle(string op, Dictionary<string, object> a) {
    switch (op) {
      case "ping": return new { ok = true, os = Environment.OSVersion.VersionString };
      case "volume.get": return Audio.Get();
      case "volume.set": Audio.Set(Math.Max(0, Math.Min(100, I(a, "level")))); return true;
      case "volume.mute": Audio.Mute(Convert.ToBoolean(a["muted"])); return true;
      case "brightness.get": return Brightness.Get();
      case "brightness.set": Brightness.Set(Math.Max(0, Math.Min(100, I(a, "level")))); return true;
      case "windows": return Win.List();
      case "window.focus": Win.Focus(Win.H(S(a, "id"))); return true;
      case "window.state": Win.State(Win.H(S(a, "id")), S(a, "state")); return true;
      case "window.close": PostMessage(Win.H(S(a, "id")), 0x0010, IntPtr.Zero, IntPtr.Zero); return true;
      case "apps": return Apps.List();
      case "launch": Apps.Launch(S(a, "id"), a.ContainsKey("args") ? ((System.Collections.IEnumerable)a["args"]).Cast<object>().Select(x => Convert.ToString(x)).ToArray() : new string[0]); return true;
      case "processes": return Procs();
      case "power": return Power();
      case "events": return Events();
      case "screenshot": Shot(S(a, "path")); return true;
      case "key": Keys_.Press(S(a, "key")); return true;
      case "text": Keys_.Text(S(a, "text")); return true;
      case "media": Keys_.Media(S(a, "action")); return true;
      case "playing": return Audio.Playing();
      case "power.do": PowerDo(S(a, "action")); return true;
      default: throw new Exception("unknown operation");
    }
  }

  // ---- audio -------------------------------------------------------------------------------------------
  static class Audio {
    static IAudioEndpointVolume Open() { return Get<IAudioEndpointVolume>("5CDF2C82-841E-4546-9722-0CF74078229A"); }
    static T Get<T>(string id) where T : class {
      var en = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
      IMMDevice dev; int hr = en.GetDefaultAudioEndpoint(0, 1, out dev);
      if (hr != 0 || dev == null) return null;
      object o; var iid = new Guid(id);
      Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
      return (T)o;
    }
    /// Listens to the level of the output for up to 0.6 s, so that a pause between two notes is not mistaken for silence.
    public static object Playing() {
      var m = Get<IAudioMeterInformation>("C02216F6-8C67-4B5B-9D00-D008E73E0064"); if (m == null) return null;
      for (int i = 0; i < 12; i++) { float p; if (m.GetPeakValue(out p) == 0 && p > 0.0005f) return true; Thread.Sleep(50); }
      return false;
    }
    public static object Get() {
      var v = Open(); if (v == null) return new { available = false, level = 0, muted = false };
      float f; bool m; Marshal.ThrowExceptionForHR(v.GetMasterVolumeLevelScalar(out f)); Marshal.ThrowExceptionForHR(v.GetMute(out m));
      return new { available = true, level = (int)Math.Round(f * 100), muted = m };
    }
    public static void Set(int level) { var v = Need(); var g = Guid.Empty; Marshal.ThrowExceptionForHR(v.SetMasterVolumeLevelScalar(level / 100f, ref g)); }
    public static void Mute(bool m) { var v = Need(); var g = Guid.Empty; int hr = v.SetMute(m, ref g); if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
    static IAudioEndpointVolume Need() { var v = Open(); if (v == null) throw new Exception("there is no audio output device"); return v; }
  }
  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float v); }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr col); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr n); [PreserveSig] int UnregisterControlChangeNotify(IntPtr n); [PreserveSig] int GetChannelCount(out uint c);
    [PreserveSig] int SetMasterVolumeLevel(float db, ref Guid ctx); [PreserveSig] int SetMasterVolumeLevelScalar(float v, ref Guid ctx);
    [PreserveSig] int GetMasterVolumeLevel(out float db); [PreserveSig] int GetMasterVolumeLevelScalar(out float v);
    [PreserveSig] int SetChannelVolumeLevel(uint c, float db, ref Guid ctx); [PreserveSig] int SetChannelVolumeLevelScalar(uint c, float v, ref Guid ctx);
    [PreserveSig] int GetChannelVolumeLevel(uint c, out float db); [PreserveSig] int GetChannelVolumeLevelScalar(uint c, out float v);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
  }

  // ---- brightness: laptop panels through WMI, external monitors through DDC/CI ----------------------------
  static class Brightness {
    static int? Wmi() { try { using (var s = new ManagementObjectSearcher(@"root\wmi", "SELECT CurrentBrightness FROM WmiMonitorBrightness WHERE Active=TRUE")) foreach (ManagementObject o in s.Get()) return Convert.ToInt32(o["CurrentBrightness"]); } catch { } return null; }
    static T Ddc<T>(Func<IntPtr, T> f, T none) {
      var mon = MonitorFromPoint(new POINT(), 1); uint n;
      if (!GetNumberOfPhysicalMonitorsFromHMONITOR(mon, out n) || n == 0) return none;
      var arr = new PHYSICAL_MONITOR[n]; if (!GetPhysicalMonitorsFromHMONITOR(mon, n, arr)) return none;
      try { return f(arr[0].h); } finally { DestroyPhysicalMonitors(n, arr); }
    }
    public static object Get() {
      var w = Wmi(); if (w != null) return new { available = true, level = w.Value };
      int l = Ddc(h => { uint lo, cur, hi; return GetMonitorBrightness(h, out lo, out cur, out hi) && hi > lo ? (int)Math.Round(100.0 * (cur - lo) / (hi - lo)) : -1; }, -1);
      return new { available = l >= 0, level = Math.Max(0, l) };
    }
    public static void Set(int level) {
      if (Wmi() != null) { using (var s = new ManagementObjectSearcher(@"root\wmi", "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active=TRUE")) foreach (ManagementObject o in s.Get()) { o.InvokeMethod("WmiSetBrightness", new object[] { (uint)0, (byte)level }); return; } }
      if (!Ddc(h => { uint lo, cur, hi; return GetMonitorBrightness(h, out lo, out cur, out hi) && SetMonitorBrightness(h, lo + (uint)Math.Round((hi - lo) * level / 100.0)); }, false)) throw new Exception("this display does not allow software brightness control");
    }
  }

  // ---- windows -------------------------------------------------------------------------------------------
  static class Win {
    public static IntPtr H(string id) { var h = new IntPtr(long.Parse(id, CultureInfo.InvariantCulture)); if (!IsWindow(h)) throw new Exception("that window has closed"); return h; }
    static readonly Dictionary<string, string> names = new Dictionary<string, string>();
    static string AppName(Process p, string title) {
      if (p.ProcessName == "ApplicationFrameHost") { var i = title.LastIndexOf(" - ", StringComparison.Ordinal); return i > 0 ? title.Substring(i + 3) : title; }
      string n; if (names.TryGetValue(p.ProcessName, out n)) return n;
      try { n = p.MainModule.FileVersionInfo.FileDescription; } catch { }
      if (string.IsNullOrWhiteSpace(n)) n = p.ProcessName;
      names[p.ProcessName] = n; return n;
    }
    public static object List() {
      var list = new List<object>(); var fg = GetForegroundWindow(); var shell = GetShellWindow();
      EnumWindows((h, l) => {
        if (h == shell || !IsWindowVisible(h)) return true;
        int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
        long ex = GetWindowLongPtr(h, -20).ToInt64(); bool tool = (ex & 0x80) != 0, appw = (ex & 0x40000) != 0;
        if (tool || (GetWindow(h, 4) != IntPtr.Zero && !appw)) return true;
        var sb = new StringBuilder(512); GetWindowText(h, sb, 512); if (sb.Length == 0) return true;
        uint pid; GetWindowThreadProcessId(h, out pid);
        try { using (var p = Process.GetProcessById((int)pid)) list.Add(new { id = h.ToInt64().ToString(CultureInfo.InvariantCulture), title = sb.ToString(), app = AppName(p, sb.ToString()), pid = (int)pid, active = h == fg, minimized = IsIconic(h), maximized = IsZoomed(h) }); } catch { }
        return true;
      }, IntPtr.Zero);
      return list;
    }
    public static void Focus(IntPtr h) {
      if (IsIconic(h)) ShowWindow(h, 9);
      if (GetForegroundWindow() == h) return;
      // Windows only lets the process with the last input change the foreground window. A lone Alt tap counts as input.
      Keys_.Send(new[] { Keys_.K(0x12, false), Keys_.K(0x12, true) });
      SetForegroundWindow(h); BringWindowToTop(h);
    }
    public static void State(IntPtr h, string s) { ShowWindow(h, s == "minimize" ? 6 : s == "maximize" ? 3 : 9); }
  }

  // ---- applications: exactly what the Start menu shows ------------------------------------------------------
  static class Apps {
    static List<KeyValuePair<string, string>> cache; static DateTime at;
    static dynamic Folder() { dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")); return sh.NameSpace("shell:AppsFolder"); }
    static List<KeyValuePair<string, string>> All() {
      if (cache != null && DateTime.UtcNow - at < TimeSpan.FromMinutes(5)) return cache;
      var l = new List<KeyValuePair<string, string>>();
      foreach (dynamic it in Folder().Items()) { string n = it.Name, p = it.Path; if (n.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) < 0 && !p.StartsWith("http", StringComparison.OrdinalIgnoreCase)) l.Add(new KeyValuePair<string, string>(p, n)); }
      cache = l; at = DateTime.UtcNow; return l;
    }
    public static object List() { return All().Select(x => new { id = x.Key, name = x.Value }).ToList(); }
    public static void Launch(string id, string[] args) {
      if (!All().Any(x => x.Key == id)) throw new Exception("that is not an installed application");
      if (args.Length == 0) { Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + id.Replace("\"", "") + "\"") { UseShellExecute = false }).Dispose(); return; }
      dynamic item = Folder().ParseName(id); string exe = item == null ? null : item.ExtendedProperty("System.Link.TargetParsingPath") as string;
      if (string.IsNullOrEmpty(exe) || !File.Exists(exe) || !exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) throw new Exception("that application can't be opened with a folder");
      foreach (var a in args) if (!Directory.Exists(a) || a.IndexOf('"') >= 0) throw new Exception("only an existing folder can be passed to an application");
      Process.Start(new ProcessStartInfo(exe, string.Join(" ", args.Select(x => "\"" + x.TrimEnd('\\') + "\""))) { UseShellExecute = false }).Dispose();
    }
  }

  // ---- system information ----------------------------------------------------------------------------------
  static object Procs() {
    var first = new Dictionary<int, TimeSpan>(); var sw = Stopwatch.StartNew();
    foreach (var p in Process.GetProcesses()) { try { first[p.Id] = p.TotalProcessorTime; } catch { } p.Dispose(); }
    Thread.Sleep(400); var list = new List<object>();
    foreach (var p in Process.GetProcesses()) {
      double cpu = 0; TimeSpan f; try { if (first.TryGetValue(p.Id, out f)) cpu = 100 * (p.TotalProcessorTime - f).TotalMilliseconds / sw.ElapsedMilliseconds / Environment.ProcessorCount; } catch { }
      try { if (p.Id > 4) list.Add(new { pid = p.Id, name = p.ProcessName, memMB = Math.Round(p.WorkingSet64 / 1048576.0, 1), cpu = Math.Round(cpu, 1) }); } catch { }
      p.Dispose();
    }
    return list;
  }
  static object Power() {
    var s = SystemInformation.PowerStatus; object battery = null;
    if ((s.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0 && s.BatteryLifePercent <= 1) battery = new { percent = (int)Math.Round(s.BatteryLifePercent * 100), charging = s.PowerLineStatus == PowerLineStatus.Online };
    double? temp = null;
    try { using (var q = new ManagementObjectSearcher(@"root\cimv2", "SELECT Temperature FROM Win32_PerfFormattedData_Counters_ThermalZoneInformation")) foreach (ManagementObject o in q.Get()) { var c = Convert.ToDouble(o["Temperature"]) - 273.15; if (c > 5 && c < 125 && (temp == null || c > temp)) temp = Math.Round(c, 1); } } catch { }
    return new { battery = battery, tempC = temp };
  }
  static object Events() {
    var list = new List<object>(); var since = DateTime.Now.AddDays(-1);
    using (var log = new EventLog("System")) {
      var es = log.Entries; int n = es.Count;
      for (int k = n - 1, seen = 0; k >= 0 && seen < 5000 && list.Count < 40; k--, seen++) {
        EventLogEntry e; try { e = es[k]; } catch { continue; }
        using (e) {
          if (e.TimeGenerated < since) break;
          // "Critical" entries (such as Kernel-Power 41) reach this API with type 0.
          if (e.EntryType != EventLogEntryType.Error && (int)e.EntryType != 0) continue;
          string m = ""; try { m = e.Message.Split('\n')[0].Trim(); } catch { }
          list.Add(new { time = e.TimeGenerated.ToUniversalTime().ToString("o"), source = e.Source, id = (int)(e.InstanceId & 0xFFFF), message = m.Length > 200 ? m.Substring(0, 200) : m });
        }
      }
    }
    return list;
  }
  static void Shot(string path) {
    if (!path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || File.Exists(path)) throw new Exception("invalid screenshot path");
    var b = Screen.PrimaryScreen.Bounds;
    using (var bmp = new Bitmap(b.Width, b.Height)) { using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(b.Location, Point.Empty, b.Size); bmp.Save(path, ImageFormat.Png); }
  }
  static void PowerDo(string a) {
    if (a == "lock") { if (!LockWorkStation()) throw new Exception("Windows refused to lock"); }
    else if (a == "sleep") { if (!Application.SetSuspendState(PowerState.Suspend, false, false)) throw new Exception("this computer can't sleep"); }
    else if (a == "shutdown" || a == "restart") Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "shutdown.exe"), a == "shutdown" ? "/s /t 5" : "/r /t 5") { UseShellExecute = false, CreateNoWindow = true }).Dispose();
    else throw new Exception("unknown power action");
  }

  // ---- input ----------------------------------------------------------------------------------------------
  static class Keys_ {
    const int C = 0x11, S = 0x10, A = 0x12, W = 0x5B;
    static readonly Dictionary<string, int[]> Map = new Dictionary<string, int[]> {
      {"new_tab", new[]{C,'T'}}, {"close_tab", new[]{C,'W'}}, {"next_tab", new[]{C,9}}, {"previous_tab", new[]{C,S,9}}, {"reopen_tab", new[]{C,S,'T'}}, {"refresh", new[]{0x74}}, {"back", new[]{A,0x25}}, {"forward", new[]{A,0x27}},
      {"next_window", new[]{A,0x1B}}, {"show_desktop", new[]{W,'D'}}, {"next_desktop", new[]{W,C,0x27}}, {"previous_desktop", new[]{W,C,0x25}},
      {"copy", new[]{C,'C'}}, {"paste", new[]{C,'V'}}, {"cut", new[]{C,'X'}}, {"undo", new[]{C,'Z'}}, {"redo", new[]{C,'Y'}}, {"save", new[]{C,'S'}}, {"select_all", new[]{C,'A'}}, {"find", new[]{C,'F'}},
      {"enter", new[]{0x0D}}, {"escape", new[]{0x1B}}, {"tab", new[]{9}}, {"page_up", new[]{0x21}}, {"page_down", new[]{0x22}}, {"home", new[]{0x24}}, {"end", new[]{0x23}}, {"up", new[]{0x26}}, {"down", new[]{0x28}}, {"left", new[]{0x25}}, {"right", new[]{0x27}},
      {"backspace", new[]{8}}, {"fullscreen", new[]{0x7A}}, {"zoom_in", new[]{C,0xBB}}, {"zoom_out", new[]{C,0xBD}} };
    static bool Ext(int vk) { return (vk >= 0x21 && vk <= 0x28) || vk == W || (vk >= 0xB0 && vk <= 0xB3); }
    public static INPUT K(int vk, bool up) { var i = new INPUT { type = 1 }; i.u.ki.wVk = (ushort)vk; i.u.ki.wScan = (ushort)MapVirtualKey((uint)vk, 0); i.u.ki.dwFlags = (up ? 2u : 0u) | (Ext(vk) ? 1u : 0u); return i; }
    public static void Send(INPUT[] a) { if (SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))) != a.Length) throw new Exception("Windows blocked the input (the active window may be running as administrator)"); }
    public static void Press(string name) { int[] c; if (!Map.TryGetValue(name, out c)) throw new Exception("that shortcut is not on the approved list"); Send(c.Select(k => K(k, false)).Concat(c.Reverse().Select(k => K(k, true))).ToArray()); }
    public static void Text(string t) {
      var l = new List<INPUT>();
      foreach (var ch in t) { if (char.IsControl(ch)) continue; foreach (var up in new[] { false, true }) { var i = new INPUT { type = 1 }; i.u.ki.wScan = ch; i.u.ki.dwFlags = 4u | (up ? 2u : 0u); l.Add(i); } }
      for (int n = 0; n < l.Count; n += 40) { Send(l.Skip(n).Take(40).ToArray()); Thread.Sleep(8); }
    }
    public static void Media(string a) { int vk = a == "next" ? 0xB0 : a == "previous" ? 0xB1 : a == "stop" ? 0xB2 : a == "play_pause" ? 0xB3 : 0; if (vk == 0) throw new Exception("unknown media action"); Send(new[] { K(vk, false), K(vk, true) }); }
  }
  const uint MOUSEEVENTF_MOVE = 1, MOUSEEVENTF_LEFTDOWN = 2, MOUSEEVENTF_LEFTUP = 4, MOUSEEVENTF_WHEEL = 0x800, MOUSEEVENTF_HWHEEL = 0x1000, MOUSEEVENTF_ABSOLUTE = 0x8000;
  static void Mouse(int x, int y, int data, uint flags) { var i = new INPUT { type = 0 }; i.u.mi.dx = x; i.u.mi.dy = y; i.u.mi.mouseData = unchecked((uint)data); i.u.mi.dwFlags = flags; var one = new[] { i };
    // Windows can turn a step down when its input queue is busy. It says so, and the step is offered again.
    for (int k = 0; k < 5 && SendInput(1, one, Marshal.SizeOf(typeof(INPUT))) != 1; k++) System.Threading.Thread.Sleep(2); }

  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PHYSICAL_MONITOR { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string d; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint c, uint t);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool LockWorkStation();
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint f);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m, out uint n);
  [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m, uint n, [Out] PHYSICAL_MONITOR[] a);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint n, PHYSICAL_MONITOR[] a);
  [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint lo, out uint cur, out uint hi);
  [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint v);
}
