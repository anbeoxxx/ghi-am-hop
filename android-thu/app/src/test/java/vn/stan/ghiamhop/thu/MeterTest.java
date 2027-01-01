package vn.stan.ghiamhop.thu;

import org.junit.Test;
import static org.junit.Assert.*;

public class MeterTest {
    @Test public void signal() {
        Meter m=new Meter();
        m.add(new short[]{0,-32768,0,0},4);
        assertEquals(-6.0206,m.rms(),.0001);
        assertEquals(0,Meter.db(m.peak),0);
        assertEquals(.75,m.zeroRatio(),0);
        m.add(new short[16000],16000);
        assertEquals(16003,m.zeros);
    }
    @Test public void wav() {
        StringBuilder hex=new StringBuilder();
        for(byte b: Meter.header(32000)) hex.append(String.format("%02x",b));
        assertEquals("52494646247d000057415645666d74201000000001000100803e0000007d00000200100064617461007d0000",hex.toString());
    }
}
