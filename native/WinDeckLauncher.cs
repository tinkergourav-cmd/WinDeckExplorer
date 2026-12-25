using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Web.Script.Serialization;

namespace WinDeck
{
    public static class WinDeckLauncher
    {
        private const string PipeName = "WinDeckExplorerIPC";

        [STAThread]
        public static int Main(string[] args)
        {
            string targetPath = null;
            string selectPath = null;
            bool background = false;
            bool newTab = false;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--background" || a == "--tray")
                {
                    background = true;
                }
                else if (a == "--new-tab")
                {
                    newTab = true;
                }
                else if ((a == "--select" || a == "/select") && i + 1 < args.Length)
                {
                    selectPath = args[++i].Trim('"');
                }
                else if (a.StartsWith("/select,", StringComparison.OrdinalIgnoreCase))
                {
                    selectPath = a.Substring("/select,".Length).Trim('"');
                }
                else if (a == "--open" && i + 1 < args.Length)
                {
                    targetPath = args[++i].Trim('"');
                }
                else if (!a.StartsWith("--"))
                {
                    targetPath = a.Trim('"');
                }
            }

            // Safety: never hijack virtual Windows shell CLSIDs (Control Panel, Recycle Bin, etc.)
            if (!string.IsNullOrEmpty(targetPath) && targetPath.StartsWith("::"))
            {
                try { Process.Start("explorer.exe", "\"" + targetPath + "\""); } catch { }
                return 0;
            }

            // Normalize trailing quotes or stray backslashes (e.g. "D:" -> "D:\")
            targetPath = NormalizePath(targetPath);
            selectPath = NormalizePath(selectPath);

            // Fast path: if WinDeck Explorer is already running, notify via Named Pipe in <10ms
            if (!background && TrySendToRunningInstance(targetPath, selectPath, newTab))
            {
                return 0;
            }

            // Cold start Electron app cleanly without any console window
            LaunchApp(targetPath, selectPath, background, newTab);
            return 0;
        }

        private static string NormalizePath(string p)
        {
            if (string.IsNullOrWhiteSpace(p)) return null;
            p = p.Trim().Trim('"');
            // Windows registry sometimes passes D:" when path ends in backslash inside quotes
            if (p.Length == 2 && p[1] == ':') p += "\\";
            return p;
        }

        private static bool TrySendToRunningInstance(string targetPath, string selectPath, bool newTab)
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out))
                {
                    client.Connect(180);
                    var json = new JavaScriptSerializer();
                    var payload = json.Serialize(new
                    {
                        action = "activate",
                        path = targetPath ?? "",
                        select = selectPath ?? "",
                        newTab = newTab
                    }) + "\n";
                    byte[] bytes = Encoding.UTF8.GetBytes(payload);
                    client.Write(bytes, 0, bytes.Length);
                    client.Flush();
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void LaunchApp(string targetPath, string selectPath, bool background, bool newTab)
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;

            // Mode 1: Packaged Windows Install (<InstallDir>\resources\native\bin\WinDeckLauncher.exe -> <InstallDir>\WinDeck Explorer.exe)
            string packagedExe = Path.GetFullPath(Path.Combine(exeDir, "..", "..", "..", "WinDeck Explorer.exe"));
            string siblingExe = Path.Combine(exeDir, "WinDeck Explorer.exe");
            string mainExe = null;
            string workDir = null;
            bool isPackaged = false;

            if (File.Exists(packagedExe))
            {
                mainExe = packagedExe;
                workDir = Path.GetDirectoryName(packagedExe);
                isPackaged = true;
            }
            else if (File.Exists(siblingExe))
            {
                mainExe = siblingExe;
                workDir = exeDir;
                isPackaged = true;
            }
            else
            {
                // Mode 2: Dev Workspace (<AppRoot>\native\bin\WinDeckLauncher.exe -> <AppRoot>\node_modules\electron\dist\electron.exe)
                string appRoot = Path.GetFullPath(Path.Combine(exeDir, "..", ".."));
                string electronExe = Path.Combine(appRoot, "node_modules", "electron", "dist", "electron.exe");
                if (File.Exists(electronExe))
                {
                    mainExe = electronExe;
                    workDir = appRoot;
                }
            }

            if (string.IsNullOrEmpty(mainExe)) return;

            var sb = new StringBuilder();
            if (!isPackaged)
            {
                sb.Append("\"").Append(workDir).Append("\"");
            }
            if (background) sb.Append(sb.Length > 0 ? " " : "").Append("--background");
            if (newTab) sb.Append(sb.Length > 0 ? " " : "").Append("--new-tab");
            if (!string.IsNullOrEmpty(selectPath))
            {
                sb.Append(sb.Length > 0 ? " " : "").Append("--select \"").Append(selectPath.Replace("\"", "")).Append("\"");
            }
            else if (!string.IsNullOrEmpty(targetPath))
            {
                sb.Append(sb.Length > 0 ? " " : "").Append("--open \"").Append(targetPath.Replace("\"", "")).Append("\"");
            }

            var psi = new ProcessStartInfo
            {
                FileName = mainExe,
                Arguments = sb.ToString(),
                WorkingDirectory = workDir,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            try { Process.Start(psi); } catch { }
        }
    }
}
