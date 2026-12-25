using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Windows.Foundation;
using Windows.Storage;
using Windows.Storage.Search;
using Windows.System;

namespace WinDeck
{
    public static class WinDeckShellHelper
    {
        // ==================== COM & WIN32 INTEROP ====================

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
        private interface IShellItemImageFactory
        {
            [PreserveSig]
            int GetImage(SIZE size, SIIGBF flags, out IntPtr phbm);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214E6-0000-0000-C000-000000000046")]
        private interface IShellFolder
        {
            [PreserveSig]
            int ParseDisplayName(IntPtr hwnd, IntPtr pbc, [MarshalAs(UnmanagedType.LPWStr)] string pszDisplayName, ref uint pchEaten, out IntPtr ppidl, ref uint pdwAttributes);
            [PreserveSig]
            int EnumObjects(IntPtr hwnd, uint grfFlags, out IntPtr ppenumIDList);
            [PreserveSig]
            int BindToObject(IntPtr pidl, IntPtr pbc, [In] ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            [PreserveSig]
            int BindToStorage(IntPtr pidl, IntPtr pbc, [In] ref Guid riid, out IntPtr ppv);
            [PreserveSig]
            int CompareIDs(IntPtr lParam, IntPtr pidl1, IntPtr pidl2);
            [PreserveSig]
            int CreateViewObject(IntPtr hwndOwner, [In] ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            [PreserveSig]
            int GetAttributesOf(uint cidl, [MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] IntPtr[] apidl, ref uint rgfInOut);
            [PreserveSig]
            int GetUIObjectOf(IntPtr hwndOwner, uint cidl, [MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] IntPtr[] apidl, [In] ref Guid riid, IntPtr rgfReserved, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            [PreserveSig]
            int GetDisplayNameOf(IntPtr pidl, uint uFlags, IntPtr pName);
            [PreserveSig]
            int SetNameOf(IntPtr hwnd, IntPtr pidl, [MarshalAs(UnmanagedType.LPWStr)] string pszName, uint uFlags, out IntPtr ppidlOut);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214e4-0000-0000-c000-000000000046")]
        private interface IContextMenu
        {
            [PreserveSig]
            int QueryContextMenu(IntPtr hMenu, uint indexMenu, uint idCmdFirst, uint idCmdLast, uint uFlags);
            [PreserveSig]
            int InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
            [PreserveSig]
            int GetCommandString(UIntPtr idCmd, uint uType, IntPtr pReserved, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, uint cchMax);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214f4-0000-0000-c000-000000000046")]
        private interface IContextMenu2
        {
            [PreserveSig]
            int QueryContextMenu(IntPtr hMenu, uint indexMenu, uint idCmdFirst, uint idCmdLast, uint uFlags);
            [PreserveSig]
            int InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
            [PreserveSig]
            int GetCommandString(UIntPtr idCmd, uint uType, IntPtr pReserved, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, uint cchMax);
            [PreserveSig]
            int HandleMenuMsg(uint uMsg, IntPtr wParam, IntPtr lParam);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("bcfce0a0-ec17-11d0-8d10-00a0c90f2719")]
        private interface IContextMenu3
        {
            [PreserveSig]
            int QueryContextMenu(IntPtr hMenu, uint indexMenu, uint idCmdFirst, uint idCmdLast, uint uFlags);
            [PreserveSig]
            int InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
            [PreserveSig]
            int GetCommandString(UIntPtr idCmd, uint uType, IntPtr pReserved, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, uint cchMax);
            [PreserveSig]
            int HandleMenuMsg(uint uMsg, IntPtr wParam, IntPtr lParam);
            [PreserveSig]
            int HandleMenuMsg2(uint uMsg, IntPtr wParam, IntPtr lParam, out IntPtr plResult);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("F04061AC-1659-4a3f-A954-775AA57FC083")]
        private interface IAssocHandler
        {
            [PreserveSig]
            int GetName([MarshalAs(UnmanagedType.LPWStr)] out string ppsz);
            [PreserveSig]
            int GetUIName([MarshalAs(UnmanagedType.LPWStr)] out string ppsz);
            [PreserveSig]
            int GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] out string ppszPath, out int pIndex);
            [PreserveSig]
            int IsRecommended();
            [PreserveSig]
            int MakeDefault([MarshalAs(UnmanagedType.LPWStr)] string pszDescription);
            [PreserveSig]
            int Invoke(System.Runtime.InteropServices.ComTypes.IDataObject pdo);
            [PreserveSig]
            int CreateInvoker(System.Runtime.InteropServices.ComTypes.IDataObject pdo, out IntPtr ppInvoker);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("973810AE-9599-4B88-9E4D-6EE98C9552DA")]
        private interface IEnumAssocHandlers
        {
            [PreserveSig]
            int Next(uint celt, [Out, MarshalAs(UnmanagedType.LPArray, ArraySubType = UnmanagedType.Interface, SizeParamIndex = 0)] IAssocHandler[] rgelt, out uint pceltFetched);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("3E68D4BD-7135-4D10-8018-9FB6D9F33FA1")]
        private interface IInitializeWithWindow
        {
            void Initialize(IntPtr hwnd);
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern IntPtr GetDesktopWindow();

        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE
        {
            public int cx;
            public int cy;
            public SIZE(int w, int h) { cx = w; cy = h; }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
            public POINT(int x, int y) { X = x; Y = y; }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct CMINVOKECOMMANDINFOEX
        {
            public int cbSize;
            public uint fMask;
            public IntPtr hwnd;
            public IntPtr lpVerb;
            public IntPtr lpParameters;
            public IntPtr lpDirectory;
            public int nShow;
            public uint dwHotKey;
            public IntPtr hIcon;
            public IntPtr lpTitle;
            public IntPtr lpVerbW;
            public IntPtr lpParametersW;
            public IntPtr lpDirectoryW;
            public IntPtr lpTitleW;
            public POINT ptInvoke;
        }

        [Flags]
        private enum SIIGBF : uint
        {
            RESIZETOFIT = 0x00000000,
            BIGGERSIZEOK = 0x00000001,
            MEMORYONLY = 0x00000002,
            ICONONLY = 0x00000004,
            THUMBNAILONLY = 0x00000008,
            INCACHEONLY = 0x00000010,
            CROPTOSQUARE = 0x00000020,
            SCALEUP = 0x00000100,
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SHCreateItemFromParsingName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            IntPtr pbc,
            [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            out IShellItemImageFactory ppv);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHParseDisplayName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszName,
            IntPtr pbc,
            out IntPtr ppidl,
            uint sfgaoIn,
            out uint psfgaoOut);

        [DllImport("shell32.dll")]
        private static extern int SHBindToParent(
            IntPtr pidl,
            [In] ref Guid riid,
            [MarshalAs(UnmanagedType.Interface)] out object ppv,
            out IntPtr ppidlLast);

        [DllImport("shell32.dll")]
        private static extern int SHGetDesktopFolder(out IShellFolder ppshf);

        [DllImport("shell32.dll")]
        private static extern IntPtr ILFindLastID(IntPtr pidl);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHAssocEnumHandlers(
            [MarshalAs(UnmanagedType.LPWStr)] string pszExtra,
            uint afFilter,
            out IEnumAssocHandlers ppEnumHandler);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAP
        {
            public int bmType;
            public int bmWidth;
            public int bmHeight;
            public int bmWidthBytes;
            public ushort bmPlanes;
            public ushort bmBitsPixel;
            public IntPtr bmBits;
        }

        [DllImport("gdi32.dll", CharSet = CharSet.Auto)]
        private static extern int GetObject(IntPtr hgdiobj, int cbBuffer, out BITMAP lpvObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFOHEADER
        {
            public uint biSize;
            public int biWidth;
            public int biHeight;
            public ushort biPlanes;
            public ushort biBitCount;
            public uint biCompression;
            public uint biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public uint biClrUsed;
            public uint biClrImportant;
        }

        [DllImport("gdi32.dll")]
        private static extern int GetDIBits(
            IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines,
            [Out] byte[] lpvBits, ref BITMAPINFOHEADER lpbmi, uint uUsage);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("user32.dll")]
        private static extern IntPtr CreatePopupMenu();

        [DllImport("user32.dll")]
        private static extern bool DestroyMenu(IntPtr hMenu);

        [DllImport("user32.dll")]
        private static extern uint TrackPopupMenuEx(IntPtr hmenu, uint fuFlags, int x, int y, IntPtr hwnd, IntPtr lptpm);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, string pvParam, uint fWinIni);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct SHELLEXECUTEINFO
        {
            public int cbSize;
            public uint fMask;
            public IntPtr hwnd;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpVerb;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpFile;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpParameters;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpDirectory;
            public int nShow;
            public IntPtr hInstApp;
            public IntPtr lpIDList;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpClass;
            public IntPtr hkeyClass;
            public uint dwHotKey;
            public IntPtr hIcon;
            public IntPtr hProcess;
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool ShellExecuteEx(ref SHELLEXECUTEINFO lpExecInfo);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern bool SHObjectProperties(IntPtr hwnd, uint shopObjectType, string pszObjectName, string pszPropertyPage);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct OPENASINFO
        {
            [MarshalAs(UnmanagedType.LPWStr)] public string pcszFile;
            [MarshalAs(UnmanagedType.LPWStr)] public string pcszClass;
            public uint oaifInFlags;
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHOpenWithDialog(IntPtr hwndParent, ref OPENASINFO oai);

        [DllImport("user32.dll")]
        private static extern int GetMenuItemCount(IntPtr hMenu);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetMenuString(IntPtr hMenu, uint uIDItem, StringBuilder lpString, int nMaxCount, uint uFlag);

        [DllImport("user32.dll")]
        private static extern bool EnumThreadWindows(uint dwThreadId, EnumThreadDelegate lpfn, IntPtr lParam);
        private delegate bool EnumThreadDelegate(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        private const uint OAIF_ALLOW_REGISTRATION = 0x00000001;
        private const uint OAIF_REGISTER_EXT = 0x00000002;
        private const uint OAIF_EXEC = 0x00000004;
        private const uint SHOP_FILEPATH = 0x00000002;
        private const uint SEE_MASK_INVOKEIDLIST = 0x0000000C;
        private const uint CMF_NORMAL = 0x00000000;
        private const uint CMF_EXPLORE = 0x00000004;
        private const uint CMF_CANRENAME = 0x00000010;
        private const uint CMF_EXTENDEDVERBS = 0x00000100;
        private const uint TPM_RETURNCMD = 0x0100;
        private const uint TPM_RIGHTBUTTON = 0x0002;
        private const uint CMIC_MASK_UNICODE = 0x00004000;
        private const uint CMIC_MASK_PTINVOKE = 0x20000000;
        private const uint GCS_VERBW = 0x00000004;
        private const uint WM_INITMENUPOPUP = 0x0117;
        private const uint WM_DRAWITEM = 0x002B;
        private const uint WM_MEASUREITEM = 0x002C;
        private const uint WM_MENUCHAR = 0x0120;
        private const uint SPI_SETDESKWALLPAPER = 0x0014;
        private const uint SPIF_UPDATEINIFILE = 0x01;
        private const uint SPIF_SENDCHANGE = 0x02;
        private const uint ASSOC_FILTER_RECOMMENDED = 1;

        private static readonly Guid IID_IShellItemImageFactory = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
        private static readonly Guid IID_IShellFolder = new Guid("000214E6-0000-0000-C000-000000000046");
        private static readonly Guid IID_IContextMenu = new Guid("000214e4-0000-0000-c000-000000000046");
        private static readonly Guid IID_IDataObject = new Guid("0000010e-0000-0000-C000-000000000046");

        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 10 * 1024 * 1024 };
        private static Dictionary<string, int> _detailHeaderCache = null;

        // ==================== ENTRY POINT ====================

        [STAThread]
        public static int Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            if (args.Length == 0) return 1;

            if (args[0] == "--server")
            {
                RunServer();
                return 0;
            }

            if (args[0] == "properties" && args.Length >= 2)
            {
                try { SetProcessDPIAware(); } catch { }
                ShowPropertiesBlocking(args[1]);
                return 0;
            }

            if (args[0] == "openwith" && args.Length >= 2)
            {
                try { SetProcessDPIAware(); } catch { }
                ShowOpenWithDialog(args[1]);
                return 0;
            }

            if (args[0] == "contextmenu" && args.Length >= 5)
            {
                try { SetProcessDPIAware(); } catch { }
                int x = -1;
                int y = -1;
                int.TryParse(args[1], out x);
                int.TryParse(args[2], out y);
                string mode = args[3];
                var paths = new List<string>();
                for (int i = 4; i < args.Length; i++)
                {
                    if (!string.IsNullOrWhiteSpace(args[i])) paths.Add(args[i]);
                }
                ShowNativeContextMenu(x, y, mode, paths);
                return 0;
            }

            if (args[0] == "drives")
            {
                Console.WriteLine(Json.Serialize(GetDrives()));
                return 0;
            }

            return 1;
        }

        private static void RunServer()
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                var resp = new Dictionary<string, object>();
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    if (req.ContainsKey("id")) resp["id"] = req["id"];
                    string cmd = req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) : "";

                    switch (cmd)
                    {
                        case "ping":
                            resp["ok"] = true;
                            resp["pong"] = true;
                            break;
                        case "drives":
                            resp["ok"] = true;
                            resp["drives"] = GetDrives();
                            break;
                        case "thumb":
                            string path = Convert.ToString(req["path"]);
                            string outPath = Convert.ToString(req["out"]);
                            int size = req.ContainsKey("size") ? Convert.ToInt32(req["size"]) : 96;
                            bool iconOnly = req.ContainsKey("iconOnly") && Convert.ToBoolean(req["iconOnly"]);
                            bool generated = ExtractThumbnail(path, outPath, size, iconOnly);
                            resp["ok"] = generated;
                            resp["out"] = outPath;
                            break;
                        case "clip-set":
                            string mode = req.ContainsKey("mode") ? Convert.ToString(req["mode"]) : "copy";
                            var rawPaths = req["paths"] as System.Collections.ArrayList;
                            var list = new List<string>();
                            if (rawPaths != null)
                            {
                                foreach (var item in rawPaths) list.Add(Convert.ToString(item));
                            }
                            SetClipboardFiles(list, mode == "cut");
                            resp["ok"] = true;
                            break;
                        case "clip-get":
                            var clip = GetClipboardFiles();
                            resp["ok"] = true;
                            resp["mode"] = clip.Item1;
                            resp["paths"] = clip.Item2;
                            break;
                        case "zip":
                            var zipSrcRaw = req["paths"] as System.Collections.ArrayList;
                            var zipSrc = new List<string>();
                            if (zipSrcRaw != null) foreach (var z in zipSrcRaw) zipSrc.Add(Convert.ToString(z));
                            string destZip = Convert.ToString(req["destZip"]);
                            CreateZipFromPaths(zipSrc, destZip);
                            resp["ok"] = true;
                            resp["destZip"] = destZip;
                            break;
                        case "unzip":
                            string archivePath = Convert.ToString(req["archivePath"]);
                            string destDir = Convert.ToString(req["destDir"]);
                            ExtractZipToDir(archivePath, destDir);
                            resp["ok"] = true;
                            resp["destDir"] = destDir;
                            break;
                        case "openwith-apps":
                            string owPath = Convert.ToString(req["path"]);
                            resp["ok"] = true;
                            resp["apps"] = GetOpenWithApps(owPath);
                            break;
                        case "openwith-invoke":
                            string invokePath = Convert.ToString(req["path"]);
                            string appName = req.ContainsKey("appName") ? Convert.ToString(req["appName"]) : "";
                            string uiName = req.ContainsKey("uiName") ? Convert.ToString(req["uiName"]) : "";
                            bool launched = InvokeOpenWithApp(invokePath, appName, uiName);
                            resp["ok"] = launched;
                            break;
                        case "rotate-image":
                            string rotPath = Convert.ToString(req["path"]);
                            string dir = req.ContainsKey("direction") ? Convert.ToString(req["direction"]) : "right";
                            RotateImageInPlace(rotPath, dir == "left");
                            resp["ok"] = true;
                            break;
                        case "set-wallpaper":
                            string wpPath = Convert.ToString(req["path"]);
                            bool wpOk = SetDesktopWallpaper(wpPath);
                            resp["ok"] = wpOk;
                            break;
                        case "create-shortcut":
                            string scTarget = Convert.ToString(req["targetPath"]);
                            string scOut = Convert.ToString(req["shortcutPath"]);
                            CreateWindowsShortcut(scTarget, scOut);
                            resp["ok"] = true;
                            resp["path"] = scOut;
                            break;
                        case "shell-verb":
                            string svPath = Convert.ToString(req["path"]);
                            string svVerb = req.ContainsKey("verb") ? Convert.ToString(req["verb"]) : "open";
                            bool svOk = ExecuteShellVerb(svPath, svVerb);
                            resp["ok"] = svOk;
                            break;
                        case "file-details":
                            string fdPath = Convert.ToString(req["path"]);
                            resp["ok"] = true;
                            resp["details"] = GetExtendedFileDetails(fdPath);
                            break;
                        case "probe-contextmenu":
                            string pcmPath = Convert.ToString(req["path"]);
                            resp["ok"] = true;
                            resp["items"] = ProbeContextMenuItems(pcmPath);
                            break;
                        case "open-with-neighbors":
                            string mediaPath = Convert.ToString(req["path"]);
                            long hwndVal = 0;
                            if (req.ContainsKey("hwnd")) long.TryParse(Convert.ToString(req["hwnd"]), out hwndVal);
                            bool dryRun = req.ContainsKey("dryRun") && Convert.ToBoolean(req["dryRun"]);
                            var launchInfo = LaunchFileWithNeighbors(mediaPath, new IntPtr(hwndVal), dryRun);
                            resp["ok"] = launchInfo.Item1;
                            resp["siblings"] = launchInfo.Item2;
                            break;
                        default:
                            resp["ok"] = false;
                            resp["error"] = "Unknown command: " + cmd;
                            break;
                    }
                }
                catch (Exception ex)
                {
                    resp["ok"] = false;
                    resp["error"] = ex.Message;
                }

                Console.WriteLine(Json.Serialize(resp));
                Console.Out.Flush();
            }
        }

