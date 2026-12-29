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
    readonly Timer poll = new Timer { Interval = 200 };
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Dictionary<string, string> commands = new Dictionary<string, string>();
    DateTime retry;
    Loopback capture;
    bool watching, scanning, disposed;
    int generation;
    string selected;
    long started;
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
                using (var self = Process.GetCurrentProcess()) Attach(self.Id, 0, true);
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
            var list = await Task.Run(Sources.List);
            if (disposed || token != generation || !poll.Enabled) return;
            if (watching) foreach (var item in list) commands[json.Serialize("gah:app:" + item.id)] = item.id;
            send(json.Serialize(new { apps = list }));
            if (selected == null || retry > DateTime.UtcNow) return;
            if (selected == "all")
            {
                if (capture == null) using (var self = Process.GetCurrentProcess()) Attach(self.Id, 0, true);
                return;
            }
            var target = list.FirstOrDefault(a => a.id == selected);
            if (target == null)
            {
                if (capture != null) Detach();
                return;
            }
            if (pid != target.pid || started != target.started) Attach(target.pid, target.started, false);
        }
        catch { if (!disposed && selected != null) send("{\"audioError\":true}"); }
        finally { scanning = false; }
    }
    void Attach(int target, long time, bool all)
    {
        Detach();
        pid = target;
        started = time;
        int token = generation;
        void Post(string message, bool error = false)
        {
            try
            {
                form.BeginInvoke((Action)(() =>
                {
                    if (disposed || generation != token) return;
                    if (error)
                    {
                        Detach();
                        retry = DateTime.UtcNow.AddSeconds(1);
                    }
                    send(message);
                }));
            }
            catch (InvalidOperationException) { }
        }
        capture = new Loopback(pid, all, frame =>
        {
            var bytes = new byte[3200];
            Buffer.BlockCopy(frame, 0, bytes, 0, bytes.Length);
            Post("{\"pcm\":\"" + Convert.ToBase64String(bytes) + "\"}");
        }, ex => Post("{\"audioError\":true}", true));
    }
    void Detach()
    {
        generation++;
        capture?.Dispose();
        capture = null;
        pid = 0;
    }
    public void Reset()
    {
        poll.Stop();
        watching = false;
        selected = null;
        retry = DateTime.MinValue;
        Detach();
    }
    public void Navigate() { commands.Clear(); Reset(); }
    public void Dispose() { disposed = true; Reset(); poll.Dispose(); }
}
