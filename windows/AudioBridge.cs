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
    long started;
    int candidate;
    int pid;

    public AudioBridge(Form form, Action<string> send)
    {
        this.form = form;
        this.send = send;
        poll.Tick += (s, e) => Scan();
    }
    public void Command(string value)
    {
        if (disposed) return;
        switch (value)
        {
            case "\"gah:watch\"": watching = true; break;
            case "\"gah:hide\"": watching = false; break;
            case "\"gah:stop\"": Reset(); return;
            case "\"gah:all\"":
                if (selected != null) return;
                selected = "all";
                break;
            default:
                if (selected != null || value.Length > 180) return;
                if (!commands.TryGetValue(value, out selected)) return;
                break;
        }
        poll.Enabled = watching || selected != null;
        if (poll.Enabled) Scan();
    }
    async void Scan()
    {
        if (scanning || disposed) return;
        scanning = true;
        int token = generation;
        try
        {
            var outputs = new Dictionary<string, string>();
            int preferred = pid;
            var list = await Task.Run(() => Sources.List(outputs, preferred));
            if (disposed || token != generation || !poll.Enabled) return;
            if (watching) foreach (var item in list) commands[json.Serialize("gah:app:" + item.id)] = item.id;
            send(json.Serialize(new { apps = list }));
            if (selected == null) return;
            if (selected == "all")
            {
                foreach (string key in feeds.Keys.Except(outputs.Keys).ToArray()) Remove(key);
                foreach (var pair in outputs) Add(pair.Key, pair.Value);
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
                    Add("", target.device == null ? "-" : outputs[target.device]);
                }
                if (target.level <= 0) positiveSince = -1;
                else if (positiveSince < 0) positiveSince = now;
                // Allow capture startup and one LSB of process-loopback dither.
                if (positiveSince < 0 || now - Math.Max(lastSound, positiveSince) < 300) return;
                fallback = true;
            }
            pid = target.pid;
            string next = target.device;
            // An inactive session can lose its device between phrases.
            if ((next == null || target.level == 0) && route != null && outputs.ContainsKey(route)) next = route;
            if (target.muted || next == null)
            {
                Clear();
                return;
            }
            if (route != next)
            {
                Clear();
                route = next;
                send(json.Serialize(new { endpoint = outputs[next] }));
            }
            Add(next, outputs[next]);
        }
        catch (Exception ex)
        {
            if (!disposed && selected != null)
            {
                Log("scan", "-", ex);
                send("{\"audioError\":true}");
            }
        }
        finally { scanning = false; }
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
            send("{\"audioError\":true}");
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
        send("{\"pcm\":\"" + Convert.ToBase64String(bytes) + "\"}");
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
        generation++;
        poll.Stop();
        watching = fallback = false;
        selected = null;
        pid = candidate = 0;
        Clear();
    }
    public void Navigate() { commands.Clear(); Reset(); }
    public void Dispose() { disposed = true; Reset(); poll.Dispose(); }
}