        // ==================== AUTHENTIC NATIVE WINDOWS SHELL CONTEXT MENU ====================

        private class ContextMenuHostForm : Form
        {
            public IContextMenu2 Cm2;
            public IContextMenu3 Cm3;

            public ContextMenuHostForm()
            {
                ShowInTaskbar = false;
                FormBorderStyle = FormBorderStyle.None;
                StartPosition = FormStartPosition.Manual;
                Location = new Point(-32000, -32000);
                Size = new Size(1, 1);
                Opacity = 0;
            }

            protected override void WndProc(ref Message m)
            {
                uint msg = (uint)m.Msg;
                if (Cm3 != null && (msg == WM_INITMENUPOPUP || msg == WM_DRAWITEM || msg == WM_MEASUREITEM || msg == WM_MENUCHAR))
                {
                    IntPtr res;
                    if (Cm3.HandleMenuMsg2(msg, m.WParam, m.LParam, out res) == 0)
                    {
                        m.Result = res;
                        return;
                    }
                }
                else if (Cm2 != null && (msg == WM_INITMENUPOPUP || msg == WM_DRAWITEM || msg == WM_MEASUREITEM))
                {
                    if (Cm2.HandleMenuMsg(msg, m.WParam, m.LParam) == 0)
                    {
                        m.Result = IntPtr.Zero;
                        return;
                    }
                }
                base.WndProc(ref m);
            }
        }

