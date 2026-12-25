using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

static class Shortcut
{
    const string AppId = "Anbeoxxx.GAH";
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    [StructLayout(LayoutKind.Sequential)]
    struct Key { public Guid format; public uint index; }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    struct Value
    {
        [FieldOffset(0)] public ushort type;
        [FieldOffset(8)] public IntPtr data;
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out Key key);
        void GetValue(ref Key key, out Value value);
        void SetValue(ref Key key, ref Value value);
        void Commit();
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr context,
        uint flags, ref Guid iid, out IPropertyStore store);

    public static void Install()
    {
        Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(AppId));
        string folder = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        Directory.CreateDirectory(folder);
        string path = Path.Combine(folder, "GAH.lnk");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(path);
        link.TargetPath = Application.ExecutablePath;
        link.WorkingDirectory = Application.StartupPath;
        link.Arguments = "";
        link.IconLocation = Application.ExecutablePath + ",0";
        link.Save();
        Marshal.FinalReleaseComObject(link);
        Marshal.FinalReleaseComObject(shell);

        Guid iid = typeof(IPropertyStore).GUID;
        IPropertyStore store;
        Marshal.ThrowExceptionForHR(SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 2, ref iid, out store));
        var key = new Key { format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), index = 5 };
        var value = new Value { type = 31, data = Marshal.StringToCoTaskMemUni(AppId) };
        try
        {
            store.SetValue(ref key, ref value);
            store.Commit();
        }
        finally
        {
            Marshal.FreeCoTaskMem(value.data);
            Marshal.ReleaseComObject(store);
        }
    }
}
