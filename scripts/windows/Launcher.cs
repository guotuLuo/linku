using System;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Host = Path.Combine(Root, "runtime", "linku.Host.exe");
    private static readonly bool Hidden = Environment.GetEnvironmentVariable("BULLBEAR_TEST_HIDDEN") == "1";

    // A real create is necessary here. Directory existence does not imply write access.
    private static bool CanWrite(string directory)
    {
        try {
            Directory.CreateDirectory(directory);
            using (var file = new FileStream(Path.Combine(directory, Path.GetRandomFileName()),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose))
                file.WriteByte(1);
            return true;
        } catch (UnauthorizedAccessException) { return false; }
          catch (IOException) { return false; }
    }

    private static string Profile(out bool portable)
    {
        portable = false;
        string custom = Environment.GetEnvironmentVariable("BULLBEAR_DATA");
        if (!String.IsNullOrWhiteSpace(custom)) return Path.GetFullPath(custom);

        var sid = WindowsIdentity.GetCurrent().User;
        string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BullBear");
        string local = Path.GetFullPath(Path.Combine(Root, "..", "BullBear-Desktop-Data", sid.Value));
        const string file = @"store\workspace.json";
        // The installed and portable launchers must resolve the same profile BEFORE
        // taking the instance lock. Keep live data out of the versioned binaries.
        string installed = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs", "linku");
        string marker = Path.Combine(installed, "portable-root.txt");
        if (String.Equals(Path.GetDirectoryName(Root.TrimEnd('\\')), installed,
                StringComparison.OrdinalIgnoreCase) && File.Exists(marker)) {
            if ((File.GetAttributes(marker) & FileAttributes.ReparsePoint) != 0 ||
                new FileInfo(marker).Length > 32768)
                throw new InvalidOperationException("工作区路径文件无效，请重新安装工作台。");
            string portableRoot = File.ReadAllText(marker, Encoding.UTF8).Trim();
            if (portableRoot.Length < 4 || portableRoot[1] != ':' || portableRoot[2] != '\\' ||
                !String.Equals(Path.GetFileName(portableRoot), "BullBear-Desktop-Data", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("工作区路径无效，请重新安装工作台。");
            local = Path.GetFullPath(Path.Combine(portableRoot, sid.Value));
            if (!File.Exists(Path.Combine(local, file)))
                throw new InvalidOperationException("找不到原工作区。请恢复 BullBear-Desktop-Data 目录后重新打开。");
        }
        if (!File.Exists(Path.Combine(local, file)) && CanWrite(Path.Combine(home, "store"))) return home;

        // Keep the portable workspace outside the archives and private to this Windows user.
        portable = true;
        var access = new DirectorySecurity();
        access.SetAccessRuleProtection(true, false);
        access.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None,
            AccessControlType.Allow));
        string parent = Path.GetDirectoryName(local);
        Directory.CreateDirectory(parent);
        if ((File.GetAttributes(parent) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("请使用本机专用的数据目录。");
        Directory.CreateDirectory(local, access);
        // An elevated user's default owner can be the local Administrators group.
        // Check the actual access rules, including on a previously created directory.
        var acl = Directory.GetAccessControl(local);
        var owner = (SecurityIdentifier)acl.GetOwner(typeof(SecurityIdentifier));
        var rules = acl.GetAccessRules(true, true, typeof(SecurityIdentifier));
        if ((File.GetAttributes(local) & FileAttributes.ReparsePoint) != 0 ||
            !(sid.Equals(owner) || owner.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid)) ||
            !acl.AreAccessRulesProtected || rules.Count != 1 || !sid.Equals(rules[0].IdentityReference) ||
            ((FileSystemAccessRule)rules[0]).AccessControlType != AccessControlType.Allow)
            throw new InvalidOperationException("请将完整程序解压到自己的可写目录。");
        return local;
    }

    private static void ImportOnce(string profile)
    {
        string source = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "BullBear", "store", "workspace.json");
        string store = Path.Combine(profile, "store");
        string target = Path.Combine(store, "workspace.json");
        if (File.Exists(target) || !File.Exists(source)) return;
        Directory.CreateDirectory(store);
        string temp = Path.Combine(store, Path.GetRandomFileName());
        try {
            File.Copy(source, temp, false);
            File.Move(temp, target);
        } finally {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr handle, int cmd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr handle);

    // Explorer otherwise opens at the upper left. Only observe native dialogs
    // shown by this Electron process, never other applications or a user's drag.
    private delegate void WinEvent(IntPtr hook, uint kind, IntPtr window, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module,
        WinEvent callback, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, int cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int max);
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int width, int height, int flags);

    private static void CenterDialog(IntPtr hook, uint kind, IntPtr window, int obj, int child, uint thread, uint time)
    {
        if (obj != 0 || child != 0 || window == IntPtr.Zero) return;
        var name = new StringBuilder(32);
        GetClassName(window, name, name.Capacity);
        if (name.ToString() != "#32770") return;
        var owner = GetWindow(window, 4); // GW_OWNER
        Rect parent, box;
        if (owner == IntPtr.Zero || !GetWindowRect(owner, out parent) || !GetWindowRect(window, out box)) return;
        var work = Screen.FromHandle(owner).WorkingArea;
        int width = box.Right - box.Left, height = box.Bottom - box.Top;
        int x = Math.Max(work.Left, Math.Min(parent.Left + (parent.Right - parent.Left - width) / 2, work.Right - width));
        int y = Math.Max(work.Top, Math.Min(parent.Top + (parent.Bottom - parent.Top - height) / 2, work.Bottom - height));
        SetWindowPos(window, IntPtr.Zero, x, y, 0, 0, 1 | 4 | 0x10); // move only
    }

    private static int Run(string profile, EventWaitHandle activate, string[] args)
    {
        var info = new ProcessStartInfo(Host) { UseShellExecute = false, WorkingDirectory = Root };
        info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        info.EnvironmentVariables["BULLBEAR_DATA"] = profile;
        // Only Playwright's disposable test workspace may request debug ports.
        if (Hidden && Path.GetFileName(profile).StartsWith("bullbear-check-", StringComparison.Ordinal)
            && args.Length == 2 && args[0] == "--inspect=0" && args[1] == "--remote-debugging-port=0")
            info.Arguments = "--inspect=0 --remote-debugging-port=0";

        using (var child = Process.Start(info)) {
            var wake = ThreadPool.RegisterWaitForSingleObject(activate, (state, timedOut) => {
                try {
                    child.Refresh();
                    var window = child.MainWindowHandle;
                    if (window == IntPtr.Zero) return;
                    if (IsIconic(window)) ShowWindowAsync(window, 9);
                    SetForegroundWindow(window);
                } catch (InvalidOperationException) { /* Already closing. */ }
            }, null, Timeout.Infinite, false);
            // Out-of-process WinEvents are delivered on the registering thread's message loop.
            using (var loop = new Control()) {
                loop.CreateControl();
                WinEvent center = CenterDialog;
                const uint show = 0x8002; // EVENT_OBJECT_SHOW
                var hook = SetWinEventHook(show, show, IntPtr.Zero, center, (uint)child.Id, 0, 0);
                child.Exited += (sender, e) => loop.BeginInvoke((Action)Application.ExitThread);
                child.EnableRaisingEvents = true;
                Application.Run();
                if (hook != IntPtr.Zero) UnhookWinEvent(hook);
                GC.KeepAlive(center);
            }
            wake.Unregister(null);
            return child.ExitCode;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try {
            if (!File.Exists(Host) || !File.Exists(Path.Combine(Root, "runtime", "resources", "app.asar")))
                throw new InvalidOperationException("程序文件不完整。请解压整个压缩包后再打开 linku.exe。");
            bool portable, first;
            string profile = Profile(out portable);
            string id;
            using (var hash = SHA256.Create())
                id = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(profile.ToUpperInvariant())));
            // Keep the lock shared with older installations during upgrades.
            // Electron relaunch waits for the host, but its parent launcher can
            // still be releasing the workspace event. Never bypass that lock.
            int attempts = args.Length == 1 && args[0] == "--after-update" ? 80 : 0;
            while (true) {
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset,
                    @"Local\BullBear.Activate." + id, out first)) {
                    if (first) {
                        if (portable) ImportOnce(profile);
                        int code = Run(profile, signal, args);
                        if (code != 0) Report("桌面进程已退出。请检查程序和工作区权限。若从解压目录启动，请运行 Install-linku.ps1 -UpdateShortcut 后使用 linku 快捷方式。", code);
                        return code;
                    }
                    if (attempts-- <= 0) { signal.Set(); return 0; }
                }
                Thread.Sleep(75);
            }
        } catch (Exception ex) {
            Report(ex is InvalidOperationException ? ex.Message :
                "无法启动，请检查程序文件及工作区的写入权限。", ex.HResult);
            return 1;
        }
    }

    private static void Report(string message, int code)
    {
        string detail = message + "\r\n0x" + code.ToString("X8");
        if (Hidden) Console.Error.WriteLine(detail);
        else MessageBox.Show(detail, "linku 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
