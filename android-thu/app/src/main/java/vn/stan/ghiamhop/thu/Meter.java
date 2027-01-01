package vn.stan.ghiamhop.thu;

import java.nio.*;
import java.util.Locale;

class Meter {
    long count, zeros, squares;
    int peak;

    void add(short[] data, int n) {
        count += n;
        for (int i=0; i<n; i++) {
            int a = Math.abs((int)data[i]);
            if (a==0) zeros++;
            squares += (long)a*a;
            peak = Math.max(peak,a);
        }
    }

    static double db(double a) { return 20*Math.log10(a/32768); }
    double rms() { return db(Math.sqrt((double)squares/count)); }
    double zeroRatio() { return (double)zeros/count; }

    public String toString() {
        return count==0 ? "không có mẫu" : String.format(Locale.ROOT,
            "RMS=%.1f peak=%.1f dBFS zero=%.2f%% n=%d", rms(),db(peak),100*zeroRatio(),count);
    }

    static byte[] header(int bytes) {
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(0x46464952).putInt(36+bytes).putInt(0x45564157)
            .putInt(0x20746d66).putInt(16).putShort((short)1).putShort((short)1)
            .putInt(16000).putInt(32000).putShort((short)2).putShort((short)16)
            .putInt(0x61746164).putInt(bytes).array();
    }
}
