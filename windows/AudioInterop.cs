using System;
using System.Runtime.InteropServices;

// SDK vtable order. Keep placeholders for unused methods.
[StructLayout(LayoutKind.Sequential, Pack = 2)]
public struct Format
{
    public short tag, channels;
    public int rate, bytes;
    public short align, bits, extra;
}

[ComVisible(true), Guid("41d949ab-9862-444a-80f6-c261334da5eb"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Completion { void ActivateCompleted(Operation op); }
[ComVisible(true), Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Agile { }

[ComImport, Guid("72a22d78-cde4-431d-b8cc-843a71199b6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Operation
{
    void Result(out int hr, out IntPtr ptr);
}

[ComImport, Guid("1cb9ad4c-dbfa-4c32-b178-c2f568a703b2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Client
{
    void Init(int mode, int flags, long duration, long period, IntPtr format, IntPtr session);
    void Skip0();
    void Skip1();
    void Skip2();
    void Skip3();
    void Mix(out IntPtr format);
    void Skip5();
    void Start();
    void Stop();
    void Reset();
    void Event(IntPtr handle);
    void Service(ref Guid id, out Capture capture);
}

[ComImport, Guid("c8adbd64-e71e-48a0-a4de-185c395cd317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Capture
{
    void Buffer(out IntPtr ptr, out int frames, out int flags, IntPtr pos, IntPtr time);
    void Release(int frames);
    void Next(out int frames);
}

[ComImport, Guid("a95664d2-9614-4f35-a746-de8db63617e6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Devices
{
    void List(int flow, int mask, out Collection devices);
    void Default(int flow, int role, out Device device);
    void Get([MarshalAs(UnmanagedType.LPWStr)] string id, out Device device);
}

[ComImport, Guid("0bd7a1be-7a1a-44db-8397-cc5392387b5e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Collection
{
    void Count(out int n);
    void Item(int i, out Device device);
}

[ComImport, Guid("d666063f-1587-4e43-81f1-b948e807363f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Device
{
    void Activate(ref Guid id, int context, IntPtr args, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
    void Store(int mode, out Props store);
    void Id([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[ComImport, Guid("77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Manager
{
    void Skip0();
    void Skip1();
    void Sessions(out Sessions sessions);
}

[ComImport, Guid("e2f5bb11-0570-40ca-acdd-3aa01277dee8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Sessions
{
    void Count(out int n);
    void Item(int i, out Control2 session);
}

[ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Control2
{
    void State(out int state);
    void Skip0();
    void Skip1();
    void Skip2();
    void Skip3();
    void Skip4();
    void Skip5();
    void Skip6();
    void Skip7();
    void Skip8();
    void Skip9();
    void Pid(out int pid);
    [PreserveSig] int SystemSound();
}

[ComImport, Guid("87ce5498-68d6-44e5-9215-6da47ef883d8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Volume
{
    void Skip0();
    void Skip1();
    void Mute(bool mute, IntPtr context);
    void Muted(out bool mute);
}

[ComImport, Guid("c02216f6-8c67-4b5b-9d00-d008e73e0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Meter
{
    void Peak(out float level);
}

[ComImport, Guid("5cdf2c82-841e-4546-9722-0cf74078229a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Endpoint
{
    void Skip0();
    void Skip1();
    void Skip2();
    void Skip3();
    void Skip4();
    void Skip5();
    void GetMasterVolumeLevelScalar(out float level);
    void Skip7();
    void Skip8();
    void Skip9();
    void Skip10();
    void Mute(int mute, ref Guid context);
    void Muted([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface Props
{
    void Skip0();
    void Skip1();
    void Get(ref GuidKey key, IntPtr value);
}
public struct GuidKey { public Guid g; public int n; }
