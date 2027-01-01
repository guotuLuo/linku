using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

// Extract only into a new, empty, per-update staging directory. Keep the
// verified file open without write sharing between hashing and extraction.
// This process cannot change shortcuts or execute anything in the archive.
internal static class UnpackUpdate {
    private static void Check(bool ok) {
        if (!ok) throw new InvalidDataException();
    }

    private static void PlainDirectory(string dir) {
        Check(Directory.Exists(dir) && (File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0);
    }

    private static void Extract(string file, string root, string version, string expected) {
        Check(Regex.IsMatch(version, @"^\d{1,6}\.\d{1,6}\.\d{1,6}$"));
        Check(Regex.IsMatch(expected, @"^[0-9a-f]{64}$"));
        Check(root == Path.GetFullPath(root) && Regex.IsMatch(Path.GetFileName(root),@"^\.linku-update-[a-zA-Z0-9]{6}$"));
        PlainDirectory(root);
        PlainDirectory(Path.GetDirectoryName(root));
        Check(Directory.GetFileSystemEntries(root).Length == 0);
        Check((File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0);
        string prefix = "linku-" + version + "-win-x64/";
        using (var stream = File.Open(file,FileMode.Open,FileAccess.Read,FileShare.Read)) {
            Check(stream.Length > 0 && stream.Length <= 536870912);
            using (var hash = SHA256.Create())
                Check(BitConverter.ToString(hash.ComputeHash(stream)).Replace("-","").ToLowerInvariant() == expected);
            stream.Position = 0;
            using (var zip = new ZipArchive(stream,ZipArchiveMode.Read)) {
                Check(zip.Entries.Count > 0 && zip.Entries.Count <= 4096);
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                long remaining = 1024L * 1024 * 1024;
                var buffer = new byte[131072];
                foreach(var entry in zip.Entries) {
                    var name = entry.FullName.Replace('\\','/');
                    Check(name.StartsWith(prefix,StringComparison.Ordinal));
                    if(name == prefix) continue;
                    string relative = name.Substring(prefix.Length).TrimEnd('/');
                    Check(relative.Length > 0 && relative.Length <= 220 && seen.Add(relative));
                    foreach(var part in relative.Split('/')) {
                        Check(Regex.IsMatch(part,@"^[a-zA-Z0-9_+.-]+$") && !part.EndsWith(".") &&
                            !Regex.IsMatch(part,@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)",RegexOptions.IgnoreCase));
                    }
                    Check(relative.StartsWith("runtime/",StringComparison.Ordinal) || relative == "runtime" ||
                        Regex.IsMatch(relative,@"^(linku\.exe|linku-(Desktop|Web)\.cmd|LICENSE-[\w.-]+\.txt|README\.md|account\.md|account-schema\.sql|ENTERPRISE\.md|policy\.example\.json|Install-linku\.ps1)$"));
                    var target = Path.GetFullPath(Path.Combine(root,relative));
                    Check(target.StartsWith(root + "\\",StringComparison.OrdinalIgnoreCase));
                    var parent = Path.GetDirectoryName(target);
                    Directory.CreateDirectory(parent);
                    PlainDirectory(parent);
                    if (name.EndsWith("/")) {
                        Directory.CreateDirectory(target);
                        continue;
                    }
                    Check(entry.Length <= remaining);
                    using(var source = entry.Open())
                    using(var output = new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                        int n;
                        long actual = 0;
                        while ((n=source.Read(buffer,0,buffer.Length))>0) {
                            Check((actual += n) <= entry.Length);
                            output.Write(buffer,0,n);
                        }
                        Check(actual == entry.Length);
                        remaining -= actual;
                    }
                }
            }
        }
        foreach(var relative in new[]{ "linku.exe", @"runtime\linku.Host.exe" })
            Check(FileVersionInfo.GetVersionInfo(Path.Combine(root,relative)).ProductVersion == version);
        Check(File.Exists(Path.Combine(root,@"runtime\resources\app.asar")));
    }

    public static int Main(string[] args) {
        try {
            Check(args.Length==4);
            Extract(args[0],args[1],args[2],args[3]);
            return 0;
        } catch (IOException) {return 2;}
          catch (UnauthorizedAccessException) {return 3;}
          catch (Exception) {return 1;}
    }
}
