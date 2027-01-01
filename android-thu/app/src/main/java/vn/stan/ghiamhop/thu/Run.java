package vn.stan.ghiamhop.thu;

import android.content.*;
import android.media.*;
import android.os.*;
import android.provider.Settings;
import android.util.Log;
import java.io.*;
import java.nio.*;
import java.util.*;
import static android.media.MediaRecorder.AudioSource.*;

class Run implements AutoCloseable {
    final Context ctx;
    final AudioManager audio;
    final File dir;
    final boolean shell;
    volatile boolean stop;
    volatile String progress="";
    final List<Track> tracks=new ArrayList<>();
    final StringBuilder table=new StringBuilder("Lượt Nguồn • Tổng hợp\n");
    Shell.Policy policy;

    Run(Context c,File d,boolean s) {
        ctx=c; dir=Objects.requireNonNull(d); shell=s;
        audio=c.getSystemService(AudioManager.class);
    }

    static String access(Context c) {
        try {
            String list=Settings.Secure.getString(c.getContentResolver(),"enabled_accessibility_services");
            if(list!=null) for(String item:list.split(":")) {
                ComponentName n=ComponentName.unflattenFromString(item);
                if(n!=null && n.getClassName().equals(Access.class.getName())) return "bật";
            }
            return "tắt";
        } catch(Exception e) { return "?"; }
    }

    void log(String line) {
        Log.i("GAHThu",line);
        if(shell) System.out.println(line);
    }

    static String error(Throwable e) {
        while(e.getCause()!=null) e=e.getCause();
        return e.toString();
    }

    static AudioFormat format(int mask) {
        return new AudioFormat.Builder().setSampleRate(16000).setChannelMask(mask)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build();
    }

    class Track {
        final String id;
        final Meter total=new Meter();
        Meter second=new Meter();
        AudioRecord rec;
        RandomAccessFile wav;
        String note="";
        final short[] samples=new short[1600];
        final ByteBuffer buf=ByteBuffer.allocate(3200).order(ByteOrder.LITTLE_ENDIAN);

        Track(String round,String name,int source,int preference) {
            id=round+" "+name;
            tracks.add(this);
            try {
                if(source<0) {
                    policy=new Shell.Policy();
                    rec=policy.open(ctx);
                } else {
                    AudioDeviceInfo device=null;
                    if(preference!=0) {
                        for(AudioDeviceInfo d:audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                            int t=d.getType();
                            if(preference==1 ? t==AudioDeviceInfo.TYPE_BUILTIN_MIC :
                                t==AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t==AudioDeviceInfo.TYPE_BLE_HEADSET) {
                                device=d; break;
                            }
                        }
                        if(device==null) { note="bỏ qua • thiếu mic yêu cầu"; return; }
                    }
                    AudioRecord.Builder b=new AudioRecord.Builder().setAudioSource(source)
                        .setAudioFormat(format(AudioFormat.CHANNEL_IN_MONO)).setBufferSizeInBytes(32000);
                    if(shell) b.setContext(ctx).setPrivacySensitive(false);
                    rec=b.build();
                    if(device!=null) note="preferred="+device.getType()+":"+rec.setPreferredDevice(device);
                }
                if(rec.getSampleRate()!=16000 || rec.getChannelCount()!=1 ||
                    rec.getAudioFormat()!=AudioFormat.ENCODING_PCM_16BIT) throw new IOException("Sai PCM");
                rec.startRecording();
                if(rec.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING) throw new IOException("startRecording");
                wav=new RandomAccessFile(new File(dir,round+"-"+name+".wav"),"rw");
                wav.setLength(0);
                wav.write(Meter.header(0));
            } catch(Exception e) { fail(e); }
        }

        void fail(Exception e) {
            note+=" "+error(e);
            finish();
            if(id.endsWith(" RA") && policy!=null) {
                policy.close();
                policy=null;
            }
            log(id+" "+note);
        }

