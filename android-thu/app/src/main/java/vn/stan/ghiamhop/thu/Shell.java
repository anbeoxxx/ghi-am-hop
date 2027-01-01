package vn.stan.ghiamhop.thu;

import android.app.Application;
import android.content.*;
import android.media.*;
import android.os.Looper;
import android.util.Log;
import java.io.File;
import java.lang.reflect.*;

// Independent implementation. Design references: Genymobile/scrcpy (Apache-2.0)
// and joroizin/myna-call-recorder (MIT), PlaybackCapture and ShellCaptureService.
public class Shell {
    static void field(Class<?> type,Object target,String name,Object value) throws Exception {
        Field f=type.getDeclaredField(name);
        f.setAccessible(true);
        f.set(target,value);
    }

    static Context context() throws Exception {
        Class<?> at=Class.forName("android.app.ActivityThread");
        Constructor<?> ctor=at.getDeclaredConstructor();
        ctor.setAccessible(true);
        Object thread=ctor.newInstance();
        field(at,null,"sCurrentActivityThread",thread);
        // Samsung can request display configuration while creating the system context.
        try {
            Class<?> controller=Class.forName("android.app.ConfigurationController");
            Constructor<?> create=controller.getDeclaredConstructor(Class.forName("android.app.ActivityThreadInternal"));
            create.setAccessible(true);
            field(at,thread,"mConfigurationController",create.newInstance(thread));
        } catch(ReflectiveOperationException e) { warning(e); }
        try {
            Class<?> binding=Class.forName("android.app.ActivityThread$AppBindData");
            Constructor<?> create=binding.getDeclaredConstructor();
            create.setAccessible(true);
            Object data=create.newInstance();
            android.content.pm.ApplicationInfo info=new android.content.pm.ApplicationInfo();
            info.packageName="com.android.shell";
            info.uid=android.os.Process.myUid();
            info.targetSdkVersion=android.os.Build.VERSION.SDK_INT;
            field(binding,data,"appInfo",info);
            field(at,thread,"mBoundApplication",data);
        } catch(ReflectiveOperationException e) { warning(e); }
        Context system=(Context)at.getMethod("getSystemContext").invoke(thread);
        Context shell=new ContextWrapper(system.createPackageContext("com.android.shell",0)) {
            public Context getApplicationContext() { return this; }
            public String getOpPackageName() { return "com.android.shell"; }
            public AttributionSource getAttributionSource() {
                return new AttributionSource.Builder(android.os.Process.myUid())
                    .setPackageName(getOpPackageName()).build();
            }
        };
        Application app=new Application();
        field(ContextWrapper.class,app,"mBase",shell);
        field(at,thread,"mInitialApplication",app);
        return shell;
    }

    static void warning(Exception e) {
        Log.w("GAHThu",Run.error(e));
        System.out.println(Run.error(e));
    }

    static class Policy {
        Object registered;
        static Class<?> type(String name) throws Exception {
            return Class.forName("android.media.audiopolicy.Audio"+name);
        }
        static int constant(Class<?> c,String name) throws Exception {
            return c.getField(name).getInt(null);
        }
        Object manager(String name,Object p) throws Exception {
            Method action=AudioManager.class.getDeclaredMethod(name,type("Policy"));
            action.setAccessible(true);
            return action.invoke(null,p);
        }
        AudioRecord open(Context ctx) throws Exception {
            Class<?> rules=type("MixingRule"), rb=type("MixingRule$Builder");
            Object r=rb.getConstructor().newInstance();
            rb.getMethod("setTargetMixRole",int.class).invoke(r,constant(rules,"MIX_ROLE_PLAYERS"));
            AudioAttributes voice=new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).build();
            rb.getMethod("addMixRule",int.class,Object.class)
                .invoke(r,constant(rules,"RULE_MATCH_ATTRIBUTE_USAGE"),voice);
            for(String method:new String[]{"voiceCommunicationCaptureAllowed","allowPrivilegedPlaybackCapture"})
                rb.getMethod(method,boolean.class).invoke(r,true);
            Class<?> mix=type("Mix"), mb=type("Mix$Builder");
            Object m=mb.getConstructor(rules).newInstance(rb.getMethod("build").invoke(r));
            mb.getMethod("setFormat",AudioFormat.class).invoke(m,Run.format(AudioFormat.CHANNEL_OUT_MONO));
            mb.getMethod("setRouteFlags",int.class).invoke(m,constant(mix,"ROUTE_FLAG_LOOP_BACK_RENDER"));
            Class<?> pb=type("Policy$Builder");
            Object builder=pb.getConstructor(Context.class).newInstance(ctx);
            Object output=mb.getMethod("build").invoke(m);
            pb.getMethod("addMix",mix).invoke(builder,output);
            Object p=pb.getMethod("build").invoke(builder);
            int status=(int)manager("registerAudioPolicyStatic",p);
            if(status!=0) throw new IllegalStateException("registerAudioPolicyStatic="+status);
            registered=p;
            return (AudioRecord)type("Policy").getMethod("createAudioRecordSink",mix)
                .invoke(p,output);
        }
        void close() {
            if(registered==null) return;
            try { manager("unregisterAudioPolicyAsyncStatic",registered); }
            catch(Exception e) {
                String msg="unregisterAudioPolicyAsyncStatic "+Run.error(e);
                Log.e("GAHThu",msg); System.out.println(msg);
            }
            registered=null;
        }
    }

    public static void main(String[] args) {
        int status=0;
        try {
            Looper.prepareMainLooper();
            Run run=new Run(context(),new File("/data/local/tmp/gahthu"),true);
            Runtime.getRuntime().addShutdownHook(new Thread(run::close));
            try(run) { run.run(); }
        } catch(Throwable e) {
            Log.e("GAHThu",Run.error(e)); e.printStackTrace(System.out); status=1;
        }
        System.exit(status);
    }
}
