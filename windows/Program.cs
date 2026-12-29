using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class GAH : WindowsFormsApplicationBase
{
    [STAThread]
    static void Main(string[] args)
    {
        if (Probe.Run(args)) return;
        try { Shortcut.Install(); }
        catch { Recorder.Log("shortcut-error"); }
        new GAH().Run(args);
    }

    GAH()
    {
        IsSingleInstance = true;
        EnableVisualStyles = true;
    }

    protected override void OnCreateMainForm()
    {
        MainForm = new Recorder(CommandLineArgs.Contains("--mock"));
    }

    protected override void OnStartupNextInstance(StartupNextInstanceEventArgs e)
    {
        if (MainForm.WindowState == FormWindowState.Minimized)
            MainForm.WindowState = FormWindowState.Normal;
        e.BringToForeground = true;
        MainForm.Activate();
        base.OnStartupNextInstance(e);
    }
}

sealed class Recorder : Form
{
    const string Origin = "https://anbeoxxx.github.io";
    const string Home = Origin + "/ghi-am-hop/";
    static readonly string Root = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GAH");
    static readonly string Placement = Path.Combine(Root, "window.txt");
    readonly bool mock;
    WebView2 view;
    bool guarded, awake;

    [DllImport("kernel32.dll")]
    static extern uint SetThreadExecutionState(uint flags);

    public static void Log(string message)
    {
        try
        {
            Directory.CreateDirectory(Root);
            File.AppendAllText(Path.Combine(Root, "log.txt"),
                DateTime.UtcNow.ToString("s") + " " + message + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    public Recorder(bool mock)
    {
        this.mock = mock;
        Text = "GAH";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(160, 100);
        StartPosition = FormStartPosition.Manual;
        var area = Screen.PrimaryScreen.WorkingArea;
        var rect = new Rectangle(area.X + 40, area.Y + 40, 980, 720);
        bool maximized = false;
        try
        {
            string[] fields = File.ReadAllLines(Placement);
            if (fields.Length == 5)
            {
                rect = new Rectangle(int.Parse(fields[0]), int.Parse(fields[1]),
                    int.Parse(fields[2]), int.Parse(fields[3]));
                maximized = fields[4] == "Maximized";
            }
        }
        catch (Exception) { Log("default-placement"); }
        area = Screen.FromRectangle(rect).WorkingArea;
        rect.Width = Math.Min(area.Width, Math.Max(160, rect.Width));
        rect.Height = Math.Min(area.Height, Math.Max(100, rect.Height));
        rect.X = Math.Max(area.Left, Math.Min(rect.X, area.Right - rect.Width));
        rect.Y = Math.Max(area.Top, Math.Min(rect.Y, area.Bottom - rect.Height));
        Bounds = rect;
        if (maximized) WindowState = FormWindowState.Maximized;
        Shown += delegate { StartBrowser(); };
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (guarded && MessageBox.Show(this,
            "Đang ghi âm hoặc còn dữ liệu chưa lưu. Đóng GAH có thể làm mất dữ liệu. Vẫn đóng?",
            Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) e.Cancel = true;
        base.OnFormClosing(e);
        if (e.Cancel) return;
        SetThreadExecutionState(0x80000000);
        var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        try
        {
            Directory.CreateDirectory(Root);
            File.WriteAllLines(Placement, new[] { r.X.ToString(), r.Y.ToString(),
                r.Width.ToString(), r.Height.ToString(), WindowState.ToString() });
        }
        catch (Exception) { Log("placement-error"); }
    }

    static bool Trusted(string url)
    {
        Uri uri;
        return Uri.TryCreate(url, UriKind.Absolute, out uri) &&
            uri.GetLeftPart(UriPartial.Authority) == Origin;
    }

    static bool Internal(string url)
    {
        return Trusted(url) && new Uri(url).AbsolutePath.StartsWith("/ghi-am-hop/", StringComparison.Ordinal);
    }

    static void External(string url)
    {
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception) { Log("browser-error"); }
    }

    async void StartBrowser()
    {
        if (view != null) view.Dispose();
        view = new WebView2 { Dock = DockStyle.Fill };
        Controls.Add(view);
        try
        {
            var options = new CoreWebView2EnvironmentOptions(
                "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Root, "WebView2"), options);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            var audio = new AudioBridge(this, message => {
                if (!IsDisposed && Internal(core.Source)) core.PostWebMessageAsJson(message);
            });
            view.Disposed += (s,e) => audio.Dispose();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if(self===top){window.gahAudioVersion=1;window.gahCanSwitch=true;}");
            core.PermissionRequested += (sender, e) => {
                e.SavesInProfile = false;
                e.State = Trusted(e.Uri) && (e.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                    e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead)
                    ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
            };
            core.NavigationStarting += (sender, e) => {
                if (Internal(e.Uri)) { audio.Navigate(); return; }
                e.Cancel = true;
                External(e.Uri);
            };
            core.NewWindowRequested += (sender, e) => {
                e.Handled = true;
                External(e.Uri);
            };
            core.WebMessageReceived += (sender, e) => {
                if (!Internal(e.Source)) return;
                string state = e.WebMessageAsJson;
                audio.Command(state);
                if (state != "\"gah-recording\"" && state != "\"gah-unsaved\"" && state != "\"gah-idle\"") return;
                guarded = state != "\"gah-idle\"";
                bool recording = state == "\"gah-recording\"";
                if (awake != recording)
                {
                    if (SetThreadExecutionState(recording ? 0x80000003u : 0x80000000u) == 0)
                        Log("power-error");
                    else awake = recording;
                }
            };
            core.NavigationCompleted += async (sender, e) => {
                if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                bool ready = false;
                try
                {
                    ready = e.IsSuccess && Internal(core.Source) &&
                        await core.ExecuteScriptAsync("typeof document.getElementById('start')?.onclick === 'function'") == "true";
                }
                catch (Exception) { Log("page-check-error"); }
                if (IsDisposed) return;
                if (ready) Log(mock ? "mock-ready" : "page-ready");
                else Retry("Không tải được trang GAH. Kiểm tra kết nối mạng.");
            };
            core.Navigate(Home + (mock ? "?mock=1" : ""));
        }
        catch (Exception)
        {
            if (!IsDisposed) Retry("Không mở được WebView2. Hãy cài hoặc sửa Microsoft Edge WebView2 Runtime.");
        }
    }

    void Retry(string message)
    {
        Log("load-error");
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown };
        panel.Controls.Add(new Label { Text = message, AutoSize = true, MaximumSize = new Size(400, 0) });
        var button = new Button { Text = "Thử lại", AutoSize = true };
        button.Click += delegate { panel.Dispose(); StartBrowser(); };
        panel.Controls.Add(button);
        Controls.Add(panel);
        panel.BringToFront();
    }
}
