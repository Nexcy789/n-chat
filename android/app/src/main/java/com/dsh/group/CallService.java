package com.dsh.group;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.media.*;
import android.media.audiofx.*;
import android.os.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import com.neovisionaries.ws.client.*;
import org.json.*;

public final class CallService extends Service {
    static final String CHANNEL="nchat_call_23";
    private static final int NOTIFY=24131;
    static volatile CallService active;
    String role,avatar="",status="正在连接…";
    boolean light,connected,waiting,ready,muted;
    volatile boolean mic,overlap,ended;
    volatile WebSocket socket;
    private PowerManager.WakeLock lock;
    private final AtomicInteger gen=new AtomicInteger();
    final Handler main=new Handler(Looper.getMainLooper());
    final JSONArray lines=new JSONArray();
    long since;
    private String failMessage="连接断开，请检查电脑聊天核心。";
    final CallAudio audio=new CallAudio((action,id,count,mid)->{
        if(!action.equals("interrupt"))send(obj("op",action,"id",id,"count",count,"mid",mid));
        else send(obj("op","interrupt"));
        main.post(()->{
            if(ended)return;
            if(action.equals("stopped"))markCut();
            if(action.equals("playing"))status="正在说话";
            else if(!action.equals("part")){waiting=false;status="";}
            update();
        });
    });
    private static JSONObject obj(Object... values){
        JSONObject o=new JSONObject();
        try{for(int i=0;i<values.length;i+=2)o.put((String)values[i],values[i+1]);}catch(JSONException ignored){}
        return o;
    }
    void send(JSONObject m){WebSocket s=socket;if(s!=null&&s.isOpen())s.sendText(m.toString());}
    private String name(){return "role1".equals(role)?"角色一":"role3".equals(role)?"角色三":"角色二";}
    PendingIntent action(String key){
        return PendingIntent.getService(this,0,new Intent(this,CallService.class).setAction(key),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private void foreground(){
        Intent back=new Intent(this,CallActivity.class).putExtra("role",role).putExtra("light",light)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Notification.Builder b=new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("与"+name()+"通话").setContentText(mic?"麦克风已开启 · 点此回到通话":"麦克风已关闭 · 点此回到通话")
                .setContentIntent(PendingIntent.getActivity(this,1923,back,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT))
                .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setOnlyAlertOnce(true).setOngoing(true).setWhen(System.currentTimeMillis()-(since==0?0: SystemClock.elapsedRealtime()-since))
                .setUsesChronometer(connected);
        if(Build.VERSION.SDK_INT>=31)b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if(mic)b.addAction(new Notification.Action.Builder(android.R.drawable.ic_lock_silent_mode,"静音",action("mute")).build());
        b.addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel,"挂断",action("end")).build());
        if(Build.VERSION.SDK_INT>=29){
            int type=ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            if(mic&&Build.VERSION.SDK_INT>=30)type|=ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            startForeground(NOTIFY,b.build(),type);
        }else startForeground(NOTIFY,b.build());
    }
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        if("end".equals(intent.getAction())){finishCall(null);return START_NOT_STICKY;}
        if("mute".equals(intent.getAction())){
            if(active==this)microphone(false);else stopSelf();
            return START_NOT_STICKY;
        }
        if(role!=null){update();return START_NOT_STICKY;}
        role=intent.getStringExtra("role");light=intent.getBooleanExtra("light",false);
        if(role==null||!role.matches("role1|role2|role3")){stopSelf();return START_NOT_STICKY;}
        active=this;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL,"进行中的语音通话",NotificationManager.IMPORTANCE_LOW));
        foreground();
        lock=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"nchat:active-voice");
        lock.setReferenceCounted(false);lock.acquire(4*60*60*1000L);
        main.postDelayed(new Runnable(){
            @Override public void run(){
                if(!ended&&socket!=null&&socket.isOpen()){
                    lock.acquire(4*60*60*1000L);
                    main.postDelayed(this,3*60*60*1000L);
                }
            }
        },3*60*60*1000L);
        String host=getSharedPreferences("nchat",MODE_PRIVATE).getString("server","");
        try{
            java.net.URI uri=new java.net.URI(host);
            if(!"http".equals(uri.getScheme())||uri.getHost()==null||uri.getUserInfo()!=null)throw new Exception();
            socket=new WebSocketFactory().setConnectionTimeout(9000).createSocket("ws://"+uri.getAuthority()+"/api/voice-call")
                    .addHeader("Origin","http://nchat-call.local").setPingInterval(12000).setMaxPayloadSize(10000000)
                    .addListener(new WebSocketAdapter(){
                        public void onConnected(WebSocket s,Map<String,List<String>> headers){
                            if(ended){s.disconnect();return;}
                            try{s.getSocket().setSoTimeout(50000);}catch(java.net.SocketException ignored){}
                            send(obj("op","open","role",role));
                        }
                        public void onConnectError(WebSocket s,WebSocketException ex){main.post(()->finishCall(failMessage));}
                        public void onDisconnected(WebSocket s,WebSocketFrame x,WebSocketFrame y,boolean remote){main.post(()->finishCall(failMessage));}
                        public void onBinaryMessage(WebSocket s,byte[] chunk){if(!ended)main.post(()->{if(!ended)audio.bytes(chunk);});}
                        public void onTextMessage(WebSocket s,String body){
                            try{JSONObject m=new JSONObject(body);main.post(()->{if(!ended)receive(m);});}catch(JSONException ignored){}
                        }
                    });
            socket.connectAsynchronously();
            main.postDelayed(()->{if(!connected)finishCall(failMessage);},13000);
        }catch(Exception e){finishCall("请先在聊天页连接电脑。");}
        return START_NOT_STICKY;
    }
    void update(){
        if(ended)return;
        String label=status.isEmpty()?(mic?(ready?"正在听你说":"准备麦克风…"):"已静音 · 可以打字"):status;
        CallActivity.sync(obj("connected",connected,"role",role,"mic",mic,"overlap",overlap,"muted",muted,
            "busy",waiting||audio.playing(),"talking",audio.playing(),"status",label,
            "lines",lines,"elapsed",since==0?0:SystemClock.elapsedRealtime()-since));
    }
    void row(String text,String kind){
        if(lines.length()>=45)lines.remove(0);
        lines.put(obj("text",text,"kind",kind));
    }
    void markCut(){JSONObject last=lines.optJSONObject(lines.length()-1);
        if(last!=null&&last.optString("kind").equals("reply"))try{last.put("cut",true);}catch(JSONException ignored){}}
    void receive(JSONObject m){
        String type=m.optString("type"),text=m.optString("text");
        switch(type){
            case "connected": connected=true;since=SystemClock.elapsedRealtime();status="";foreground();break;
            case "avatar": avatar=m.optString("src");CallActivity.avatar(avatar);return;
            case "micReady": if(mic&&!ready){ready=true;record();}break;
            case "micError": microphone(false);row(text,"system");break;
            case "hearing": if(mic)status="听到你了…";break;
            case "decoding": if(mic)status="正在识别…";break;
            case "unclear": status="";break;
            case "accepted": row(text,"self");waiting=true;status="正在想怎么回答";CallActivity.accepted(m.optInt("id"));break;
            case "rejected": row("未发送 · "+text,"system");status="";waiting=false;break;
            case "reply": row(text,"reply");waiting=false;status="准备声音…";break;
            case "begin": audio.begin(m);break;
            case "endPart": audio.endPart(m);return;
            case "stop": if(audio.playing())markCut();audio.remoteStop(m.optInt("id"));status="";break;
            case "status": waiting="正在想怎么回答".equals(text);status=waiting?text:"";break;
            case "error": row(text,"system");failMessage=text;status="";waiting=false;break;
        }
        update();
    }
    void input(String text,int id){
        if(!connected||ended||text.isEmpty()||text.length()>1200)return;
        if(audio.playing())audio.interrupt();
        send(obj("op","user","text",text,"id",id));
    }
    void microphone(boolean on){
        if(!connected||ended||mic==on)return;
        if(on&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)return;
        mic=on;ready=false;gen.incrementAndGet();
        try{foreground();}catch(RuntimeException e){mic=false;row("开启麦克风失败，请回到通话页面再试。","system");}
        send(obj("op","mic","on",mic,"overlap",overlap));
        if(!waiting&&!audio.playing())status="";
        update();
    }
    void change(String what){
        if(ended)return;
        if("cut".equals(what))audio.interrupt();
        if("mute".equals(what))microphone(false);
        if("volume".equals(what)){muted=!muted;audio.volume(muted);}
        if("overlap".equals(what)){overlap=!overlap;if(mic)send(obj("op","mic","on",true,"overlap",overlap));}
        update();
    }
    @SuppressLint("MissingPermission") private void record(){
        int run=gen.incrementAndGet();
        new Thread(()->{
            AudioRecord rec=null;AcousticEchoCanceler echo=null;NoiseSuppressor noise=null;
            try{
                int size=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
                rec=new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(size*2,8192));
                if(!mic||ended||run!=gen.get())return;
                try{
                    if(AcousticEchoCanceler.isAvailable()){echo=AcousticEchoCanceler.create(rec.getAudioSessionId());if(echo!=null)echo.setEnabled(true);}
                    if(NoiseSuppressor.isAvailable()){noise=NoiseSuppressor.create(rec.getAudioSessionId());if(noise!=null)noise.setEnabled(true);}
                }catch(Exception ignored){}
                rec.startRecording();
                if(rec.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new Exception();
                byte[] pcm=new byte[2048];
                while(mic&&!ended&&run==gen.get()){
                    int n=rec.read(pcm,0,pcm.length);
                    if(n<0)throw new Exception();
                    if(n>0&&mic&&!ended&&run==gen.get()&&(overlap||!audio.blocked())&&socket.isOpen())socket.sendBinary(Arrays.copyOf(pcm,n));
                }
            }catch(Exception ex){main.post(()->{if(run==gen.get()){row("无法录音，请检查麦克风。","system");microphone(false);}});}
            finally{
                if(echo!=null)echo.release();if(noise!=null)noise.release();
                if(rec!=null){try{rec.stop();}catch(Exception ignored){}rec.release();}
            }
        },"nchat-voice").start();
    }
    void finishCall(String reason){
        if(ended)return;
        ended=true;mic=false;gen.incrementAndGet();
        main.removeCallbacksAndMessages(null);
        if(audio.playing())audio.interrupt();
        audio.release();
        if(socket!=null){send(obj("op","hangup"));socket.disconnect();}
        if(lock!=null&&lock.isHeld())lock.release();
        if(active==this){active=null;CallActivity.finished(reason);}
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    @Override public void onTaskRemoved(Intent task){finishCall(null);}
    @Override public void onDestroy(){finishCall(null);super.onDestroy();}
}