        void read() {
            if(rec==null) return;
            try {
                int n=rec.read(samples,0,samples.length,AudioRecord.READ_NON_BLOCKING);
                if(n<0) throw new IOException("read="+n);
                if(n==0) return;
                buf.clear(); buf.asShortBuffer().put(samples,0,n);
                wav.write(buf.array(),0,2*n);
                total.add(samples,n); second.add(samples,n);
            } catch(Exception e) { fail(e); }
        }

        void report(int sec) {
            String muted="?", route="?";
            if(rec!=null) try {
                AudioRecordingConfiguration cfg=rec.getActiveRecordingConfiguration();
                if(cfg!=null) muted=""+cfg.isClientSilenced();
                AudioDeviceInfo d=rec.getRoutedDevice();
                if(d!=null) route=d.getType()+"/"+d.getProductName();
            } catch(Exception ignored) {}
            log(id+" "+sec+"s "+second+" isClientSilenced="+muted+" mode="+audio.getMode()+
                " routedDevice="+route+" trợ năng="+access(ctx)+" "+note);
            second=new Meter();
        }

        void finish() {
            if(rec!=null) {
                try { rec.stop(); } catch(Exception ignored) {}
                try { rec.release(); } catch(Exception e) { log(error(e)); }
                rec=null;
            }
            if(wav!=null) {
                try(RandomAccessFile f=wav) {
                    f.seek(0); f.write(Meter.header((int)f.length()-44));
                } catch(IOException e) { note+=" "+e; }
                wav=null;
            }
        }
    }

    synchronized void release() {
        for(Track t:tracks) t.finish();
        if(policy!=null) { policy.close(); policy=null; }
    }

    public synchronized void close() { stop=true; release(); }

    static String[] files(boolean shell) {
        return shell ? new String[]{"S1-RA","S1-MIC","S2-RA","S2-MIC","S3-RA","S3-MIC","S4-RA","S4-MIC","S5-RA","S5-MIC"}
            : new String[]{"A1-MIC","A2-MIC","A3-MIC"};
    }

    void run() throws IOException {
        dir.mkdirs();
        for(String name:files(shell)) {
            File old=new File(dir,name+".wav");
            if(old.exists()&&!old.delete()) throw new IOException(old.toString());
        }
        int[] sources=shell ? new int[]{VOICE_COMMUNICATION,VOICE_RECOGNITION,MIC,VOICE_RECOGNITION,VOICE_COMMUNICATION}
            : new int[]{VOICE_RECOGNITION,VOICE_RECOGNITION,VOICE_RECOGNITION};
        File result=new File(dir,"bang.txt");
        try(FileOutputStream out=new FileOutputStream(result)) {
            for(int i=0;i<sources.length && !stop;i++) {
                String round=(shell?"S":"A")+(i+1);
                try {
                    synchronized(this) {
                        if(stop) break;
                        tracks.clear();
                        if(shell) new Track(round,"RA",-1,0);
                        new Track(round,"MIC",sources[i],Math.max(0,i-sources.length+3));
                    }
                    long start=SystemClock.elapsedRealtime();
                    int sec=0;
                    while(!stop && sec<15) {
                        synchronized(this) {
                            boolean active=false;
                            for(Track t:tracks) if(t.rec!=null) { active=true; t.read(); }
                            if(!active) break;
                            if(SystemClock.elapsedRealtime()-start>=(sec+1)*1000L) {
                                sec++;
                                for(Track t:tracks) t.report(sec);
                                progress=round+" • "+sec+"/15 s";
                                if(shell && System.out.checkError()) stop=true;
                            }
                        }
                        SystemClock.sleep(5);
                    }
                } finally {
                    release();
                    StringJoiner summary=new StringJoiner(" | ");
                    for(Track t:tracks) summary.add(t.id+" "+t.total+" "+t.note);
                    if(stop) summary.add("đã dừng");
                    log(summary.toString());
                    table.append(summary).append('\n');
                    out.getChannel().truncate(0);
                    out.write(table.toString().getBytes("UTF-8"));
                }
            }
            log(table.toString());
        } finally { close(); }
    }
}
