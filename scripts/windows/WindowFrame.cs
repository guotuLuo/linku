using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed partial class Workbench
{
    // Keep WS_CAPTION, WS_THICKFRAME and the system menu. Windows still manages
    // the resize borders, shadows, Aero Snap, keyboard shortcuts and work area.
    private const int WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84, WM_SYSCOMMAND = 0x112;
    private const int WM_DPICHANGED = 0x02E0;
    private const int HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
    private const int SC_MINIMIZE = 0xF020, SC_MAXIMIZE = 0xF030, SC_RESTORE = 0xF120, SC_CLOSE = 0xF060;
    private const int SWP_FRAMECHANGED = 0x20, SWP_NOMOVE = 2, SWP_NOSIZE = 1, SWP_NOZORDER = 4, SWP_NOACTIVATE = 0x10;
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int width, int height, int flags);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr window, int attribute,
        ref int value, int size);

    private bool integrated, wasMaximized;
    private int resizeBand = 4;

    private void UpdateFrameMetrics(double dpi, Rectangle work)
    {
        double scale = dpi / 96.0;
        resizeBand = Math.Max(4, (int)Math.Round(4 * scale));
        MinimumSize = new Size(Math.Min(work.Width, (int)Math.Round(780 * scale)),
            Math.Min(work.Height, (int)Math.Round(580 * scale)));
    }

    private bool exporting;
    // The renderer can suggest a filename, never a directory. Keep arbitrary browser downloads blocked.
    private async void SaveExport(CoreWebView2 browser, string message)
    {
        if (exporting || closing || message == null || message.Length > 46000000) return;
        string[] fields = message.Split(new char[] { ':' }, 5);
        Guid request;
        if (fields.Length != 5 || !Guid.TryParseExact(fields[1], "D", out request)) return;
        exporting = true;
        string result = "error";
        try {
            string ext = fields[2];
            if (ext != "md" && ext != "pdf" && ext != "png") return;
            string name = fields[3];
            if (name.Length < 1 || name.Length > 100 || name.IndexOfAny(System.IO.Path.GetInvalidFileNameChars()) >= 0) return;
            byte[] content = Convert.FromBase64String(fields[4]);
            if (content.Length == 0 || content.Length > 33554432) return;
            if (ext == "md") new System.Text.UTF8Encoding(false, true).GetCharCount(content);
            if (ext == "pdf" && (content.Length < 5 || System.Text.Encoding.ASCII.GetString(content, 0, 5) != "%PDF-")) return;
            if (ext == "png" && (content.Length < 8 || BitConverter.ToString(content, 0, 8) != "89-50-4E-47-0D-0A-1A-0A")) return;
            // Never enter a modal loop inside a WebView2 message callback.
            await Task.Yield();
            if (closing) return;
            using (var save = new SaveFileDialog()) {
                save.Title = "导出会话";
                save.DefaultExt = ext;
                save.Filter = ext.ToUpperInvariant() + " (*." + ext + ")|*." + ext;
                save.FileName = name + "." + ext;
                save.RestoreDirectory = true;
                save.OverwritePrompt = true;
                if (save.ShowDialog(this) != DialogResult.OK) { result = "cancel"; return; }
                if (!String.Equals(System.IO.Path.GetExtension(save.FileName), "." + ext, StringComparison.OrdinalIgnoreCase)) return;
                using (var output = save.OpenFile())
                    await output.WriteAsync(content, 0, content.Length);
                result = "done";
            }
        } catch (Exception) {
            result = "error";
        } finally {
            exporting = false;
            if (!closing) browser.PostWebMessageAsString("export:" + fields[1] + ":" + result);
        }
    }

    private async Task PrepareWindowFrame(CoreWebView2 browser, Uri start)
    {
        // WebView2 does the native caption hit testing for CSS app-region:drag,
        // including double click, right click and dragging from a maximized window.
        try {
            browser.Settings.IsNonClientRegionSupportEnabled = true;
        } catch (NotImplementedException) { return; }
          catch (NotSupportedException) { return; }
          catch (COMException) { return; }

        using (Graphics g = CreateGraphics())
            UpdateFrameMetrics(g.DpiX, Screen.FromControl(this).WorkingArea);
        string origin = start.GetLeftPart(UriPartial.Authority);
        await browser.AddScriptToExecuteOnDocumentCreatedAsync(
            "if (window === top && location.origin === '" + origin + "' && location.pathname === '/') " +
            "Object.defineProperty(window, '__bullBearFrame', {value:true});");
        if (closing) return;
        browser.Settings.IsWebMessageEnabled = true;
        browser.WebMessageReceived += (sender, e) => {
            Uri source;
            if (closing || !Uri.TryCreate(e.Source, UriKind.Absolute, out source) ||
                source.GetLeftPart(UriPartial.Authority) != origin || source.AbsolutePath != "/") return;
            if (e.WebMessageAsJson.StartsWith("\"export:", StringComparison.Ordinal)) {
                SaveExport(browser, e.TryGetWebMessageAsString());
                return;
            }
            // The page has no host objects. Only literal caption actions reach the switch.
            switch (e.WebMessageAsJson) {
                case "\"frame:light\"":
                case "\"frame:dark\"":
                    UpdateFrame(e.WebMessageAsJson == "\"frame:dark\"");
                    break;
                case "\"frame:minimize\"": WindowCommand(SC_MINIMIZE); break;
                case "\"frame:maximize\"": WindowCommand(IsZoomed(Handle) ? SC_RESTORE : SC_MAXIMIZE); break;
                case "\"frame:close\"": WindowCommand(SC_CLOSE); break;
            }
        };
    }

    private void WindowCommand(int command)
    {
        if (integrated) PostMessage(Handle, WM_SYSCOMMAND, (IntPtr)command, IntPtr.Zero);
    }

    private void UpdateFrame(bool dark)
    {
        BackColor = dark ? Color.FromArgb(17, 20, 24) : Color.White;
        int theme = dark ? 1 : 0, edge = dark ? 0x342923 : 0xF0EAE7;
        // Older Windows builds simply ignore the optional theme attributes.
        DwmSetWindowAttribute(Handle, 20, ref theme, sizeof(int));
        DwmSetWindowAttribute(Handle, 34, ref edge, sizeof(int));
        if (!integrated) {
            integrated = true;
            SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        SyncWindowState();
    }

    private void SyncWindowState()
    {
        wasMaximized = IsZoomed(Handle);
        // Leave a few pixels to the top-level HWND so the WebView child never
        // swallows the top and corner resize handles. No gutter when maximized.
        Padding = new Padding(0, wasMaximized ? 0 : resizeBand, 0, 0);
        view.CoreWebView2.PostWebMessageAsString(wasMaximized ? "frame:maximized" : "frame:normal");
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (integrated && !closing && IsHandleCreated && WindowState != FormWindowState.Minimized &&
            wasMaximized != IsZoomed(Handle)) SyncWindowState();
    }

    // After the OS has restored the correct bounds, .NET Framework's Form
    // recalculates them from the client size as if we still had a caption.
    // Discard only that redundant caption adjustment; never constrain sizing
    // by the system, including dragging, snapping and monitor changes.
    protected override void SetBoundsCore(int x, int y, int width, int height, BoundsSpecified specified)
    {
        if (integrated && WindowState == FormWindowState.Normal && Bounds == RestoreBounds &&
            x == Left && y == Top && width == Width && height > Height &&
            height == base.SizeFromClientSize(ClientSize).Height) height = Height;
        base.SetBoundsCore(x, y, width, height, specified);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_DPICHANGED && m.LParam != IntPtr.Zero) {
            // Use the OS-suggested physical bounds. WebView2 handles its own raster scale.
            Rectangle target = Rectangle.FromLTRB(Marshal.ReadInt32(m.LParam, 0), Marshal.ReadInt32(m.LParam, 4),
                Marshal.ReadInt32(m.LParam, 8), Marshal.ReadInt32(m.LParam, 12));
            UpdateFrameMetrics((int)(m.WParam.ToInt64() & 0xffff), Screen.FromRectangle(target).WorkingArea);
            SetWindowPos(m.HWnd, IntPtr.Zero, target.X, target.Y, target.Width, target.Height,
                SWP_NOZORDER | SWP_NOACTIVATE);
            if (integrated && !closing) SyncWindowState();
            m.Result = IntPtr.Zero;
            return;
        }
        if (integrated && m.Msg == WM_NCCALCSIZE && m.LParam != IntPtr.Zero) {
            // RECT is first in NCCALCSIZE_PARAMS, and is the entire argument
            // when wParam == 0. Keep the native sides and bottom. Maximized
            // windows extend beyond the monitor by the invisible resize inset.
            int left = Marshal.ReadInt32(m.LParam, 0), top = Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            int inset = IsZoomed(m.HWnd) ? Math.Max(0, Marshal.ReadInt32(m.LParam, 0) - left) : 0;
            Marshal.WriteInt32(m.LParam, 4, top + inset);
            m.Result = IntPtr.Zero;
            return;
        }
        if (integrated && m.Msg == WM_NCHITTEST && !IsZoomed(m.HWnd)) {
            int xy = unchecked((int)m.LParam.ToInt64());
            Point point = PointToClient(new Point((short)xy, (short)(xy >> 16)));
            if (point.Y >= 0 && point.Y < resizeBand) {
                int corner = resizeBand * 3;
                m.Result = (IntPtr)(point.X < corner ? HTTOPLEFT :
                    point.X >= ClientSize.Width - corner ? HTTOPRIGHT : HTTOP);
                return;
            }
        }
        base.WndProc(ref m);
    }
}