        private static void ShowNativeContextMenu(int screenX, int screenY, string mode, List<string> paths)
        {
            var result = new Dictionary<string, object>();
            result["ok"] = false;
            result["invoked"] = false;
            result["verb"] = "";

            if (paths == null || paths.Count == 0)
            {
                Console.WriteLine(Json.Serialize(result));
                Console.Out.Flush();
                return;
            }

            Application.EnableVisualStyles();
            var host = new ContextMenuHostForm();
            // Force HWND creation
            IntPtr hwnd = host.Handle;

            var fullPidls = new List<IntPtr>();
            IntPtr hMenu = IntPtr.Zero;
            object cmObj = null;
            object parentObj = null;
            IShellFolder desktop = null;

            try
            {
                bool isBg = (mode == "bg" || mode == "bg-ext");
                bool isExt = (mode == "items-ext" || mode == "bg-ext");

                if (isBg)
                {
                    IntPtr pidlFolder;
                    uint attr = 0;
                    int hr = SHParseDisplayName(paths[0], IntPtr.Zero, out pidlFolder, 0, out attr);
                    if (hr != 0 || pidlFolder == IntPtr.Zero) throw new Exception("Folder not found.");
                    fullPidls.Add(pidlFolder);

                    SHGetDesktopFolder(out desktop);
                    Guid sfGuid = IID_IShellFolder;
                    hr = desktop.BindToObject(pidlFolder, IntPtr.Zero, ref sfGuid, out parentObj);
                    if (hr != 0 || parentObj == null) throw new Exception("BindToObject failed.");
                    var folder = (IShellFolder)parentObj;

                    Guid cmGuid = IID_IContextMenu;
                    hr = folder.CreateViewObject(hwnd, ref cmGuid, out cmObj);
                    if (hr != 0 || cmObj == null) throw new Exception("CreateViewObject failed.");
                }
                else
                {
                    var childPidls = new List<IntPtr>();
                    IShellFolder parentFolder = null;

                    for (int i = 0; i < paths.Count; i++)
                    {
                        IntPtr pidl;
                        uint attr = 0;
                        int hr = SHParseDisplayName(paths[i], IntPtr.Zero, out pidl, 0, out attr);
                        if (hr != 0 || pidl == IntPtr.Zero) continue;
                        fullPidls.Add(pidl);

                        if (parentFolder == null)
                        {
                            Guid sfGuid = IID_IShellFolder;
                            IntPtr firstChild;
                            hr = SHBindToParent(pidl, ref sfGuid, out parentObj, out firstChild);
                            if (hr != 0 || parentObj == null) continue;
                            parentFolder = (IShellFolder)parentObj;
                            childPidls.Add(firstChild);
                        }
                        else
                        {
                            IntPtr child = ILFindLastID(pidl);
                            if (child != IntPtr.Zero) childPidls.Add(child);
                        }
                    }

                    if (parentFolder == null || childPidls.Count == 0)
                        throw new Exception("Unable to resolve items for context menu.");

                    Guid cmGuid = IID_IContextMenu;
                    int hrUi = parentFolder.GetUIObjectOf(hwnd, (uint)childPidls.Count, childPidls.ToArray(), ref cmGuid, IntPtr.Zero, out cmObj);
                    if (hrUi != 0 || cmObj == null) throw new Exception("GetUIObjectOf failed.");
                }

                var cm = (IContextMenu)cmObj;
                host.Cm2 = cmObj as IContextMenu2;
                host.Cm3 = cmObj as IContextMenu3;

                hMenu = CreatePopupMenu();
                uint flags = CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME;
                if (isExt) flags |= CMF_EXTENDEDVERBS;

                int qhr = cm.QueryContextMenu(hMenu, 0, 1, 0x7FFF, flags);
                if (qhr < 0) throw new Exception("QueryContextMenu failed.");

                POINT pt;
                if (screenX < 0 || screenY < 0)
                {
                    GetCursorPos(out pt);
                }
                else
                {
                    pt = new POINT(screenX, screenY);
                }

                // Place tiny invisible top-most host at cursor monitor so TrackPopupMenuEx gets right DPI & dismisses cleanly on outside click
                host.TopMost = true;
                host.Location = new Point(pt.X, pt.Y);
                host.Show();
                host.Activate();
                SetForegroundWindow(hwnd);

                uint cmd = TrackPopupMenuEx(hMenu, TPM_RETURNCMD | TPM_RIGHTBUTTON, pt.X, pt.Y, hwnd, IntPtr.Zero);
                PostMessage(hwnd, 0, IntPtr.Zero, IntPtr.Zero);
                host.Hide();

                result["ok"] = true;

                if (cmd >= 1)
                {
                    string verb = "";
                    try
                    {
                        var sb = new StringBuilder(256);
                        if (cm.GetCommandString(new UIntPtr(cmd - 1), GCS_VERBW, IntPtr.Zero, sb, 256) == 0)
                        {
                            verb = sb.ToString();
                        }
                    }
                    catch { }

                    result["verb"] = verb ?? "";

                    if (string.Equals(verb, "rename", StringComparison.OrdinalIgnoreCase))
                    {
                        result["invoked"] = true;
                        result["action"] = "rename";
                        Console.WriteLine(Json.Serialize(result));
                        Console.Out.Flush();
                        return;
                    }

                    string workDir = isBg ? paths[0] : Path.GetDirectoryName(paths[0]);
                    IntPtr dirPtrW = IntPtr.Zero;
                    IntPtr dirPtrA = IntPtr.Zero;
                    try
                    {
                        if (!string.IsNullOrEmpty(workDir) && Directory.Exists(workDir))
                        {
                            dirPtrW = Marshal.StringToHGlobalUni(workDir);
                            dirPtrA = Marshal.StringToHGlobalAnsi(workDir);
                        }

                        var ici = new CMINVOKECOMMANDINFOEX
                        {
                            cbSize = Marshal.SizeOf(typeof(CMINVOKECOMMANDINFOEX)),
                            fMask = CMIC_MASK_UNICODE | CMIC_MASK_PTINVOKE,
                            hwnd = hwnd,
                            lpVerb = (IntPtr)(cmd - 1),
                            lpVerbW = (IntPtr)(cmd - 1),
                            lpDirectory = dirPtrA,
                            lpDirectoryW = dirPtrW,
                            nShow = 1, // SW_SHOWNORMAL
                            ptInvoke = pt
                        };

                        int ihr = cm.InvokeCommand(ref ici);
                        result["invoked"] = (ihr >= 0);
                    }
                    finally
                    {
                        if (dirPtrW != IntPtr.Zero) Marshal.FreeHGlobal(dirPtrW);
                        if (dirPtrA != IntPtr.Zero) Marshal.FreeHGlobal(dirPtrA);
                    }

                    // Flush JSON response immediately so WinDeck can refresh/react right away!
                    Console.WriteLine(Json.Serialize(result));
                    Console.Out.Flush();

                    // Pump messages briefly so async COM/Shell handlers (and any Properties dialog on this thread) stay alive!
                    for (int i = 0; i < 12; i++)
                    {
                        Application.DoEvents();
                        Thread.Sleep(35);
                    }

                    if (FindVisibleThreadWindows() > 0)
                    {
                        int waitTicks = 0;
                        while (waitTicks < 1200 && FindVisibleThreadWindows() > 0)
                        {
                            Application.DoEvents();
                            Thread.Sleep(250);
                            waitTicks++;
                        }
                    }
                    return;
                }
            }
            catch (Exception ex)
            {
                result["ok"] = false;
                result["error"] = ex.Message;
            }
            finally
            {
                host.Cm2 = null;
                host.Cm3 = null;
                if (hMenu != IntPtr.Zero) DestroyMenu(hMenu);
                if (cmObj != null) { try { Marshal.ReleaseComObject(cmObj); } catch { } }
                if (parentObj != null) { try { Marshal.ReleaseComObject(parentObj); } catch { } }
                if (desktop != null) { try { Marshal.ReleaseComObject(desktop); } catch { } }
                foreach (var p in fullPidls) { try { Marshal.FreeCoTaskMem(p); } catch { } }
                try { host.Dispose(); } catch { }
            }

            Console.WriteLine(Json.Serialize(result));
            Console.Out.Flush();
        }

