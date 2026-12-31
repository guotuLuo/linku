// Native layout probe for the disposable --folder-layout test process only.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class PickerBounds
{
    private delegate bool Visit(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(int thread, Visit visit, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr param, StringBuilder value);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, int cmd);
    [DllImport("user32.dll")] private static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int width, int height, int flags);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    private static Rectangle Bounds(IntPtr handle)
    {
        Rect r;
        if (!GetWindowRect(handle, out r)) throw new InvalidOperationException("Cannot measure native window");
        return Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
    }

    private static int Main(string[] args)
    {
        SetProcessDPIAware();
        int pid = Int32.Parse(args[0]);
        var app = Process.GetProcessById(pid);
        if (app.ProcessName != "linku.Host") { Console.Error.WriteLine("Unexpected host " + app.ProcessName); return 7; }
        IntPtr dialog = IntPtr.Zero, owner = IntPtr.Zero;
        var watch = Stopwatch.StartNew();
        while (dialog == IntPtr.Zero && watch.ElapsedMilliseconds < 6000) {
            app.Refresh();
            foreach (ProcessThread thread in app.Threads) {
                EnumThreadWindows(thread.Id, (window, data) => {
                    var name = new StringBuilder(80);
                    GetClassName(window, name, name.Capacity);
                    if (name.ToString() != "#32770" || !IsWindowVisible(window)) return true;
                    IntPtr parent = GetWindow(window, 4); // GW_OWNER
                    int process;
                    if (parent == IntPtr.Zero || GetWindowThreadProcessId(parent, out process) == 0 || process != pid)
                        return true;
                    dialog = window;
                    owner = parent;
                    return false;
                }, IntPtr.Zero);
                if (dialog != IntPtr.Zero) break;
            }
            if (dialog == IntPtr.Zero) Thread.Sleep(30);
        }
        if (dialog == IntPtr.Zero) { Console.Error.WriteLine("Missing native picker"); return 2; }
        try {
            Thread.Sleep(250);
            if (args.Length == 2 && args[1] == "export") {
                var title = new StringBuilder(80);
                GetWindowText(dialog, title, title.Capacity);
                if (title.ToString() != "导出会话") { Console.Error.WriteLine("Unexpected dialog"); return 3; }
                // Only touch the filename field of this test's Save As dialog.
                string folder = AppDomain.CurrentDomain.BaseDirectory;
                if (!new DirectoryInfo(folder).Name.StartsWith("bullbear-check-")) return 4;
                string destination = null;
                EnumChildWindows(dialog, (control, data) => {
                    int process;
                    var kind = new StringBuilder(80);
                    GetClassName(control, kind, kind.Capacity);
                    if (kind.ToString() != "Edit" || !IsWindowVisible(control) ||
                        GetWindowThreadProcessId(control, out process) == 0 || process != pid) return true;
                    var filename = new StringBuilder(512);
                    SendMessage(control, 0xD, new IntPtr(filename.Capacity), filename);
                    string ext = Path.GetExtension(filename.ToString());
                    if (filename.ToString() != "本地续接示例" + ext || (ext != ".md" && ext != ".pdf" && ext != ".png")) return true;
                    destination = Path.Combine(folder, "fixture" + ext);
                    if (File.Exists(destination)) { destination = null; return false; }
                    SendMessage(control, 0xC, IntPtr.Zero, new StringBuilder(destination));
                    return false;
                }, IntPtr.Zero);
                if (destination == null) return 5;
                PostMessage(dialog, 0x111, new IntPtr(1), IntPtr.Zero);
                for (int i = 0; i < 120 && !File.Exists(destination); i++) Thread.Sleep(30);
                return File.Exists(destination) ? 0 : 6;
            }
            Rectangle box = Bounds(dialog);
            Rectangle work = Screen.FromHandle(owner).WorkingArea;
            Rectangle main = IsZoomed(owner) ? work : Bounds(owner);
            int x = Math.Max(work.Left, Math.Min(main.Left + (main.Width - box.Width) / 2, work.Right - box.Width));
            int y = Math.Max(work.Top, Math.Min(main.Top + (main.Height - box.Height) / 2, work.Bottom - box.Height));
            Console.WriteLine("Owner {0}  picker {1}  delta ({2}, {3})", main, box, box.Left - x, box.Top - y);
            if (Math.Abs(box.Left - x) > 1 || Math.Abs(box.Top - y) > 1) return 1;
            if (args.Length == 2 && args[1] == "offset") {
                // Simulate dragging the open picker, then move the hidden test owner off center.
                const int moveOnly = 1 | 4 | 0x10;
                if (!SetWindowPos(dialog, IntPtr.Zero, work.Left + 12, work.Top + 9, 0, 0, moveOnly)) return 1;
                Thread.Sleep(200);
                if (Bounds(dialog).Location != new Point(work.Left + 12, work.Top + 9)) return 1;
                if (!SetWindowPos(owner, IntPtr.Zero, work.Left + 24, work.Top + 36, 0, 0, moveOnly)) return 1;
            }
            return 0;
        } finally {
            PostMessage(dialog, 0x10, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE cancels this test's picker.
        }
    }
}
