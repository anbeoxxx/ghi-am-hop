using System;
using System.Diagnostics;
using System.Linq;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// Commands and state transitions run on the form thread. Never post to a replacement document.
sealed class AudioBridge : IDisposable
{
    readonly Form form;
    readonly Action<string> send;
    readonly Timer poll = new Timer { Interval = 100 };
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Dictionary<string, string> commands = new Dictionary<string, string>();
    sealed class Feed
    {
        public Loopback capture;
        public readonly Queue<short[]> frames = new Queue<short[]>();
    }
    readonly Dictionary<string, Feed> feeds = new Dictionary<string, Feed>();
    readonly Stopwatch clock = Stopwatch.StartNew();
    long lastSound, positiveSince = -1;
    bool fallback;
    string route;
    bool watching, scanning, disposed;
    int generation;
    string selected;
    long started, failedSince = -1;
    bool reported;
    static readonly string silence = Convert.ToBase64String(new byte[3200]);
    static readonly HashSet<string> meeting = new HashSet<string> {
        "ms-teams.exe", "teams.exe", "zoom.exe", "webex.exe", "discord.exe"
    };
    int candidate;
    int pid;

    public AudioBridge(Form form, Action<string> send)
    {
        this.form = form;
        this.send = send;
        poll.Tick += (s, e) => {
            if (failedSince >= 0 && !reported && clock.ElapsedMilliseconds - failedSince > 2000)
            {
                reported = true;
                send(json.Serialize(new { audioError = true, source = selected }));
            }
            Scan();
        };
    }
    public void Command(string value)
    {
        if (disposed || value == null || value.Length > 1024) return;
        switch (value)
        {
            case "\"gah:watch\"": watching = true; break;
            case "\"gah:hide\"": watching = false; break;
            case "\"gah:stop\"": Reset(); return;
            default:
                string next;
                if (value == "\"gah:all\"") next = "all";
                else if (value == "\"gah:mic\"") next = null;
                else if (!commands.TryGetValue(value, out next)) return;
                if (next == selected) return;
                Change(next);
                break;
        }
        poll.Enabled = watching || selected != null;
        if (poll.Enabled) Scan();
    }
    bool ShouldFallback(float level, long now)
    {
        if (level < 0.002f) positiveSince = -1;
        else if (positiveSince < 0) positiveSince = now;
        return positiveSince >= 0 && now - Math.Max(lastSound, positiveSince) >= 180;
    }

    string SessionRoute(Sources.App target, Dictionary<string, Sources.Speaker> outputs)
    {
        // An inactive session can lose its device between phrases.
        if ((target.device == null || target.level == 0) && route != null && outputs.ContainsKey(route)) return route;
        return target.device;
    }

    async void Scan()
    {
        if (scanning || disposed) return;
        scanning = true;
        int token = generation;
        try
        {
            var outputs = new Dictionary<string, Sources.Speaker>();
            int preferred = pid;
            var list = await Task.Run(() => Sources.List(outputs, preferred));
            if (disposed || token != generation || !poll.Enabled) return;
            foreach (var item in list) commands[json.Serialize("gah:app:" + item.id)] = item.id;
            foreach (string key in outputs.Keys) commands[json.Serialize("gah:device:" + key)] = "device:" + key;
            send(json.Serialize(new { apps = list, devices = outputs.Values.ToArray() }));
            if (selected == null) return;
            if (selected == "all")
            {
                foreach (string key in feeds.Keys.Except(outputs.Keys).ToArray()) Remove(key);
                foreach (var pair in outputs) Add(pair.Key, pair.Value.n);
                return;
            }
            if (selected.StartsWith("device:", StringComparison.Ordinal))
            {
                string wanted = selected.Substring(7);
                string active = outputs.ContainsKey(wanted) ? wanted :
                    outputs.ContainsKey(route ?? "") ? route :
                    list.Where(a => meeting.Contains(a.id) && a.level > 0 && !a.muted)
                        .OrderByDescending(a => a.level).FirstOrDefault()?.device;
                if (active != route)
                {
                    Clear();
                    route = active;
                    send(json.Serialize(new { endpoint = active == null ? "" : outputs[active].n, endpointId = active }));
                }
                if (active == null) Emit(silence);
                else Add(active, outputs[active].n);
                return;
            }
            var target = list.FirstOrDefault(a => a.id == selected);
            if (target == null)
            {
                Clear();
                positiveSince = -1;
                return;
            }
            long now = clock.ElapsedMilliseconds;
            if (!fallback)
            {
                // Confirm a different root on two scans before replacing a running capture.
                if (pid != 0 && pid != target.pid && candidate != target.pid)
                {
                    candidate = target.pid;
                    return;
                }
                candidate = 0;
                if (pid != target.pid || started != target.started || !feeds.ContainsKey(""))
                {
                    Clear();
                    pid = target.pid;
                    started = target.started;
                    lastSound = now;
                    positiveSince = -1;
                    Add("", target.device == null ? "-" : outputs[target.device].n);
                }
                // Allow capture startup and one LSB of process-loopback dither.
                if (!ShouldFallback(target.level, now)) return;
                fallback = true;
            }
            pid = target.pid;
            string next = SessionRoute(target, outputs);
            if (target.muted || next == null)
            {
                Clear();
                return;
            }
            if (route != next)
            {
                Clear();
                route = next;
                send(json.Serialize(new { endpoint = outputs[next].n, endpointId = next }));
            }
            Add(next, outputs[next].n);
        }
        catch (Exception ex)
        {
            if (!disposed && token == generation && selected != null)
            {
                Log("scan", "-", ex);
                Fail();
            }
        }
        finally
        {
            scanning = false;
            if (!disposed && token != generation && poll.Enabled) Scan();
        }
    }