        private static List<string> ProbeContextMenuItems(string filePath)
        {
            var items = new List<string>();
            if (string.IsNullOrWhiteSpace(filePath)) return items;
            IntPtr pidl = IntPtr.Zero;
            IntPtr hMenu = IntPtr.Zero;
            object parentObj = null;
            object cmObj = null;
            try
            {
                uint attr = 0;
                if (SHParseDisplayName(filePath, IntPtr.Zero, out pidl, 0, out attr) != 0 || pidl == IntPtr.Zero) return items;
                Guid sfGuid = IID_IShellFolder;
                IntPtr childPidl;
                if (SHBindToParent(pidl, ref sfGuid, out parentObj, out childPidl) != 0 || parentObj == null) return items;
                var parent = (IShellFolder)parentObj;
                Guid cmGuid = IID_IContextMenu;
                if (parent.GetUIObjectOf(IntPtr.Zero, 1, new[] { childPidl }, ref cmGuid, IntPtr.Zero, out cmObj) != 0 || cmObj == null) return items;

                var cm = (IContextMenu)cmObj;
                hMenu = CreatePopupMenu();
                if (cm.QueryContextMenu(hMenu, 0, 1, 0x7FFF, CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME) < 0) return items;

                int count = GetMenuItemCount(hMenu);
                for (uint i = 0; i < count; i++)
                {
                    var sb = new StringBuilder(256);
                    int len = GetMenuString(hMenu, i, sb, 256, 0x00000400 /* MF_BYPOSITION */);
                    if (len > 0)
                    {
                        string text = sb.ToString().Replace("&", "").Trim();
                        if (!string.IsNullOrEmpty(text)) items.Add(text);
                    }
                }
            }
            catch { }
            finally
            {
                if (hMenu != IntPtr.Zero) DestroyMenu(hMenu);
                if (cmObj != null) { try { Marshal.ReleaseComObject(cmObj); } catch { } }
                if (parentObj != null) { try { Marshal.ReleaseComObject(parentObj); } catch { } }
                if (pidl != IntPtr.Zero) { try { Marshal.FreeCoTaskMem(pidl); } catch { } }
            }
            return items;
        }

