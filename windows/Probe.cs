using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Media;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;

static class Probe
{
    static void Tone()
    {
        using (var stream = new MemoryStream())
        using (var writer = new BinaryWriter(stream))
        {
            writer.Write(0x46464952); writer.Write(32036); writer.Write(0x45564157);
            writer.Write(0x20746d66); writer.Write(16); writer.Write(65537);
            writer.Write(16000); writer.Write(32000); writer.Write(1048578);
            writer.Write(0x61746164); writer.Write(32000);
            for (int i = 0; i < 16000; i++) writer.Write((short)(350 * Math.Sin(Math.PI * i / 8)));
            stream.Position = 0;
            using (var player = new SoundPlayer(stream))
            {
                player.PlayLooping();
                Thread.Sleep(6500);
                player.Stop();
            }
        }
    }
    static object Measure(bool mute)
    {
        Guid context = Guid.NewGuid();
        var output = Sources.Output();
        try
        {
            output.Muted(out bool original);
            bool changed = false;
            Thread guard = null;
            using (var finished = new ManualResetEvent(false))
                try
                {
                    if (mute && !original)
                    {
                        bool busy = false;
                        Sources.Visit((s, p, state) => busy |= state == 1, true);
                        if (busy) return new { status = "bỏ qua", reason = "phiên đang hoạt động", original };
                        guard = new Thread(() =>
                        {
                            if (!finished.WaitOne(4400))
                            {
                                try { output.Mute(0, ref context); } catch { }
                            }
                        });
                        guard.Start();
                        changed = true;
                        output.Mute(1, ref context);
                    }
                    output.Muted(out bool muted);
                    if (mute && !muted) throw new InvalidOperationException();
                    using (var child = Process.Start(new ProcessStartInfo(
                        typeof(Probe).Assembly.Location, "--tone")
                    { UseShellExecute = false, CreateNoWindow = true }))
                        try
                        {
                            var data = new List<short>();
                            Exception failure = null;
                            var timer = Stopwatch.StartNew();
                            using (var loop = new Loopback(child.Id, false, x => { lock (data) data.AddRange(x); }, e => failure = e))
                            {
                                Thread.Sleep(1750);
                                if (failure != null) throw failure;
                                double elapsed = timer.Elapsed.TotalSeconds;
                                short[] samples;
                                lock (data) samples = data.ToArray();
                                bool session = false;
                                try
                                {
                                    Sources.Visit((s, p, state) =>
                                    {
                                        if (p != child.Id || state != 1) return;
                                        ((Volume)s).Muted(out bool off);
                                        if (!off) { ((Volume)s).Mute(true, IntPtr.Zero); session = true; }
                                        ((Volume)s).Muted(out bool verified);
                                        if (!verified) throw new InvalidOperationException();
                                    }, true);
                                    Thread.Sleep(1150);
                                    short[] after;
                                    lock (data) after = data.Skip(samples.Length + 6400).ToArray();
                                    return new
                                    {
                                        muted,
                                        original,
                                        samples = samples.Length,
                                        ratio = Math.Round(samples.Length / 16000.0 / elapsed, 3),
                                        tone = Analyze(samples),
                                        sessionMuted = session ? Analyze(after) : null
                                    };
                                }
                                finally
                                {
                                    if (session) Sources.Visit((s, p, state) =>
                                    {
                                        if (p == child.Id) ((Volume)s).Mute(false, IntPtr.Zero);
                                    }, true);
                                }
                            }
                        }
                        finally { if (!child.HasExited) child.Kill(); }
                }
                finally
                {
                    try { if (changed) { output.Mute(0, ref context); output.Muted(out bool stillMuted); if (stillMuted) throw new InvalidOperationException(); } }
                    finally { finished.Set(); guard?.Join(); }
                }
        }
        finally { Marshal.ReleaseComObject(output); }
    }
    static object Analyze(short[] x)
    {
        double rms = Math.Sqrt(x.Sum(v => (double)v * v) / Math.Max(1, x.Length)) / 32768;
        int hz = 0;
        double best = 0;
        int n = Math.Min(8000, x.Length);
        for (int f = 10; f < 8000; f += 10)
        {
            double a = 0, b = 0, k = 2 * Math.Cos(2 * Math.PI * f / 16000);
            for (int j = x.Length - n; j < x.Length; j++)
            {
                double y = x[j] + k * a - b;
                b = a; a = y;
            }
            double power = a * a + b * b - k * a * b;
            if (power > best) { best = power; hz = f; }
        }
        return new { captured = rms > 0.00001 && Math.Abs(hz - 1000) <= 10, rms = Math.Round(rms, 7), hz };
    }
    public static bool Run(string[] args)
    {
        if (args.Length == 1 && args[0] == "--tone") { Tone(); return true; }
        if (args.Length != 2 || !new[] { "--thu-tieng", "--thu-tieng-mute", "--list-apps" }.Contains(args[0])) return false;
        object result = null;
        var worker = new Thread(() =>
        {
            try { result = args[0] == "--list-apps" ? (object)Sources.List().Select(a => new { a.n, a.id, a.pid, a.muted, a.level, icon = a.icon != null }).ToArray() : Measure(args[0] == "--thu-tieng-mute"); }
            catch (Exception ex) { result = new { error = ex.GetType().Name, hr = ex.HResult.ToString("X"), at = ex.TargetSite?.Name }; }
        });
        worker.Start();
        worker.Join();
        File.WriteAllText(args[1], new JavaScriptSerializer().Serialize(result));
        return true;
    }
}