    void Log(string mode, string name, Exception error = null)
    {
        Recorder.Log($"audio {selected} pid={pid} {mode} {name} HRESULT=0x{error?.HResult ?? 0:X8}");
    }

    void Add(string key, string name)
    {
        if (feeds.ContainsKey(key)) return;
        var feed = feeds[key] = new Feed();
        string mode = key == "" ? "process" : "endpoint";
        Log(mode, name);
        void Post(Action action)
        {
            try
            {
                form.BeginInvoke((Action)(() => {
                    if (!disposed && feeds.TryGetValue(key, out Feed current) && current == feed) action();
                }));
            }
            catch (InvalidOperationException) { }
        }
        feed.capture = new Loopback(pid, false, frame => Post(() => {
            if (key == "" && frame.Any(x => x > 1 || x < -1)) lastSound = clock.ElapsedMilliseconds;
            // Keep the native clock even when Windows throttles timers on a hidden form.
            feed.frames.Enqueue(frame);
            if (feed.frames.Count > 1 || feeds.Values.All(f => f.frames.Count != 0)) Mix();
        }), ex => Post(() => {
            Log(mode, name, ex);
            Remove(key);
            Fail();
        }), key == "" ? null : key);
    }

    void Mix()
    {
        var frames = feeds.Values.Where(f => f.frames.Count > 0).Select(f => f.frames.Dequeue()).ToArray();
        if (frames.Length == 0) return;
        var frame = frames[0];
        if (frames.Length > 1)
        {
            var sum = new int[1600];
            int peak = 32768;
            foreach (var input in frames)
                for (int i = 0; i < sum.Length; i++)
                    peak = Math.Max(peak, Math.Abs(sum[i] += input[i]));
            for (int i = 0; i < sum.Length; i++) frame[i] = (short)(sum[i] * 32767L / peak);
        }
        var bytes = new byte[3200];
        Buffer.BlockCopy(frame, 0, bytes, 0, bytes.Length);
        Emit(Convert.ToBase64String(bytes));
    }

    void Fail()
    {
        if (failedSince < 0) failedSince = clock.ElapsedMilliseconds;
    }
    void Emit(string pcm)
    {
        failedSince = -1;
        reported = false;
        send(json.Serialize(new { pcm, source = selected }));
    }

    void Remove(string key)
    {
        var feed = feeds[key];
        feeds.Remove(key);
        feed.capture.Dispose();
    }
    void Clear()
    {
        foreach (string key in feeds.Keys.ToArray()) Remove(key);
        if (!disposed && route != null) send("{\"endpoint\":\"\"}");
        route = null;
    }
    public void Reset()
    {
        poll.Stop();
        watching = false;
        Change(null);
    }
    void Change(string next)
    {
        generation++;
        selected = next;
        fallback = reported = false;
        positiveSince = failedSince = -1;
        started = lastSound = 0;
        pid = candidate = 0;
        Clear();
    }
    public void Navigate() { commands.Clear(); Reset(); }
    public void Dispose() { disposed = true; Reset(); poll.Dispose(); }
}
