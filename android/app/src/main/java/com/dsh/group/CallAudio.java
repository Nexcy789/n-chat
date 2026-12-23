package com.dsh.group;

import android.media.*;
import android.os.SystemClock;
import java.util.*;
import java.nio.*;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Keep the playback clock independent of the WebView and its screen lifecycle. */
final class CallAudio {
    interface Listener { void report(String action,int id,int count,boolean mid); }
    private final Listener listener;
    private final ScheduledExecutorService pump=Executors.newSingleThreadScheduledExecutor();
    private final ArrayDeque<ByteBuffer> queue=new ArrayDeque<>();
    private final ArrayList<Integer> ends=new ArrayList<>();
    private AudioTrack track;
    private int id,parts,frames,written,complete;
    private boolean started,mid,muted;
    private volatile boolean busy;
    private volatile long quietUntil;
    CallAudio(Listener l){listener=l;pump.scheduleWithFixedDelay(this::tick,10,16,TimeUnit.MILLISECONDS);}
    boolean blocked(){return busy||SystemClock.elapsedRealtime()<quietUntil;}
    synchronized boolean playing(){return busy;}
    synchronized void volume(boolean quiet){muted=quiet;if(track!=null)track.setVolume(quiet?0:1);}
    synchronized void begin(JSONObject o){
        clear();id=o.optInt("id");parts=o.optInt("parts");
        frames=written=complete=0;mid=started=false;busy=true;
        try{
            int buffer=Math.max(24000,AudioTrack.getMinBufferSize(24000,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT)*2);
            track=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(24000).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setBufferSizeInBytes(buffer)
                .setTransferMode(AudioTrack.MODE_STREAM).build();
            track.setVolume(muted?0:1);
        }catch(Exception e){fail();}
    }
    synchronized void bytes(byte[] raw){
        if(!busy||raw.length<=8||(raw.length&1)!=0)return;
        ByteBuffer data=ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
        if(data.getInt()!=id||data.getInt()!=ends.size())return;
        frames+=data.remaining()/2;
        if(frames-written>24000*120){fail();return;}
        queue.add(data);
    }
    synchronized void endPart(JSONObject m){
        if(busy&&id==m.optInt("id")&&m.optInt("i")==ends.size())ends.add(frames);
    }
    private synchronized void tick(){
        if(!busy)return;
        try{
            while(!queue.isEmpty()){
                ByteBuffer b=queue.peek();
                int n=track.write(b,b.remaining(),AudioTrack.WRITE_NON_BLOCKING);
                if(n<0){fail();return;}
                written+=n/2;
                if(b.hasRemaining())break;queue.remove();
            }
            if(!started&&(written>=4320||(!ends.isEmpty()&&written>0))){track.play();started=true;}
            if(!started)return;
            int head=track.getPlaybackHeadPosition();
            while(complete<ends.size()&&head>=ends.get(complete)){
                complete++;mid=false;listener.report("part",id,complete,false);
            }
            if(complete==parts){clear();listener.report("done",id,complete,false);return;}
            if(!mid&&head>(complete==0?0:ends.get(complete-1))){mid=true;listener.report("playing",id,complete,true);}
        }catch(Exception e){fail();}
    }
    synchronized void interrupt(){
        if(!busy){listener.report("interrupt",0,0,false);return;}
        tick();if(!busy)return;
        clear();listener.report("stopped",id,complete,mid);
    }
    synchronized void remoteStop(int key){if(id==key)clear();}
    private void fail(){clear();listener.report("audioError",id,complete,mid);}
    synchronized void clear(){
        if(busy)quietUntil=SystemClock.elapsedRealtime()+280;
        busy=false;queue.clear();ends.clear();
        if(track!=null){
            try{track.pause();track.flush();}catch(Exception ignored){}
            track.release();track=null;
        }
    }
    void release(){clear();pump.shutdownNow();}
}
