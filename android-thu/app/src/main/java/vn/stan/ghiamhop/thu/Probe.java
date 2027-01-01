package vn.stan.ghiamhop.thu;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;

public class Probe extends Service {
    static volatile Run current;
    static volatile String message="";
    public IBinder onBind(Intent i) { return null; }

    public int onStartCommand(Intent i,int flags,int id) {
        if(current!=null) return START_NOT_STICKY;
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("mic","Đo mic",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
        startForeground(1,new Notification.Builder(this,"mic").setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("GAH Thử đang đo mic").setContentText("Chạm để trở về và dừng")
            .setContentIntent(open).setOngoing(true).build());
        message="";
        Run run=current=new Run(this,getExternalFilesDir(null),false);
        new Thread(()->{
            try { run.run(); message=run.stop && !run.progress.isEmpty() ? "Đã kết thúc" : "Xem bảng kết quả"; }
            catch(Exception e) { message=Run.error(e); }
            finally {
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                current=null;
            }
        }).start();
        return START_NOT_STICKY;
    }
    public void onDestroy() {
        if(current!=null) current.stop=true;
        super.onDestroy();
    }
}
