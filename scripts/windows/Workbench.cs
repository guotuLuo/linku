using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class Workbench : Form
{
    private readonly string profile;
    private readonly EventWaitHandle activate;
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 250 };
    private Process host;
    private readonly bool nodeWindow;
    private readonly string node;
    private StreamReader reader;
    private StreamWriter writer;
    private bool closing, loaded;
    private readonly Stopwatch startup = Stopwatch.StartNew();
    internal int ExitCode { get; private set; }

    internal Workbench(string data, EventWaitHandle signal, bool external, string installedNode)
    {
        nodeWindow = external;
        node = installedNode;
        profile = data;
        activate = signal;
        Text = "BullBear";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(780, 580);
        Size = new Size(1240, 824);
        BackColor = Color.FromArgb(246, 246, 246);
        if (Launcher.Hidden) { Opacity = 0; ShowInTaskbar = false; }
        Controls.Add(view);
        Shown += Open;
        timer.Tick += (s, e) => {
            if (activate.WaitOne(0)) {
                if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, 9); // SW_RESTORE
                Activate();
            }
            if (!loaded && startup.Elapsed.TotalSeconds > 25) Fail("等待工作台启动超时。", null);
        };
    }

    private void ConnectHost()
    {
        if (nodeWindow) {
            reader = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
            writer.WriteLine("profile " + Convert.ToBase64String(Encoding.UTF8.GetBytes(profile)));
            return;
        }
        string runtime = Path.GetDirectoryName(Launcher.Host);
        string temp = Directory.CreateDirectory(Path.Combine(profile, "tmp")).FullName;
        var info = new ProcessStartInfo(node ?? Launcher.Host, node != null ? "windows.cjs" : @"""resources\app.asar\windows.cjs""") {
            WorkingDirectory = runtime, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
        };
        if (node == null) info.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
        else info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        info.EnvironmentVariables["BULLBEAR_DATA"] = profile;
        info.EnvironmentVariables["BULLBEAR_DESKTOP"] = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        info.EnvironmentVariables["TMP"] = info.EnvironmentVariables["TEMP"] = temp;
        host = Process.Start(info);
        reader = host.StandardOutput;
        writer = host.StandardInput;
    }

    private Task<string> ReadHostLine()
    {
        return nodeWindow ? Task.Run(() => reader.ReadLine()) : reader.ReadLineAsync();
    }

    private async void Open(object sender, EventArgs args)
    {
        timer.Start();
        string failure = "本机服务启动失败，请检查工作区和程序文件。";
        try {
            ConnectHost();
            string first = await ReadHostLine();
            if (closing) return;
            if (first == "port") { Fail("本机端口被占用，请检查 BULLBEAR_PORT。", null); return; }
            Uri url;
            if (!Uri.TryCreate(first, UriKind.Absolute, out url) || url.Scheme != "http" ||
                url.Host != "127.0.0.1" || !url.Fragment.StartsWith("#key=")) {
                Fail(failure, null);
                return;
            }
            Listen();
            failure = "无法创建工作台窗口，请检查 Microsoft Edge WebView2 运行时及工作区写入权限。";
            // Keep automated UI tests on a disposable profile, independent of the install location.
            CoreWebView2EnvironmentOptions options = null;
            if (Launcher.Hidden && !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("BULLBEAR_DATA"))
                && Path.GetFileName(profile).StartsWith("bullbear-check-", StringComparison.Ordinal)
                && Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") == "--remote-debugging-port=0")
                options = new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = "--remote-debugging-port=0" };
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(profile, "WebView2"), options);
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            var browser = view.CoreWebView2;
            browser.Settings.AreDevToolsEnabled = false;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Settings.IsWebMessageEnabled = false;
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.Settings.IsPasswordAutosaveEnabled = false;
            browser.Settings.IsGeneralAutofillEnabled = false;
            browser.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
            browser.NewWindowRequested += (s, e) => e.Handled = true;
            browser.DownloadStarting += (s, e) => e.Cancel = true;
            browser.NavigationStarting += (s, e) => {
                Uri next;
                e.Cancel = !Uri.TryCreate(e.Uri, UriKind.Absolute, out next) ||
                    next.Scheme != url.Scheme || next.Host != url.Host || next.Port != url.Port;
            };
            browser.NavigationCompleted += (s, e) => {
                if (!e.IsSuccess) { if (!loaded) Fail("工作台页面加载失败。", null); return; }
                loaded = true;
                Text = "BullBear";
                view.Focus();
            };
            browser.WindowCloseRequested += (s, e) => Close();
            browser.ProcessFailed += (s, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Fail("工作台窗口已退出，请重新打开 BullBear。", null);
            };
            // Use the OS frame until the local page has mounted its own window controls.
            await PrepareWindowFrame(browser, url);
            if (!closing) browser.Navigate(url.AbsoluteUri);
        } catch (Exception ex) { Fail(failure, ex); }
    }

    // Only the host can request a folder. The page never receives a native object.
    private async void Listen()
    {
        try {
            while (!closing) {
                string command = await ReadHostLine();
                if (closing) return;
                if (command == null) break;
                if (command != "pick account" && command != "pick project") continue;
                string selected = null;
                try {
                    selected = FolderPicker.Pick(this, command == "pick account");
                } catch (System.Runtime.InteropServices.COMException ex) {
                    if (!closing) Launcher.Report("无法打开系统文件夹选择器。", ex);
                }
                if (!closing) writer.WriteLine(String.IsNullOrEmpty(selected) ? ""
                    : Convert.ToBase64String(Encoding.UTF8.GetBytes(selected)));
            }
            Fail("本机服务已停止，请重新打开 BullBear。", null);
        } catch (Exception ex) { Fail("本机服务连接中断。", ex); }
    }

    private void Fail(string reason, Exception ex)
    {
        if (closing) return;
        closing = true;
        timer.Stop();
        ExitCode = 1;
        Launcher.Report(reason, ex);
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true;
        timer.Dispose();
        if (host != null) {
            try {
                host.StandardInput.Close();
                if (!host.WaitForExit(2500)) host.Kill();
            } catch (InvalidOperationException) { }
            host.Dispose();
        }
        base.OnFormClosing(e);
    }
}
