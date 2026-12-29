using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

static class Sources
{
    static Devices Open() => (Devices)Activator.CreateInstance(Type.GetTypeFromCLSID(
        new Guid("bcde0395-e52f-467c-8e3d-c4579291692e")));
    static T Activate<T>(Device device)
    {
        var id = typeof(T).GUID;
        device.Activate(ref id, 23, IntPtr.Zero, out object value);
        return (T)value;
    }
    public static Endpoint Output()
    {
        var devices = Open();
        try
        {
            devices.Default(0, 0, out Device device);
            try { return Activate<Endpoint>(device); }
            finally { Marshal.ReleaseComObject(device); }
        }
        finally { Marshal.ReleaseComObject(devices); }
    }
    public static void Visit(Action<Control2, int, int> visit, bool strict = false)
    {
        var devices = Open();
        Collection list = null;
        try
        {
            devices.List(0, 1, out list);
            list.Count(out int count);
            for (int i = 0; i < count; i++)
            {
                Device d = null;
                Manager manager = null;
                Sessions sessions = null;
                try
                {
                    list.Item(i, out d);
                    manager = Activate<Manager>(d);
                    manager.Sessions(out sessions);
                    sessions.Count(out int n);
                    for (int j = 0; j < n; j++)
                    {
                        Control2 s = null;
                        try
                        {
                            sessions.Item(j, out s);
                            s.State(out int state);
                            s.Pid(out int pid);
                            visit(s, pid, state);
                        }
                        catch when (!strict) { }
                        finally { if (s != null) Marshal.ReleaseComObject(s); }
                    }
                }
                catch when (!strict) { }
                finally
                {
                    if (sessions != null) Marshal.ReleaseComObject(sessions);
                    if (manager != null) Marshal.ReleaseComObject(manager);
                    if (d != null) Marshal.ReleaseComObject(d);
                }
            }
        }
        finally
        {
            if (list != null) Marshal.ReleaseComObject(list);
            Marshal.ReleaseComObject(devices);
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public int size, usage, pid;
        public IntPtr heap;
        public int module, threads, parent, priority, flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
    }
    [DllImport("kernel32")] static extern IntPtr CreateToolhelp32Snapshot(int flags, int pid);
    [DllImport("kernel32")] static extern bool Process32FirstW(IntPtr h, ref Entry e);
    [DllImport("kernel32")] static extern bool Process32NextW(IntPtr h, ref Entry e);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
    delegate bool Window(IntPtr h, IntPtr arg);
    [DllImport("user32")] static extern IntPtr GetShellWindow();
    [DllImport("user32")] static extern bool EnumWindows(Window callback, IntPtr arg);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);

    public sealed class App
    {
        public string id, n, icon;
        public int pid;
        public float level;
        public bool muted;
        internal long started;
        internal bool hasSession;
    }
    static readonly Dictionary<string, string> names = new Dictionary<string, string>();
    static readonly Dictionary<string, string> icons = new Dictionary<string, string>();
    static readonly Regex known = new Regex(@"^(ms-teams|teams|webex|atmgr|zoom|chrome|msedge|firefox|brave|opera|coccoc|vivaldi|discord|vlc|wmplayer|microsoft\.media\.player)\.exe$", RegexOptions.IgnoreCase);
    static readonly Regex boundary = new Regex(@"^(explorer|svchost|services|sihost|runtimebroker|cmd|powershell|pwsh|wininit|winlogon|taskmgr|startmenuexperiencehost)\.exe$", RegexOptions.IgnoreCase);

    static long Started(int pid)
    {
        using (var p = Process.GetProcessById(pid)) return p.StartTime.ToFileTimeUtc();
    }
    static App Describe(Entry e)
    {
        var app = new App { id = e.exe.ToLowerInvariant(), pid = e.pid, n = Path.GetFileNameWithoutExtension(e.exe), started = Started(e.pid) };
        try
        {
            using (var p = Process.GetProcessById(e.pid))
            {
                string path = p.MainModule.FileName;
                if (!icons.TryGetValue(path, out app.icon))
                {
                    using (var icon = Icon.ExtractAssociatedIcon(path))
                    using (var bitmap = icon.ToBitmap())
                    using (var data = new MemoryStream())
                    {
                        bitmap.Save(data, System.Drawing.Imaging.ImageFormat.Png);
                        icons[path] = app.icon = Convert.ToBase64String(data.ToArray());
                    }
                }
                if (!names.TryGetValue(path, out string name)) names[path] = name = FileVersionInfo.GetVersionInfo(path).FileDescription;
                if (!string.IsNullOrWhiteSpace(name)) app.n = name;
            }
        }
        catch { }
        if (app.id == "ms-teams.exe") app.n = "Microsoft Teams";
        return app;
    }

    public static App[] List() { lock (icons) return Snapshot(); }
    static App[] Snapshot()
    {
        var tree = new Dictionary<int, Entry>();
        var windows = new HashSet<int>();
        var apps = new Dictionary<string, App>(StringComparer.OrdinalIgnoreCase);
        var snap = CreateToolhelp32Snapshot(2, 0);
        try
        {
            var e = new Entry { size = Marshal.SizeOf(typeof(Entry)) };
            if (Process32FirstW(snap, ref e)) do { tree[e.pid] = e; } while (Process32NextW(snap, ref e));
        }
        finally { CloseHandle(snap); }
        EnumWindows((h, a) =>
        {
            if (IsWindowVisible(h)) { GetWindowThreadProcessId(h, out int pid); windows.Add(pid); }
            return true;
        }, IntPtr.Zero);

        App Root(int pid)
        {
            if (!tree.TryGetValue(pid, out Entry e) || boundary.IsMatch(e.exe)) return null;
            for (int i = 0; i < 32 && tree.TryGetValue(e.parent, out Entry parent); i++)
            {
                if (parent.pid == 0 || boundary.IsMatch(parent.exe)) break;
                if (!parent.exe.Equals(e.exe, StringComparison.OrdinalIgnoreCase) &&
                   (known.IsMatch(e.exe) || (windows.Contains(e.pid) && !e.exe.Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase)))) break;
                try { if (Started(parent.pid) > Started(e.pid)) break; }
                catch { break; }
                e = parent;
            }
            if (e.exe.Equals("gah.exe", StringComparison.OrdinalIgnoreCase) ||
               e.exe.Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase)) return null;
            if (!apps.TryGetValue(e.exe, out App app)) apps[e.exe] = app = Describe(e);
            return app;
        }
        Visit((s, pid, state) =>
        {
            if (pid == 0 || state == 2 || s.SystemSound() == 0) return;
            var app = Root(pid);
            if (app == null) return;
            ((Volume)s).Muted(out bool mute);
            app.muted = (!app.hasSession || app.muted) && mute;
            app.hasSession = true;
            ((Meter)s).Peak(out float peak);
            app.level = Math.Max(app.level, peak);
        });
        // Restricted desktops may hide every top-level window.
        if (windows.Count == 0 || GetShellWindow() == IntPtr.Zero)
            foreach (var entry in tree.Values)
                if (known.IsMatch(entry.exe)) windows.Add(entry.pid);
        foreach (int pid in windows)
            if (tree.TryGetValue(pid, out Entry e) && known.IsMatch(e.exe))
                try { Root(pid); } catch { }
        return apps.Values.OrderBy(a => a.n).ToArray();
    }
}