        // ==================== REAL WINDOWS "OPEN WITH >" APPS ====================

        private static List<Dictionary<string, object>> GetOpenWithApps(string filePath)
        {
            var apps = new List<Dictionary<string, object>>();
            if (string.IsNullOrWhiteSpace(filePath)) return apps;
            string ext = Path.GetExtension(filePath);
            if (string.IsNullOrEmpty(ext)) return apps;

            IEnumAssocHandlers enumerator = null;
            try
            {
                int hr = SHAssocEnumHandlers(ext, ASSOC_FILTER_RECOMMENDED, out enumerator);
                if (hr != 0 || enumerator == null) return apps;

                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var batch = new IAssocHandler[1];
                uint fetched;
                while (apps.Count < 14 && enumerator.Next(1, batch, out fetched) == 0 && fetched == 1)
                {
                    var h = batch[0];
                    if (h == null) continue;
                    try
                    {
                        string uiName, appName, iconPath;
                        int iconIdx;
                        h.GetUIName(out uiName);
                        h.GetName(out appName);
                        h.GetIconLocation(out iconPath, out iconIdx);

                        if (!string.IsNullOrWhiteSpace(uiName) && seen.Add(uiName))
                        {
                            var entry = new Dictionary<string, object>();
                            entry["uiName"] = uiName;
                            entry["appName"] = appName ?? "";
                            entry["iconPath"] = iconPath ?? "";
                            entry["recommended"] = (h.IsRecommended() == 0);
                            apps.Add(entry);
                        }
                    }
                    catch { }
                    finally
                    {
                        try { Marshal.ReleaseComObject(h); } catch { }
                    }
                }
            }
            catch { }
            finally
            {
                if (enumerator != null) { try { Marshal.ReleaseComObject(enumerator); } catch { } }
            }
            return apps;
        }

        private static bool InvokeOpenWithApp(string filePath, string targetAppName, string targetUiName)
        {
            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath)) return false;
            string ext = Path.GetExtension(filePath);
            if (string.IsNullOrEmpty(ext)) return false;

