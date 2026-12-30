using System;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Launcher
{
    internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Host = Path.Combine(Root, "runtime", "BullBear.Host.exe");
    internal static readonly bool Hidden = Environment.GetEnvironmentVariable("BULLBEAR_TEST_HIDDEN") == "1";

    // Only use an installed runtime or an explicit absolute path. Do not search the
    // working directory (Explorer can set it to an unrelated, writable folder).
    private static string InstalledNode()
    {
        if (!File.Exists(Path.Combine(Root, "runtime", "windows.cjs"))) return null;
        string explicitPath = Environment.GetEnvironmentVariable("BULLBEAR_NODE");
        if (!String.IsNullOrWhiteSpace(explicitPath)) return ValidNode(explicitPath);
        foreach (string key in new [] { @"HKEY_LOCAL_MACHINE\SOFTWARE\Node.js", @"HKEY_CURRENT_USER\SOFTWARE\Node.js" }) {
            try {
                var dir = Registry.GetValue(key, "InstallPath", null) as string;
                if (String.IsNullOrWhiteSpace(dir)) continue;
                string node = ValidNode(Path.Combine(dir, "node.exe"));
                if (node != null) return node;
            } catch (System.Security.SecurityException) {} catch (UnauthorizedAccessException) {}
        }
        return ValidNode(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"));
    }

    private static string ValidNode(string file)
    {
        try {
            if (file.Length < 4 || file[1] != ':' || (file[2] != '\\' && file[2] != '/')) return null;
            if (!String.Equals(Path.GetFileName(file), "node.exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) return null;
            return FileVersionInfo.GetVersionInfo(file).FileMajorPart >= 22 ? Path.GetFullPath(file) : null;
        } catch (Exception) { return null; }
    }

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
            "Programs", "BullBear");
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

    [STAThread]
    private static int Main(string[] args)
    {
        try {
            bool nodeWindow = args.Length == 1 && args[0] == "--node-window";
            if (nodeWindow && (!Console.IsInputRedirected || !Console.IsOutputRedirected))
                throw new InvalidOperationException("请从 BullBear-Desktop.cmd 打开工作台。");
            if (!File.Exists(Host) || !File.Exists(Path.Combine(Root, "runtime", "resources", "app.asar")))
                throw new InvalidOperationException("程序文件不完整。请解压整个压缩包后再打开 BullBear.exe。");
            bool portable;
            string profile = Profile(out portable);
            string node = nodeWindow ? null : InstalledNode();
            if (!nodeWindow && node == null && !portable && Environment.GetEnvironmentVariable("BULLBEAR_WEBVIEW2") != "1") {
                // The Chromium broker can fail before Electron loads desktop.ts.
                var info = new ProcessStartInfo(Host) { UseShellExecute = false, WorkingDirectory = Root };
                info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                info.EnvironmentVariables["BULLBEAR_DATA"] = profile;
                using (var child = Process.Start(info)) {
                    if (!child.WaitForExit(6000)) return 0;
                    if (child.ExitCode != unchecked((int)0x80000003)) return child.ExitCode;
                }
            }

            string id;
            using (var hash = SHA256.Create())
                id = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(profile.ToUpperInvariant())));
            bool first;
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset,
                @"Local\BullBear.Activate." + id, out first)) {
                if (!first) { signal.Set(); return 0; }
                if (portable) ImportOnce(profile);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var window = new Workbench(profile, signal, nodeWindow, node)) {
                    Application.Run(window);
                    return window.ExitCode;
                }
            }
        } catch (Exception ex) {
            Report(ex is InvalidOperationException ? ex.Message :
                "无法启动，请检查程序文件及工作区的写入权限。", ex);
            return 1;
        }
    }

    internal static void Report(string message, Exception ex)
    {
        string code = ex == null ? "" : "\r\n0x" + ex.HResult.ToString("X8");
        if (Hidden) Console.Error.WriteLine(message + code);
        else MessageBox.Show(message + code, "BullBear 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
