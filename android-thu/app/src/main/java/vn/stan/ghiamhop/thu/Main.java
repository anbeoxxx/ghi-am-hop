package vn.stan.ghiamhop.thu;

import android.app.*;
import android.content.*;
import android.media.MediaPlayer;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import java.io.*;
import java.nio.file.Files;
import java.util.*;
import static android.Manifest.permission.*;

public class Main extends Activity {
    LinearLayout panel;
    TextView state,table;
    Button start,remove,stop;
    Map<File,Button> clips=new LinkedHashMap<>();
    MediaPlayer player;
    boolean auto;
    File result;
    Handler timer=new Handler(Looper.getMainLooper());

    TextView label(int size) {
        TextView t=new TextView(this);
        t.setTextSize(size); t.setPadding(0,20,0,20);
        panel.addView(t); return t;
    }
    Button button(String text,Runnable action) {
        Button b=new Button(this);
        b.setText(text); b.setAllCaps(false);
        b.setOnClickListener(v->action.run());
        panel.addView(b); return b;
    }
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll=new ScrollView(this);
        panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(40,100,40,100);
        scroll.addView(panel); setContentView(scroll);
        label(27).setText("GAH Thử  •  Mic trong cuộc gọi");
        state=label(17);
        button("Cấp quyền mic và thông báo",()->requestPermissions(Build.VERSION.SDK_INT>=33 ?
            new String[]{RECORD_AUDIO,POST_NOTIFICATIONS}:new String[]{RECORD_AUDIO},1));
        button("Mở cài đặt trợ năng",()->startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        label(16).setText("Mỗi lượt 15 giây   •   A1 mặc định   /   A2 máy   /   A3 Bluetooth\nĐo lại sẽ ghi đè. Chỉ đo khi mọi người đồng ý.");
        start=button("Đo",this::begin);
        stop=button("Dừng",()->{ Run r=Probe.current; if(r!=null) r.stop=true; silence(); });
        table=label(16);
        File dir=getExternalFilesDir(null);
        result=new File(dir,"bang.txt");
        for(String name:Run.files(false)) {
            File f=new File(dir,name+".wav");
            clips.put(f,button("Nghe lại "+name,()->play(f)));
        }
        remove=button("Xóa kết quả",()->new AlertDialog.Builder(this)
            .setMessage("Xóa các bản ghi thử và bảng kết quả?")
            .setNegativeButton("Hủy",null).setPositiveButton("Xóa",(dialog,which)->{
                if(Probe.current!=null) return;
                silence();
                try {
                    for(File f:clips.keySet()) Files.deleteIfExists(f.toPath());
                    Files.deleteIfExists(result.toPath()); Probe.message="";
                } catch(IOException e) { toast(e.toString()); }
            }).show());
        auto=saved==null && getIntent().getBooleanExtra("do",false);
    }
    void toast(String s) { Toast.makeText(this,s,Toast.LENGTH_LONG).show(); }
    void silence() { if(player!=null) { player.release(); player=null; } }
    void play(File f) {
        silence();
        try {
            player=new MediaPlayer(); player.setDataSource(f.getPath());
            player.prepare(); player.start();
        } catch(Exception e) { silence(); toast(e.toString()); }
    }
    boolean mic() { return checkSelfPermission(RECORD_AUDIO)==0; }
    void begin() {
        if(!mic() || !Run.access(this).equals("bật")) { toast("Hãy cấp quyền mic và bật trợ năng GAH Thử"); return; }
        if(Probe.current==null) {
            silence(); startForegroundService(new Intent(this,Probe.class));
        }
    }
    void refresh() {
        Run r=Probe.current;
        state.setText("Mic "+(mic()?"đã cấp":"chưa cấp")+"  •  Trợ năng "+Run.access(this)+
            "  •  Thông báo "+(getSystemService(NotificationManager.class).areNotificationsEnabled()?"bật":"tắt")+
            "\n"+(r==null?Probe.message:"Đang đo "+r.progress));
        start.setEnabled(r==null); remove.setEnabled(r==null && result.exists());
        stop.setEnabled(r!=null || player!=null);
        clips.forEach((f,b)->b.setEnabled(r==null && f.length()>44));
        try { table.setText(result.exists()?new String(Files.readAllBytes(result.toPath()),"UTF-8"):"Chưa có kết quả"); }
        catch(IOException e) { table.setText(e.toString()); }
        timer.postDelayed(this::refresh,500);
    }
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        auto=intent.getBooleanExtra("do",false);
    }
    protected void onResume() {
        super.onResume(); refresh();
        if(auto) { auto=false; begin(); }
    }
    protected void onPause() {
        timer.removeCallbacksAndMessages(null); silence(); super.onPause();
    }
}