            IEnumAssocHandlers enumerator = null;
            IntPtr pidl = IntPtr.Zero;
            object parentObj = null;
            object dataObj = null;
            try
            {
                uint attr = 0;
                if (SHParseDisplayName(filePath, IntPtr.Zero, out pidl, 0, out attr) != 0 || pidl == IntPtr.Zero) return false;
                Guid sfGuid = IID_IShellFolder;
                IntPtr childPidl;
                if (SHBindToParent(pidl, ref sfGuid, out parentObj, out childPidl) != 0 || parentObj == null) return false;
                var parent = (IShellFolder)parentObj;

                Guid doGuid = IID_IDataObject;
                if (parent.GetUIObjectOf(IntPtr.Zero, 1, new[] { childPidl }, ref doGuid, IntPtr.Zero, out dataObj) != 0 || dataObj == null) return false;
                var comDataObj = (System.Runtime.InteropServices.ComTypes.IDataObject)dataObj;

                int hr = SHAssocEnumHandlers(ext, ASSOC_FILTER_RECOMMENDED, out enumerator);
                if (hr != 0 || enumerator == null) return false;

                var batch = new IAssocHandler[1];
                uint fetched;
                while (enumerator.Next(1, batch, out fetched) == 0 && fetched == 1)
                {
                    var h = batch[0];
                    if (h == null) continue;
                    try
                    {
                        string uiName, appName;
                        h.GetUIName(out uiName);
                        h.GetName(out appName);

                        bool match =
                            (!string.IsNullOrEmpty(targetAppName) && string.Equals(appName, targetAppName, StringComparison.OrdinalIgnoreCase)) ||
                            (!string.IsNullOrEmpty(targetUiName) && string.Equals(uiName, targetUiName, StringComparison.OrdinalIgnoreCase));

                        if (match)
                        {
                            int ihr = h.Invoke(comDataObj);
                            return (ihr >= 0);
                        }
                    }
                    finally
                    {
                        try { Marshal.ReleaseComObject(h); } catch { }
                    }
                }
            }
            catch { }
            finally
            {
                if (enumerator != null) { try { Marshal.ReleaseComObject(enumerator); } catch { } }
                if (dataObj != null) { try { Marshal.ReleaseComObject(dataObj); } catch { } }
                if (parentObj != null) { try { Marshal.ReleaseComObject(parentObj); } catch { } }
                if (pidl != IntPtr.Zero) { try { Marshal.FreeCoTaskMem(pidl); } catch { } }
            }
            return false;
        }

        // ==================== WINRT FOLDER-SYNCED MEDIA LAUNCH (WINDOWS PHOTOS / MEDIA PLAYER) ====================

        private static T WaitWinRt<T>(IAsyncOperation<T> op, int timeoutMs = 8000)
        {
            using (var ev = new ManualResetEventSlim(false))
            {
                op.Completed = (info, status) => ev.Set();
                if (op.Status == AsyncStatus.Started) ev.Wait(timeoutMs);
                return op.GetResults();
            }
        }

        private static Tuple<bool, uint> LaunchFileWithNeighbors(string fullPath, IntPtr ownerHwnd, bool dryRun)
        {
            if (string.IsNullOrWhiteSpace(fullPath) || !File.Exists(fullPath))
                return Tuple.Create(false, 0u);

            string parentDir = Path.GetDirectoryName(fullPath);
            if (string.IsNullOrEmpty(parentDir) || !Directory.Exists(parentDir))
                return Tuple.Create(false, 0u);

            var file = WaitWinRt(StorageFile.GetFileFromPathAsync(fullPath));
            var folder = WaitWinRt(StorageFolder.GetFolderFromPathAsync(parentDir));
            var query = folder.CreateFileQuery();

            if (dryRun)
            {
                uint cnt = WaitWinRt(query.GetItemCountAsync());
                return Tuple.Create(true, cnt);
            }

            var opts = new LauncherOptions();
            opts.NeighboringFilesQuery = query;

            IntPtr hwnd = ownerHwnd != IntPtr.Zero ? ownerHwnd : GetForegroundWindow();
            if (hwnd == IntPtr.Zero) hwnd = GetDesktopWindow();
            try
            {
                ((IInitializeWithWindow)(object)opts).Initialize(hwnd);
            }
            catch { }

            bool launched = WaitWinRt(Launcher.LaunchFileAsync(file, opts));
            return Tuple.Create(launched, 0u);
        }

        // ==================== IMAGE ROTATE, WALLPAPER, SHORTCUT, VERBS, DETAILS ====================

        private static void RotateImageInPlace(string filePath, bool rotateLeft)
        {
            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
                throw new FileNotFoundException("Image not found.", filePath);

            byte[] rawBytes = File.ReadAllBytes(filePath);
            string ext = Path.GetExtension(filePath).ToLowerInvariant();
            string tmpPath = filePath + ".windeckrot.tmp";

            using (var ms = new MemoryStream(rawBytes))
            using (var img = Image.FromStream(ms, true, true))
            {
                img.RotateFlip(rotateLeft ? RotateFlipType.Rotate270FlipNone : RotateFlipType.Rotate90FlipNone);

                if (ext == ".jpg" || ext == ".jpeg")
                {
                    ImageCodecInfo jpgEncoder = null;
                    foreach (var codec in ImageCodecInfo.GetImageDecoders())
                    {
                        if (codec.FormatID == ImageFormat.Jpeg.Guid) { jpgEncoder = codec; break; }
                    }
                    if (jpgEncoder != null)
                    {
                        var encParams = new EncoderParameters(1);
                        encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 95L);
                        img.Save(tmpPath, jpgEncoder, encParams);
                    }
                    else
                    {
                        img.Save(tmpPath, ImageFormat.Jpeg);
                    }
                }
                else if (ext == ".png") img.Save(tmpPath, ImageFormat.Png);
                else if (ext == ".bmp") img.Save(tmpPath, ImageFormat.Bmp);
                else if (ext == ".gif") img.Save(tmpPath, ImageFormat.Gif);
                else if (ext == ".tif" || ext == ".tiff") img.Save(tmpPath, ImageFormat.Tiff);
                else img.Save(tmpPath, ImageFormat.Png);
            }

            File.Copy(tmpPath, filePath, true);
            try { File.Delete(tmpPath); } catch { }
        }

