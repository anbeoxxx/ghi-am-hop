using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Runtime.InteropServices;

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class Activation : Completion, Agile
{
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    struct Blob
    {
        [FieldOffset(0)] public short type;
        [FieldOffset(8)] public int size;
        [FieldOffset(16)] public IntPtr data;
    }
    [DllImport("Mmdevapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int ActivateAudioInterfaceAsync(string path, ref Guid iid, ref Blob args,
        Completion handler, out Operation operation);
    readonly ManualResetEvent ready = new ManualResetEvent(false);
    Client client;
    Exception failure;
    public void ActivateCompleted(Operation op)
    {
        try
        {
            op.Result(out int hr, out IntPtr p);
            try
            {
                Marshal.ThrowExceptionForHR(hr);
                client = (Client)Marshal.GetObjectForIUnknown(p);
            }
            finally { if (p != IntPtr.Zero) Marshal.Release(p); }
        }
        catch (Exception ex) { failure = ex; }
        finally { ready.Set(); }
    }

    public Client Open(int pid, bool exclude)
    {
        var iid = typeof(Client).GUID;
        var args = new Blob { type = 65, size = 12, data = Marshal.AllocCoTaskMem(12) };
        Operation op = null;
        try
        {
            Marshal.Copy(new[] { 1, pid, exclude ? 1 : 0 }, 0, args.data, 3);
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync(@"VAD\Process_Loopback", ref iid, ref args, this, out op));
            ready.WaitOne();
            if (failure != null) throw failure;
            return client;
        }
        finally
        {
            Marshal.FreeCoTaskMem(args.data);
            if (op != null) Marshal.ReleaseComObject(op);
            ready.Dispose();
        }
    }
}

sealed class Loopback : IDisposable
{
    readonly AutoResetEvent signal = new AutoResetEvent(false);
    readonly Thread worker;
    volatile bool done;
    public Loopback(int pid, bool exclude, Action<short[]> emit, Action<Exception> error, string device = null)
    {
        worker = new Thread(() =>
        {
            try { Run(pid, exclude, emit, device); }
            catch (Exception ex) { if (!done) error(ex); }
            finally { signal.Dispose(); }
        })
        { IsBackground = true };
        worker.Start();
    }
    public void Dispose() { done = true; try { signal.Set(); } catch (ObjectDisposedException) { } }

    void Run(int pid, bool exclude, Action<short[]> emit, string device)
    {
        Client client = device != null ? Sources.OpenClient(device) : new Activation().Open(pid, exclude);
        Capture capture = null;
        bool started = false;
        try
        {
            IntPtr ptr = IntPtr.Zero;
            MonoConverter converter = null;
            try
            {
                if (device == null)
                {
                    var format = new Format { tag = 1, channels = 1, rate = 16000, bytes = 32000, align = 2, bits = 16 };
                    ptr = Marshal.AllocCoTaskMem(Marshal.SizeOf(typeof(Format)));
                    Marshal.StructureToPtr(format, ptr, false);
                }
                else
                {
                    client.Mix(out ptr);
                    converter = new MonoConverter(ptr);
                }
                // Shared loopback + event callback. Only process capture requests auto conversion.
                client.Init(0, device == null ? unchecked((int)0x80060000) : 0x60000,
                    200000, 0, ptr, IntPtr.Zero);
            }
            finally { Marshal.FreeCoTaskMem(ptr); }
            client.Event(signal.SafeWaitHandle.DangerousGetHandle());
            var iid = typeof(Capture).GUID;
            client.Service(ref iid, out capture);
            client.Start();
            started = true;
            var clock = Stopwatch.StartNew();
            var samples = new Queue<short>();
            // Leave one packet of headroom. The capture event can stop entirely during silence.
            long due = 130;
            while (!done)
            {
                signal.WaitOne((int)Math.Max(0, due - clock.ElapsedMilliseconds));
                while (!done)
                {
                    capture.Next(out int size);
                    if (size == 0) break;
                    capture.Buffer(out IntPtr p, out int count, out int flags, IntPtr.Zero, IntPtr.Zero);
                    try
                    {
                        if (converter != null)
                        {
                            converter.Push(p, count, (flags & 2) != 0, samples);
                            continue;
                        }
                        var block = new short[count];
                        if ((flags & 2) == 0) Marshal.Copy(p, block, 0, count);
                        foreach (var x in block) samples.Enqueue(x);
                    }
                    finally { capture.Release(count); }
                }
                while (samples.Count > 8000) samples.Dequeue();
                while (!done && clock.ElapsedMilliseconds >= due)
                {
                    var frame = new short[1600];
                    for (int i = 0; i < frame.Length && samples.Count > 0; i++) frame[i] = samples.Dequeue();
                    emit(frame);
                    due += 100;
                }
            }
        }
        finally
        {
            try { if (started) client.Stop(); }
            finally
            {
                if (capture != null) Marshal.ReleaseComObject(capture);
                Marshal.ReleaseComObject(client);
            }
        }
    }
}
