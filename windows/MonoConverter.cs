using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

sealed class MonoConverter
{
    readonly Format format;
    readonly bool floating;
    readonly double[] taps, history;
    int cursor, phase;
    byte[] data = new byte[0];

    public MonoConverter(IntPtr ptr)
    {
        format = Marshal.PtrToStructure<Format>(ptr);
        int tag = format.tag == -2 && format.extra >= 22 ? Marshal.ReadInt32(ptr, 24) : format.tag;
        floating = tag == 3;
        int bits = format.bits;
        if (format.rate <= 0 || format.channels <= 0 || format.align * 8 != bits * format.channels ||
            !(floating && bits == 32 || tag == 1 && (bits == 8 || bits == 16 || bits == 24 || bits == 32)))
            throw new NotSupportedException("Mix format");

        if (format.rate <= 16000) return;
        // Hann-windowed sinc at 7 kHz, continuous across WASAPI packets.
        int half = format.rate / 1000;
        taps = new double[2 * half + 1];
        history = new double[taps.Length];
        double sum = 0, omega = 2 * Math.PI * 7000 / format.rate;
        for (int i = -half; i <= half; i++)
            sum += taps[i + half] = i == 0 ? omega :
                Math.Sin(omega * i) / i * (0.5 + 0.5 * Math.Cos(Math.PI * i / half));
        for (int i = 0; i < taps.Length; i++) taps[i] /= sum;
    }

    double Read(int i)
    {
        if (floating) return BitConverter.ToSingle(data, i);
        switch (format.bits)
        {
            case 8: return (data[i] - 128) / 128.0;
            case 16: return BitConverter.ToInt16(data, i) / 32768.0;
            case 24: return ((data[i+2] << 24) | (data[i+1] << 16) | (data[i] << 8)) / 2147483648.0;
            default: return BitConverter.ToInt32(data, i) / 2147483648.0;
        }
    }

    public void Push(IntPtr ptr, int count, bool silent, Queue<short> output)
    {
        int bytes = count * format.align;
        if (data.Length < bytes) data = new byte[bytes];
        if (!silent) Marshal.Copy(ptr, data, 0, bytes);
        for (int i = 0; i < bytes; i += format.align)
        {
            double x = 0;
            if (!silent)
                for (int j = i; j < i + format.align; j += format.bits / 8) x += Read(j);
            x /= format.channels;
            phase += 16000;
            if (history != null)
            {
                history[cursor++] = x;
                if (cursor == history.Length) cursor = 0;
                if (phase < format.rate) continue;
                x = 0;
                int pos = cursor;
                foreach (double weight in taps)
                {
                    x += weight * history[pos++];
                    if (pos == history.Length) pos = 0;
                }
            }
            while (phase >= format.rate)
            {
                output.Enqueue((short)Math.Max(-32768, Math.Min(32767, Math.Round(x * 32768))));
                phase -= format.rate;
            }
        }
    }
}