        private static bool SetDesktopWallpaper(string filePath)
        {
            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath)) return false;
            return SystemParametersInfo(SPI_SETDESKWALLPAPER, 0, filePath, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE);
        }

        private static void CreateWindowsShortcut(string targetPath, string shortcutPath)
        {
            if (string.IsNullOrWhiteSpace(targetPath)) throw new ArgumentException("Target path required.");
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(shellType);
            try
            {
                dynamic lnk = shell.CreateShortcut(shortcutPath);
                try
                {
                    lnk.TargetPath = targetPath;
                    string workDir = Directory.Exists(targetPath) ? targetPath : Path.GetDirectoryName(targetPath);
                    if (!string.IsNullOrEmpty(workDir)) lnk.WorkingDirectory = workDir;
                    lnk.Save();
                }
                finally { try { Marshal.ReleaseComObject(lnk); } catch { } }
            }
            finally { try { Marshal.ReleaseComObject(shell); } catch { } }
        }

        private static bool ExecuteShellVerb(string filePath, string verb)
        {
            if (string.IsNullOrWhiteSpace(filePath)) return false;
            var sei = new SHELLEXECUTEINFO
            {
                cbSize = Marshal.SizeOf(typeof(SHELLEXECUTEINFO)),
                fMask = SEE_MASK_INVOKEIDLIST,
                hwnd = IntPtr.Zero,
                lpVerb = verb,
                lpFile = filePath,
                lpDirectory = Path.GetDirectoryName(filePath),
                nShow = 1
            };
            return ShellExecuteEx(ref sei);
        }

        private static Dictionary<string, string> GetExtendedFileDetails(string filePath)
        {
            var map = new Dictionary<string, string>();
            if (string.IsNullOrWhiteSpace(filePath)) return map;
            string dir = Path.GetDirectoryName(filePath);
            string name = Path.GetFileName(filePath);
            if (string.IsNullOrEmpty(dir) || string.IsNullOrEmpty(name)) return map;

            object shellApp = null;
            object folderObj = null;
            object itemObj = null;
            try
            {
                Type t = Type.GetTypeFromProgID("Shell.Application");
                shellApp = Activator.CreateInstance(t);
                dynamic sh = shellApp;
                dynamic folder = sh.NameSpace(dir);
                folderObj = folder;
                if (folder == null) return map;

                if (_detailHeaderCache == null)
                {
                    _detailHeaderCache = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 0; i < 320; i++)
                    {
                        string colName = Convert.ToString(folder.GetDetailsOf(null, i));
                        if (!string.IsNullOrWhiteSpace(colName) && !_detailHeaderCache.ContainsKey(colName))
                        {
                            _detailHeaderCache[colName] = i;
                        }
                    }
                }

                dynamic item = folder.ParseName(name);
                itemObj = item;
                if (item == null) return map;

                string[] wanted = new[]
                {
                    "Item type", "Dimensions", "Length", "Frame width", "Frame height",
                    "Frame rate", "Data rate", "Total bitrate", "Bit rate",
                    "Bit depth", "Camera model", "Date taken", "Title",
                    "Contributing artists", "Album", "Authors", "Company",
                    "File version", "Product name", "Attributes"
                };

                foreach (var key in wanted)
                {
                    int idx;
                    if (_detailHeaderCache.TryGetValue(key, out idx))
                    {
                        string val = Convert.ToString(folder.GetDetailsOf(item, idx));
                        if (!string.IsNullOrWhiteSpace(val))
                        {
                            // Strip Windows invisible bidi/formatting marks
                            val = val.Replace("\u200E", "").Replace("\u200F", "")
                                     .Replace("\u202A", "").Replace("\u202B", "")
                                     .Replace("\u202C", "").Replace("\u202D", "").Replace("\u202E", "").Trim();
                            if (!string.IsNullOrEmpty(val)) map[key] = val;
                        }
                    }
                }
            }
            catch { }
            finally
            {
                if (itemObj != null) { try { Marshal.ReleaseComObject(itemObj); } catch { } }
                if (folderObj != null) { try { Marshal.ReleaseComObject(folderObj); } catch { } }
                if (shellApp != null) { try { Marshal.ReleaseComObject(shellApp); } catch { } }
            }
            return map;
        }

        // ==================== DRIVES ====================

        private static List<Dictionary<string, object>> GetDrives()
        {
            var result = new List<Dictionary<string, object>>();
            foreach (var d in DriveInfo.GetDrives())
            {
                try
                {
                    var item = new Dictionary<string, object>();
                    item["name"] = d.Name.TrimEnd('\\');
                    item["path"] = d.Name;
                    item["driveType"] = d.DriveType.ToString();
                    item["isReady"] = d.IsReady;
                    if (d.IsReady)
                    {
                        item["label"] = string.IsNullOrWhiteSpace(d.VolumeLabel) ? "Local Disk" : d.VolumeLabel;
                        item["freeBytes"] = d.AvailableFreeSpace;
                        item["totalBytes"] = d.TotalSize;
                        item["format"] = d.DriveFormat;
                    }
                    else
                    {
                        item["label"] = d.DriveType.ToString();
                        item["freeBytes"] = 0L;
                        item["totalBytes"] = 0L;
                    }
                    result.Add(item);
                }
                catch { }
            }
            return result;
        }

        // ==================== THUMBNAILS (PRESERVING ALPHA) ====================

        private static bool ExtractThumbnail(string filePath, string outPngPath, int size, bool iconOnly)
        {
            if (string.IsNullOrWhiteSpace(filePath)) return false;
            IntPtr hBitmap = IntPtr.Zero;
            IShellItemImageFactory factory = null;
            try
            {
                int hr = SHCreateItemFromParsingName(filePath, IntPtr.Zero, IID_IShellItemImageFactory, out factory);
                if (hr != 0 || factory == null) return false;

                SIIGBF flags = iconOnly
                    ? (SIIGBF.ICONONLY | SIIGBF.BIGGERSIZEOK)
                    : (SIIGBF.RESIZETOFIT | SIIGBF.BIGGERSIZEOK);

                hr = factory.GetImage(new SIZE(size, size), flags, out hBitmap);
                if (hr != 0 || hBitmap == IntPtr.Zero)
                {
                    hr = factory.GetImage(new SIZE(size, size), SIIGBF.ICONONLY, out hBitmap);
                    if (hr != 0 || hBitmap == IntPtr.Zero) return false;
                }

                string dir = Path.GetDirectoryName(outPngPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

                using (Bitmap bmp = HBitmapToArgbBitmap(hBitmap))
                {
                    if (bmp == null) return false;
                    bmp.Save(outPngPath, ImageFormat.Png);
                }
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
                if (factory != null) Marshal.ReleaseComObject(factory);
            }
        }

        private static Bitmap HBitmapToArgbBitmap(IntPtr hBitmap)
        {
            BITMAP bm;
            if (GetObject(hBitmap, Marshal.SizeOf(typeof(BITMAP)), out bm) == 0) return null;
            int w = bm.bmWidth;
            int h = Math.Abs(bm.bmHeight);
            if (w <= 0 || h <= 0) return null;

            var bmi = new BITMAPINFOHEADER
            {
                biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER)),
                biWidth = w,
                biHeight = -h, // top-down DIB
                biPlanes = 1,
                biBitCount = 32,
                biCompression = 0 // BI_RGB
            };

            byte[] pixels = new byte[w * h * 4];
            IntPtr hdc = GetDC(IntPtr.Zero);
            try
            {
                int lines = GetDIBits(hdc, hBitmap, 0, (uint)h, pixels, ref bmi, 0);
                if (lines == 0) return Image.FromHbitmap(hBitmap);
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, hdc);
            }

            bool hasNonZeroAlpha = false;
            for (int i = 3; i < pixels.Length; i += 4)
            {
                if (pixels[i] != 0) { hasNonZeroAlpha = true; break; }
            }
            if (!hasNonZeroAlpha)
            {
                for (int i = 3; i < pixels.Length; i += 4) pixels[i] = 255;
            }

            var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            var rect = new Rectangle(0, 0, w, h);
            BitmapData data = bmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
            }
            finally
            {
                bmp.UnlockBits(data);
            }
            return bmp;
        }

        // ==================== REAL WINDOWS CLIPBOARD (CF_HDROP) ====================

        private static void SetClipboardFiles(List<string> paths, bool isCut)
        {
            var data = new DataObject();
            var sc = new StringCollection();
            foreach (var p in paths)
            {
                if (!string.IsNullOrWhiteSpace(p)) sc.Add(p);
            }
            data.SetFileDropList(sc);
            byte[] dropEffect = new byte[] { (byte)(isCut ? 2 : 5), 0, 0, 0 };
            var ms = new MemoryStream(dropEffect);
            data.SetData("Preferred DropEffect", ms);
            Clipboard.SetDataObject(data, true, 6, 45);
        }

        private static Tuple<string, List<string>> GetClipboardFiles()
        {
            var paths = new List<string>();
            string mode = "copy";
            try
            {
                if (!Clipboard.ContainsFileDropList()) return Tuple.Create(mode, paths);
                var sc = Clipboard.GetFileDropList();
                foreach (string s in sc) paths.Add(s);

                var dataObj = Clipboard.GetDataObject();
                if (dataObj != null && dataObj.GetDataPresent("Preferred DropEffect"))
                {
                    var ms = dataObj.GetData("Preferred DropEffect") as MemoryStream;
                    if (ms != null && ms.Length >= 1)
                    {
                        int effect = ms.ReadByte();
                        if ((effect & 2) != 0) mode = "cut";
                    }
                }
            }
            catch { }
            return Tuple.Create(mode, paths);
        }

        // ==================== NATIVE WINDOWS OPEN WITH & ZIP/UNZIP ====================

        private static void ShowOpenWithDialog(string targetPath)
        {
            var info = new OPENASINFO
            {
                pcszFile = targetPath,
                pcszClass = null,
                oaifInFlags = OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_EXEC
            };
            SHOpenWithDialog(IntPtr.Zero, ref info);
        }

        private static void CreateZipFromPaths(List<string> paths, string destZip)
        {
            if (paths == null || paths.Count == 0) throw new ArgumentException("No items selected to zip.");
            if (File.Exists(destZip)) File.Delete(destZip);

            using (var fs = new FileStream(destZip, FileMode.Create, FileAccess.ReadWrite))
            using (var archive = new ZipArchive(fs, ZipArchiveMode.Create, false, Encoding.UTF8))
            {
                var usedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var p in paths)
                {
                    if (string.IsNullOrWhiteSpace(p)) continue;
                    if (File.Exists(p))
                    {
                        string entryName = Path.GetFileName(p);
                        if (usedNames.Add(entryName))
                        {
                            archive.CreateEntryFromFile(p, entryName, CompressionLevel.Optimal);
                        }
                    }
                    else if (Directory.Exists(p))
                    {
                        string rootName = Path.GetFileName(p.TrimEnd('\\', '/'));
                        AddDirectoryToZip(archive, p, rootName, usedNames);
                    }
                }
            }
        }

        private static void AddDirectoryToZip(ZipArchive archive, string dirPath, string prefix, HashSet<string> usedNames)
        {
            bool anyEntry = false;
            foreach (var file in Directory.GetFiles(dirPath))
            {
                anyEntry = true;
                string entryName = prefix + "/" + Path.GetFileName(file);
                if (usedNames.Add(entryName))
                {
                    archive.CreateEntryFromFile(file, entryName, CompressionLevel.Optimal);
                }
            }
            foreach (var sub in Directory.GetDirectories(dirPath))
            {
                anyEntry = true;
                string subName = Path.GetFileName(sub.TrimEnd('\\', '/'));
                AddDirectoryToZip(archive, sub, prefix + "/" + subName, usedNames);
            }
            if (!anyEntry)
            {
                string dirEntry = prefix.TrimEnd('/') + "/";
                if (usedNames.Add(dirEntry)) archive.CreateEntry(dirEntry);
            }
        }

        private static void ExtractZipToDir(string archivePath, string destDir)
        {
            if (!File.Exists(archivePath)) throw new FileNotFoundException("Archive not found.", archivePath);
            if (!Directory.Exists(destDir)) Directory.CreateDirectory(destDir);
            string fullDestRoot = Path.GetFullPath(destDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

            using (var archive = ZipFile.OpenRead(archivePath))
            {
                foreach (var entry in archive.Entries)
                {
                    string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                    string targetPath = Path.GetFullPath(Path.Combine(destDir, rel));
                    if (!targetPath.StartsWith(fullDestRoot, StringComparison.OrdinalIgnoreCase)) continue;

                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(targetPath);
                    }
                    else
                    {
                        string parent = Path.GetDirectoryName(targetPath);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        entry.ExtractToFile(targetPath, true);
                    }
                }
            }
        }

        // ==================== NATIVE WINDOWS PROPERTIES DIALOG ====================

        private static void ShowPropertiesBlocking(string targetPath)
        {
            Application.EnableVisualStyles();
            var hidden = new Form
            {
                ShowInTaskbar = false,
                WindowState = FormWindowState.Minimized,
                FormBorderStyle = FormBorderStyle.None,
                Opacity = 0,
                Width = 1,
                Height = 1
            };
            hidden.Load += (s, e) =>
            {
                SHObjectProperties(hidden.Handle, SHOP_FILEPATH, targetPath, null);
                var timer = new System.Windows.Forms.Timer { Interval = 600 };
                int ticks = 0;
                timer.Tick += (ts, te) =>
                {
                    ticks++;
                    if (ticks > 3 && FindVisibleThreadWindows() == 0)
                    {
                        timer.Stop();
                        hidden.Close();
                    }
                    else if (ticks > 1000)
                    {
                        timer.Stop();
                        hidden.Close();
                    }
                };
                timer.Start();
            };
            Application.Run(hidden);
        }

        private static int FindVisibleThreadWindows()
        {
            int count = 0;
            EnumThreadWindows(GetCurrentThreadId(), (hWnd, lParam) =>
            {
                if (IsWindowVisible(hWnd)) count++;
                return true;
            }, IntPtr.Zero);
            return count;
        }
    }
}
