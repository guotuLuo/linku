using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// The launcher targets .NET Framework, whose FolderBrowserDialog uses the
// legacy tree view. Use the Windows Common Item Dialog in folder mode.
internal static class FolderPicker
{
    private const int Cancelled = unchecked((int)0x800704C7);
    private const uint NoChangeDir = 0x8, PickFolders = 0x20, ForceFileSystem = 0x40,
        PathMustExist = 0x800, DontAddToRecent = 0x02000000;
    private const uint FileSystemPath = 0x80058000;

    // Keep Explorer's last folder and view settings separate for the two pickers.
    private static readonly Guid Projects = new Guid("038005AB-6992-4CCF-80D8-EF34C89A6D26");
    private static readonly Guid Accounts = new Guid("E62AC8AE-979C-437D-88D3-B77274AD5B43");
    private static string lastProject, lastAccount;

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHCreateItemFromParsingName(string path, IntPtr context,
        ref Guid iid, out IShellItem item);

    // Windows may disable folder history. Remember successful choices for this
    // process only, and let Explorer choose a default if the path disappeared.
    private static void RestoreFolder(IFileDialog dialog, string path)
    {
        if (String.IsNullOrEmpty(path) || !Directory.Exists(path)) return;
        Guid iid = typeof(IShellItem).GUID;
        IShellItem folder;
        if (SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out folder) < 0) return;
        try {
            dialog.SetFolder(folder);
        } catch (COMException) {
            // An unavailable location must not prevent opening a different one.
        } finally {
            Marshal.ReleaseComObject(folder);
        }
    }

    [ComImport, Guid("00000114-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IOleWindow
    {
        [PreserveSig] int GetWindow(out IntPtr handle);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int width, int height, int flags);

    private static int Center(int origin, int span, int size, int min, int max)
    {
        return Math.Max(min, Math.Min(origin + (span - size) / 2, max - size));
    }

    private static int Show(IFileDialog dialog, Form owner)
    {
        // The shell creates the picker HWND inside Show's modal message loop.
        // Position this dialog once, after Explorer has restored its saved size.
        var window = dialog as IOleWindow;
        if (window == null) return dialog.Show(owner.Handle);
        using (var ready = new Timer { Interval = 1 }) {
            ready.Tick += (sender, args) => {
                IntPtr handle;
                Rect rect;
                if (window.GetWindow(out handle) < 0 || handle == IntPtr.Zero ||
                    !IsWindowVisible(handle) || !GetWindowRect(handle, out rect)) return;
                ready.Stop();
                Rectangle area = Screen.FromControl(owner).WorkingArea;
                Rectangle bounds = owner.WindowState == FormWindowState.Maximized ? area : owner.Bounds;
                int x = Center(bounds.Left, bounds.Width, rect.Right - rect.Left, area.Left, area.Right);
                int y = Center(bounds.Top, bounds.Height, rect.Bottom - rect.Top, area.Top, area.Bottom);
                const int NoSize = 1, NoZOrder = 4, NoActivate = 0x10;
                SetWindowPos(handle, IntPtr.Zero, x, y, 0, 0, NoSize | NoZOrder | NoActivate);
            };
            ready.Start();
            return dialog.Show(owner.Handle);
        }
    }

    internal static string Pick(Form owner, bool account)
    {
        IFileDialog dialog = null;
        IShellItem item = null;
        try {
            dialog = (IFileDialog)new FileOpenDialog();
            Guid client = account ? Accounts : Projects;
            dialog.SetClientGuid(ref client);
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | PickFolders | ForceFileSystem | PathMustExist | NoChangeDir | DontAddToRecent);
            dialog.SetTitle(account ? "选择 Codex 账号目录" : "打开文件夹");
            dialog.SetOkButtonLabel("选择文件夹");
            RestoreFolder(dialog, account ? lastAccount : lastProject);
            int result = Show(dialog, owner);
            if (result == Cancelled) return null;
            Marshal.ThrowExceptionForHR(result);
            dialog.GetResult(out item);
            string path;
            item.GetDisplayName(FileSystemPath, out path);
            if (account) lastAccount = path;
            else lastProject = path;
            return path;
        } finally {
            if (item != null) Marshal.ReleaseComObject(item);
            if (dialog != null) Marshal.ReleaseComObject(dialog);
        }
    }

    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    // COM methods must appear in native vtable order, including unused slots.
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem folder);
        void SetFolder(IShellItem folder);
        void GetFolder(out IShellItem folder);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
        void AddPlace(IShellItem item, uint location);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string extension);
        void Close(int result);
        void SetClientGuid(ref Guid client);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
}
