using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace WinDeck
{
    public class WinDeckWatcher : ApplicationContext
    {
        private const string MutexName = "Local\\WinDeckExplorerWatcherMutex";
        private const string StopEventName = "Local\\WinDeckExplorerWatcherStopEvent";
        private const string PipeName = "WinDeckExplorerIPC";

        private static readonly string AppDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "WinDeckExplorer");
        private static readonly string BypassFile = Path.Combine(AppDataDir, "bypass-once.txt");

        [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IComServiceProvider
        {
            [PreserveSig]
            int QueryService(ref Guid service, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object result);
        }

        [ComImport, Guid("00000114-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IOleWindow
        {
            [PreserveSig]
            int GetWindow(out IntPtr hwnd);
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);
        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        private const uint WM_COMMAND = 0x0111;
        private const int CMD_CLOSE_TAB = 0xA021;
        private const int LookBackMs = 1200;

        // Every Explorer tab we have already decided to leave alone (by its own tab handle, which stays
        // the same while the person browses from folder to folder), and tabs still being looked at.
        private readonly HashSet<long> _leaveAlone = new HashSet<long>();
        private readonly Dictionary<long, int> _pending = new Dictionary<long, int>();
        private readonly Dictionary<long, DateTime> _closing = new Dictionary<long, DateTime>();
        private readonly HashSet<long> _knownWindows = new HashSet<long>();
        // What was in front during the last moments: tells "opened from Explorer/taskbar" from "sent by an app"
        private readonly List<KeyValuePair<DateTime, IntPtr>> _front = new List<KeyValuePair<DateTime, IntPtr>>();

        private readonly System.Windows.Forms.Timer _pollTimer;
        private readonly EventWaitHandle _stopEvent;
        private DateTime _lastRedirectTime = DateTime.MinValue;
        private string _lastRedirectTarget = "";

        [STAThread]
        public static int Main(string[] args)
        {
            if (args.Length > 0 && args[0] == "--stop")
            {
                try
                {
                    using (var ev = EventWaitHandle.OpenExisting(StopEventName))
                    {
                        ev.Set();
                    }
                }
                catch { }
                return 0;
            }

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew) return 0;
                Application.EnableVisualStyles();
                Application.Run(new WinDeckWatcher());
            }
            return 0;
        }

        public WinDeckWatcher()
        {
            _stopEvent = new EventWaitHandle(false, EventResetMode.ManualReset, StopEventName);

            // Explorer tabs that are already open are never touched
            InspectShellWindows(true);

            // Lightweight 110ms poll handles both new CabinetWClass windows AND new Windows 11 Explorer tabs cleanly
            _pollTimer = new System.Windows.Forms.Timer { Interval = 110 };
            _pollTimer.Tick += OnPollTick;
            _pollTimer.Start();
        }

        private bool IsBypassActive()
        {
            try
            {
                if (!File.Exists(BypassFile)) return false;
                string txt = File.ReadAllText(BypassFile).Trim();
                long untilMs;
                if (long.TryParse(txt, out untilMs))
                {
                    if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() < untilMs) return true;
                }
                try { File.Delete(BypassFile); } catch { }
            }
            catch { }
            return false;
        }

        private void OnPollTick(object sender, EventArgs e)
        {
            if (_stopEvent.WaitOne(0))
            {
                Shutdown();
                return;
            }

            RememberFrontWindow();
            InspectShellWindows(false);
        }

        private void RememberFrontWindow()
        {
            var now = DateTime.UtcNow;
            _front.Add(new KeyValuePair<DateTime, IntPtr>(now, GetForegroundWindow()));
            // Keep one sample older than the look-back time
            while (_front.Count > 1 && (now - _front[1].Key).TotalMilliseconds > LookBackMs) _front.RemoveAt(0);
        }

        // Rule: a folder the person opens from Explorer itself or from the taskbar stays in Explorer.
        private bool OpenedByHand()
        {
            if (_front.Count == 0) return false;
            if (_knownWindows.Contains(_front[0].Value.ToInt64())) return true;
            foreach (var f in _front)
            {
                var sb = new StringBuilder(64);
                GetClassName(f.Value, sb, sb.Capacity);
                string cls = sb.ToString();
                if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
            }
            return false;
        }

        private static long GetTabHandle(object win)
        {
            object browser = null;
            try
            {
                var sp = win as IComServiceProvider;
                if (sp == null) return 0;
                var sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"); // SID_STopLevelBrowser
                var iid = new Guid("00000114-0000-0000-C000-000000000046"); // IOleWindow
                if (sp.QueryService(ref sid, ref iid, out browser) != 0 || browser == null) return 0;
                IntPtr h;
                return ((IOleWindow)browser).GetWindow(out h) == 0 ? h.ToInt64() : 0;
            }
            catch { return 0; }
            finally { if (browser != null) { try { Marshal.ReleaseComObject(browser); } catch { } } }
        }

        private void InspectShellWindows(bool leaveEverything)
        {
            dynamic shell = null;
            dynamic windows = null;
            bool bypass = leaveEverything || IsBypassActive();
            var liveTabs = new HashSet<long>();
            var tabsPerWindow = new Dictionary<long, int>();
            var fresh = new List<object[]>(); // { window object, tab handle, window handle }
            var release = new List<object>();

            try
            {
                Type shellType = Type.GetTypeFromProgID("Shell.Application");
                if (shellType == null) return;
                shell = Activator.CreateInstance(shellType);
                windows = shell.Windows();
                int count = windows.Count;

                for (int i = 0; i < count; i++)
                {
                    try
                    {
                        object win = windows.Item(i);
                        if (win == null) continue;
                        release.Add(win);
                        long hwnd = (long)((dynamic)win).HWND;
                        long tab = GetTabHandle(win);
                        if (tab == 0) continue; // cannot tell tabs apart: never touch
                        liveTabs.Add(tab);
                        tabsPerWindow[hwnd] = (tabsPerWindow.ContainsKey(hwnd) ? tabsPerWindow[hwnd] : 0) + 1;
                        if (_leaveAlone.Contains(tab)) { _knownWindows.Add(hwnd); continue; }
                        if (_closing.ContainsKey(tab)) continue;
                        fresh.Add(new object[] { win, tab, hwnd });
                    }
                    catch { }
                }

                foreach (var f in fresh)
                {
                    try { HandleNewTab(f[0], (long)f[1], (long)f[2], tabsPerWindow[(long)f[2]], bypass); }
                    catch { }
                }

                _leaveAlone.IntersectWith(liveTabs);
                foreach (var k in new List<long>(_pending.Keys)) if (!liveTabs.Contains(k)) _pending.Remove(k);
                foreach (var k in new List<long>(_closing.Keys))
                    if (!liveTabs.Contains(k) || (DateTime.UtcNow - _closing[k]).TotalSeconds > 5)
                    {
                        if (liveTabs.Contains(k)) _leaveAlone.Add(k); // it would not close: stop trying
                        _closing.Remove(k);
                    }
                _knownWindows.IntersectWith(tabsPerWindow.Keys);
            }
            catch { }
            finally
            {
                foreach (var o in release) { try { Marshal.ReleaseComObject(o); } catch { } }
                if (windows != null) { try { Marshal.ReleaseComObject(windows); } catch { } }
                if (shell != null) { try { Marshal.ReleaseComObject(shell); } catch { } }
            }
        }

        private void HandleNewTab(dynamic win, long tab, long hwnd, int tabsInWindow, bool bypass)
        {
            int attempts = _pending.ContainsKey(tab) ? _pending[tab] : 0;
            if (bypass || (attempts == 0 && OpenedByHand())) { Leave(tab, hwnd); return; }

            string url = "", name = "";
            try { url = Convert.ToString(win.LocationURL) ?? ""; } catch { }
            try { name = Convert.ToString(win.LocationName) ?? ""; } catch { }

            if (!url.StartsWith("file:///", StringComparison.OrdinalIgnoreCase))
            {
                // Home, This PC, Recycle Bin, Control Panel...: opened by hand, so it stays.
                // Look a few times first, because a window can start blank before it reaches its folder.
                if (attempts < (name.Length == 0 ? 20 : 3)) _pending[tab] = attempts + 1;
                else Leave(tab, hwnd);
                return;
            }

            string folderPath = new Uri(url).LocalPath;
            string selectedPath = TryGetSelectedItemPath(win);
            // SelectedItems can lag behind the window; wait so "show this file" keeps its file
            if (string.IsNullOrEmpty(selectedPath) && attempts < 3) { _pending[tab] = attempts + 1; return; }

            _pending.Remove(tab);
            _closing[tab] = DateTime.UtcNow;
            if (tabsInWindow > 1) PostMessage(new IntPtr(tab), WM_COMMAND, new IntPtr(CMD_CLOSE_TAB), IntPtr.Zero); // only this tab
            else { try { win.Quit(); } catch { } }

            string sig = (selectedPath ?? folderPath).ToLowerInvariant();
            if (sig != _lastRedirectTarget || (DateTime.UtcNow - _lastRedirectTime).TotalMilliseconds > 500)
            {
                _lastRedirectTarget = sig;
                _lastRedirectTime = DateTime.UtcNow;
                ActivateWinDeck(folderPath, selectedPath);
            }
        }

        private void Leave(long tab, long hwnd)
        {
            _pending.Remove(tab);
            _leaveAlone.Add(tab);
            _knownWindows.Add(hwnd);
        }

        private static string TryGetSelectedItemPath(dynamic win)
        {
            dynamic doc = null;
            dynamic sel = null;
            try
            {
                doc = win.Document;
                if (doc == null) return null;
                sel = doc.SelectedItems();
                if (sel != null && sel.Count > 0)
                {
                    dynamic first = sel.Item(0);
                    string p = Convert.ToString(first.Path);
                    try { Marshal.ReleaseComObject(first); } catch { }
                    if (!string.IsNullOrWhiteSpace(p) && !p.StartsWith("::")) return p;
                }
            }
            catch { }
            finally
            {
                if (sel != null) { try { Marshal.ReleaseComObject(sel); } catch { } }
                if (doc != null) { try { Marshal.ReleaseComObject(doc); } catch { } }
            }
            return null;
        }

        private static void ActivateWinDeck(string folderPath, string selectPath)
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
                        path = folderPath ?? "",
                        select = selectPath ?? "",
                        newTab = true
                    }) + "\n";
                    byte[] bytes = Encoding.UTF8.GetBytes(payload);
                    client.Write(bytes, 0, bytes.Length);
                    client.Flush();
                    return;
                }
            }
            catch { }

            try
            {
                string launcher = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "WinDeckLauncher.exe");
                if (!File.Exists(launcher)) return;
                string args = "--new-tab";
                if (!string.IsNullOrEmpty(selectPath))
                    args += " --select \"" + selectPath.Replace("\"", "") + "\"";
                else if (!string.IsNullOrEmpty(folderPath))
                    args += " --open \"" + folderPath.Replace("\"", "") + "\"";

                Process.Start(new ProcessStartInfo
                {
                    FileName = launcher,
                    Arguments = args,
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
            }
            catch { }
        }

        private void Shutdown()
        {
            try { _pollTimer.Stop(); } catch { }
            try { _stopEvent.Dispose(); } catch { }
            ExitThread();
        }
    }
}
