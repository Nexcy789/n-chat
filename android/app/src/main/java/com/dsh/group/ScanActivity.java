package com.dsh.group;

import android.app.Activity;
import android.content.Intent;
import android.graphics.ImageFormat;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.common.HybridBinarizer;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Preview frames stay in memory, and only n-chat QR payloads are returned. */
@SuppressWarnings("deprecation")
public final class ScanActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {
    private Camera camera;
    private SurfaceHolder holder;
    private boolean active;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final AtomicBoolean reading=new AtomicBoolean();
    private long last;
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        FrameLayout box=new FrameLayout(this);box.setBackgroundColor(0xff0e111c);
        SurfaceView preview=new SurfaceView(this);preview.getHolder().addCallback(this);box.addView(preview);
        TextView label=new TextView(this);label.setText("将电脑上的二维码对准镜头\n返回可手动输入校验码");
        label.setTextColor(0xffffffff);label.setTextSize(17);label.setGravity(Gravity.CENTER);label.setPadding(16,44,16,56);
        label.setBackgroundColor(0xc0131626);
        box.addView(label,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));setContentView(box);
    }
    private void start(){
        if(!active||holder==null||camera!=null)return;
        try{
            camera=Camera.open();
            Camera.Parameters settings=camera.getParameters();
            settings.setPreviewFormat(ImageFormat.NV21);
            Camera.Size best=null;
            for(Camera.Size s:settings.getSupportedPreviewSizes())if(s.width<=1280&&s.height<=960&&(best==null||s.width>best.width))best=s;
            if(best!=null)settings.setPreviewSize(best.width,best.height);
            if(settings.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                settings.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(settings);
            camera.setPreviewDisplay(holder);camera.setDisplayOrientation(90);
            camera.setPreviewCallback(this);camera.startPreview();
        }catch(Exception e){stop();Toast.makeText(this,"相机不可用，请手动配对",Toast.LENGTH_SHORT).show();finish();}
    }
    private void stop(){
        Camera c=camera;camera=null;
        if(c!=null){try{c.setPreviewCallback(null);c.stopPreview();}catch(RuntimeException ignored){}c.release();}
    }
    @Override public void surfaceCreated(SurfaceHolder h){holder=h;start();}
    @Override public void surfaceChanged(SurfaceHolder h,int format,int w,int height){}
    @Override public void surfaceDestroyed(SurfaceHolder h){holder=null;stop();}
    @Override protected void onResume(){super.onResume();active=true;start();}
    @Override protected void onPause(){active=false;stop();super.onPause();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
    @Override public void onPreviewFrame(byte[] frame,Camera c){
        long now=android.os.SystemClock.elapsedRealtime();
        if(c!=camera||frame==null||now-last<190||reading.getAndSet(true))return;
        last=now;
        Camera.Size size=c.getParameters().getPreviewSize();
        byte[] image=java.util.Arrays.copyOf(frame,size.width*size.height);
        worker.execute(()->{
            try{
                PlanarYUVLuminanceSource y=new PlanarYUVLuminanceSource(image,size.width,size.height,0,0,size.width,size.height,false);
                String data=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(y))).getText();
                if(data.length()<150&&data.startsWith("NCHAT2|"))runOnUiThread(()->{
                    if(!isFinishing()&&active){setResult(RESULT_OK,new Intent().putExtra("data",data));finish();}
                });
            }catch(Exception ignored){}finally{reading.set(false);}
        });
    }
}
