using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;

internal static class StudioUpdate
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static string appExe;
    private static string mode;

    private static bool Installed(string version, string expected)
    {
        try {
            string path = Path.Combine(Path.GetDirectoryName(appExe), "resources", "studio-install.txt");
            string[] fields = File.ReadAllText(path).Trim().Split('|');
            return fields.Length == 4 && fields[0] == version && fields[1] == mode &&
                String.Equals(fields[3], expected, StringComparison.OrdinalIgnoreCase) && File.Exists(appExe) &&
                File.Exists(Path.Combine(Path.GetDirectoryName(appExe), "resources", "app.asar"));
        } catch { return false; }
    }

    private static FileStream Checked(string file, string expected)
    {
        FileStream input = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read);
        try {
            using (SHA256 sha = SHA256.Create()) {
                string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
                if (!String.Equals(actual, expected, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
            }
            return input;
        } catch { input.Dispose(); throw; }
    }

    private static bool Install(string path, string version, string hash)
    {
        try {
            // /D must be last and unquoted, including when the folder contains spaces.
            string options = "/S --updated " + (mode == "all" ? "/allusers" : "/currentuser") + " /D=" + Path.GetDirectoryName(appExe);
            using (Process setup = Process.Start(new ProcessStartInfo(path, options) { UseShellExecute = false, WorkingDirectory = Root })) {
                setup.WaitForExit();
                return setup.ExitCode == 0 && Installed(version, hash);
            }
        } catch { return false; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 8) return 2;
        appExe = args[1];
        mode = args[3];
        string previous = Path.Combine(Root, "previous.exe");
        string result = "failed";
        bool approved = false;
        try {
            using (Process parent = Process.GetProcessById(Int32.Parse(args[0]))) {
                if (!String.Equals(parent.MainModule.FileName, appExe, StringComparison.OrdinalIgnoreCase) ||
                    !Installed(args[2], args[4]) || Version.Parse(args[6]).CompareTo(Version.Parse(args[2])) <= 0) return 3;
                File.WriteAllText(Path.Combine(Root, "ready"), Process.GetCurrentProcess().Id.ToString());
                if (!parent.WaitForExit(120000) || !File.Exists(Path.Combine(Root, "apply"))) return 4;
            }
            approved = true;
            // Keep both files locked against replacement through setup and any recovery.
            using (FileStream oldFile = Checked(previous, args[4]))
            using (FileStream newFile = Checked(args[5], args[7])) {
                if (Install(args[5], args[6], args[7])) result = "installed";
                else if (Installed(args[2], args[4]) || Install(previous, args[2], args[4])) result = "restored";
            }
        } catch { if (!approved) return 5; }
        try {
            if (result == "failed" && Installed(args[2], args[4])) result = "restored";
            File.WriteAllText(Path.Combine(Root, "result"), result);
            if (result != "failed") {
                using (Process app = Process.Start(new ProcessStartInfo(appExe, result == "installed" ? "--updated" : "--update-restored") {
                    WorkingDirectory = Path.GetDirectoryName(appExe), UseShellExecute = false
                })) { if (app == null) throw new IOException(); }
                return result == "installed" ? 0 : 1;
            }
        } catch { }
        MessageBox.Show("更新未完成，请手动运行已保留的安装包。\n" + previous, "浪浪创意工作台", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 6;
    }
}
