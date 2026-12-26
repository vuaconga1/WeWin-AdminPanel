using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new HubWindow(args.Contains("--production")));
    }
}

internal sealed partial class HubWindow : Form
{
    const string Inbox = "https://www.facebook.com/messages/";
    readonly string origin;
    readonly WebView2 hub = new() { Dock = DockStyle.Fill };
    readonly Panel pane = new() { Visible = false, BackColor = Color.White };
    readonly Label address = new() { AutoSize = false, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
    readonly ToolStrip bar = new() { GripStyle = ToolStripGripStyle.Hidden, Dock = DockStyle.Top };
    WebView2? messenger;
    CoreWebView2Environment? environment;
    RectangleF area;

    public HubWindow(bool production)
    {
        origin = production ? "https://admin.wewin.edu.vn" : "http://localhost:3000";
        Text = "WeWIN   •   " + origin;
        MinimumSize = new Size(850, 580);
        WindowState = FormWindowState.Maximized;
        Controls.Add(hub);
        Controls.Add(pane);
        pane.BringToFront();
        pane.Controls.Add(bar);
        bar.Items.Add("←", null, (_, _) => { if (messenger?.CanGoBack == true) messenger.GoBack(); }).ToolTipText = "Quay lại";
        bar.Items.Add("→", null, (_, _) => { if (messenger?.CanGoForward == true) messenger.GoForward(); }).ToolTipText = "Tiến tới";
        bar.Items.Add("Tải lại", null, (_, _) => messenger?.Reload());
        bar.Items.Add("Messenger", null, (_, _) => messenger?.CoreWebView2?.Navigate(Inbox));
        bar.Items.Add(new ToolStripSeparator());
        bar.Items.Add(new ToolStripControlHost(address) { AutoSize = false, Width = 250 });
        bar.Items.Add(new ToolStripButton("Mở ngoài", null, (_, _) => OpenExternal(Inbox)) {
            Alignment = ToolStripItemAlignment.Right
        });
        bar.Items.Add(new ToolStripButton("Kết thúc phiên", null, async (_, _) => {
            CloseMessenger();
            await ShowMessenger();
        }) { Alignment = ToolStripItemAlignment.Right });
        hub.SizeChanged += (_, _) => PositionPane();
        Shown += async (_, _) => await Start();
    }

    bool IsHub(Uri uri) => uri.GetLeftPart(UriPartial.Authority) == origin;
    bool IsChat(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri)
        && IsHub(uri) && uri.AbsolutePath.TrimEnd('/') == "/zalo";

    bool IsMessenger(string url) => IsChat(url) &&
        System.Web.HttpUtility.ParseQueryString(new Uri(url).Query)["tab"] == "messenger";

    static bool IsMeta(Uri uri) => uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 &&
        (uri.Host is "facebook.com" or "messenger.com" || uri.Host.EndsWith(".facebook.com", StringComparison.OrdinalIgnoreCase)
            || uri.Host.EndsWith(".messenger.com", StringComparison.OrdinalIgnoreCase));

    static void OpenExternal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https") return;
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch { MessageBox.Show("Không mở được trình duyệt mặc định."); }
    }

    async Task Start()
    {
        try
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "WeWIN", origin.StartsWith("https:") ? "Panel" : "Local");
            environment = await CoreWebView2Environment.CreateAsync(null, folder);
            await hub.EnsureCoreWebView2Async(environment);
            var core = hub.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.NavigationStarting += (_, e) => {
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || !IsHub(uri)) {
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                    return;
                }
                CloseMessenger();
            };
            core.SourceChanged += (_, _) => {
                if (!IsChat(core.Source)) CloseMessenger();
                else if (!IsMessenger(core.Source)) pane.Hide();
            };
            core.NewWindowRequested += (_, e) => {
                e.Handled = true;
                if (e.IsUserInitiated) OpenExternal(e.Uri);
            };
            core.WebMessageReceived += async (_, e) => {
                if (!IsChat(e.Source) || !IsChat(core.Source)) return;
                try {
                    var text = e.TryGetWebMessageAsString();
                    if (text == "hide") { pane.Hide(); return; }
                    if (text.Length > 300 || !IsMessenger(core.Source)) return;
                    using var json = JsonDocument.Parse(text);
                    var rect = json.RootElement;
                    float Read(string key) => rect.GetProperty(key).GetSingle();
                    var next = new RectangleF(Read("x"), Read("y"), Read("width"), Read("height"));
                    if (!(next.X >= 0 && next.Y > 0 && next.Width > 0 && next.Height > 0 &&
                        next.Right <= 1.001 && next.Bottom <= 1.001)) return;
                    area = next;
                    await ShowMessenger();
                } catch (Exception ex) when (ex is JsonException or ArgumentException or KeyNotFoundException or InvalidOperationException or FormatException) {
                    // Ignore messages from other web components.
                }
            };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window === top && location.origin === '" + origin + "') window.__wewinDesktop = true;");
            core.Navigate(origin + "/zalo?tab=messenger");
        }
        catch (Exception ex) {
            MessageBox.Show("Không mở được WeWIN. Kiểm tra Microsoft Edge WebView2.\n" + ex.Message);
            Close();
        }
    }

    void PositionPane()
    {
        var size = hub.ClientSize;
        pane.Bounds = new Rectangle((int)Math.Round(area.X * size.Width), (int)Math.Round(area.Y * size.Height),
            (int)Math.Round(area.Width * size.Width), (int)Math.Round(area.Height * size.Height));
    }

    void CloseMessenger()
    {
        pane.Hide();
        var old = messenger;
        messenger = null;
        old?.Dispose();
    }

    async Task ShowMessenger()
    {
        if (environment == null || IsDisposed || !IsMessenger(hub.CoreWebView2.Source)) return;
        PositionPane();
        pane.Show();
        if (messenger != null) return;
        address.Text = "Đang mở Messenger…";
        var view = new WebView2 { Dock = DockStyle.Fill };
        messenger = view;
        pane.Controls.Add(view);
        view.BringToFront();
        try {
            var options = environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "Messenger" + Guid.NewGuid().ToString("N");
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(environment, options);
            if (messenger != view) return;
            var core = view.CoreWebView2;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SourceChanged += (_, _) => {
                if (messenger == view && Uri.TryCreate(core.Source, UriKind.Absolute, out var uri))
                    address.Text = uri.GetLeftPart(UriPartial.Authority);
            };
            core.NavigationStarting += (_, e) => {
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) && IsMeta(uri)) return;
                e.Cancel = true;
                if (e.IsUserInitiated) OpenExternal(e.Uri);
            };
            core.NewWindowRequested += (_, e) => {
                e.Handled = true;
                if (e.IsUserInitiated) OpenExternal(e.Uri);
            };
            core.Navigate(Inbox);
        }
        catch (Exception ex) {
            if (messenger != view) return;
            CloseMessenger();
            MessageBox.Show("Không mở được khung Messenger. Bạn có thể mở trong trình duyệt.\n" + ex.Message);
        }
    }
}
