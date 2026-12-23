package com.dsh.group;
import android.Manifest;
import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.*;
import android.util.Rational;
import android.view.View;
import android.webkit.*;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.lang.ref.WeakReference;
import java.util.*;

public final class CallActivity extends Activity {
    private static WeakReference<CallActivity> window=new WeakReference<>(null);
    private WebView page;
    private String role;
    private boolean light,visible,loaded,asking,grantAfterResume,pip,wasMic;
    static boolean shows(String id){CallService s=CallService.active;return s!=null&&s.connected&&("dm:"+s.role).equals(id);}
    static void sync(JSONObject state){
        CallActivity a=window.get();if(a==null)return;
        a.js("window.stateOfCall("+state+")");
        if(a.wasMic!=state.optBoolean("mic")){a.wasMic=state.optBoolean("mic");a.params();}
    }
    static void avatar(String data){
        CallActivity a=window.get();if(a!=null&&!data.isEmpty())a.js("window.showPortrait("+JSONObject.quote(data)+")");
    }
    static void accepted(int id){CallActivity a=window.get();if(a!=null)a.js("window.accepted("+id+")");}
    static void finished(String error){
        CallActivity a=window.get();if(a==null)return;
        if(error==null||!a.visible||a.isInPictureInPictureMode())a.finish();
        else a.js("window.dropped("+JSONObject.quote(error)+")");
    }
    void js(String s){if(page!=null&&loaded&&!isFinishing())page.evaluateJavascript(s,null);}
    @SuppressLint("SetJavaScriptEnabled") @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        CallService live=CallService.active;
        role=live==null?getIntent().getStringExtra("role"):live.role;
        if(role==null||!role.matches("role1|role2|role3")){finish();return;}
        light=getIntent().getBooleanExtra("light",false);
        int color=Color.parseColor(light?"#f5f6fb":"#101524");
        getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
        if(light)getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        window=new WeakReference<>(this);
        page=new WebView(this);page.setBackgroundColor(color);page.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings cfg=page.getSettings();cfg.setJavaScriptEnabled(true);cfg.setAllowFileAccess(false);cfg.setAllowContentAccess(false);
        page.addJavascriptInterface(new Bridge(),"CallControl");
        page.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri u=req.getUrl();String p=u.getPath();
                if("nchat-call.local".equals(u.getHost())&&("/index.html".equals(p)||"/call.css".equals(p)||"/call.js".equals(p))){
                    try{return new WebResourceResponse(p.endsWith("js")?"text/javascript":p.endsWith("css")?"text/css":"text/html","utf-8",getAssets().open("call"+p));}catch(Exception ignored){}
                }
                return new WebResourceResponse("text/plain","utf-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v,String url){loaded=true;refresh();}
        });
        setContentView(page);
        pip=getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        page.loadUrl("http://nchat-call.local/index.html?role="+role+"&scheme="+(light?"light":"dark"));
        if(live==null)start();
    }
    private void start(){
        try{startForegroundService(new Intent(this,CallService.class).putExtra("role",role).putExtra("light",light));}
        catch(RuntimeException e){Toast.makeText(this,"无法启动通话服务",Toast.LENGTH_SHORT).show();finish();}
    }
    void refresh(){
        CallService s=CallService.active;
        if(s!=null){avatar(s.avatar);s.update();params();}
        else if(loaded)js("window.dropped('通话未连接，可重新连接。')");
        js("window.setPip("+isInPictureInPictureMode()+")");
    }
    private PictureInPictureParams params(){
        if(!pip||isFinishing())return null;
        try{
            CallService s=CallService.active;
            PictureInPictureParams.Builder b=new PictureInPictureParams.Builder().setAspectRatio(new Rational(2,1));
            if(s!=null){
                ArrayList<RemoteAction> actions=new ArrayList<>();
                if(s.mic)actions.add(new RemoteAction(Icon.createWithResource(this,android.R.drawable.ic_lock_silent_mode),"静音","静音",s.action("mute")));
                actions.add(new RemoteAction(Icon.createWithResource(this,android.R.drawable.ic_menu_close_clear_cancel),"挂断","挂断",s.action("end")));
                b.setActions(actions);
            }
            PictureInPictureParams value=b.build();setPictureInPictureParams(value);return value;
        }catch(RuntimeException ignored){return null;}
    }
    private void collapse(boolean manual){
        if(asking||isInPictureInPictureMode()||isFinishing()||CallService.active==null)return;
        try{PictureInPictureParams p=params();if(p!=null&&enterPictureInPictureMode(p))return;}catch(RuntimeException ignored){}
        if(manual){Toast.makeText(this,"画中画不可用，点通知回到通话",Toast.LENGTH_SHORT).show();moveTaskToBack(true);}
    }
    @Override public void onUserLeaveHint(){super.onUserLeaveHint();collapse(false);}
    @Override public void onPictureInPictureModeChanged(boolean yes,Configuration c){super.onPictureInPictureModeChanged(yes,c);js("window.setPip("+yes+")");}
    @Override protected void onResume(){super.onResume();visible=true;refresh();if(grantAfterResume){grantAfterResume=false;enableMic();}}
    @Override protected void onPause(){visible=false;super.onPause();}
    @Override public void onBackPressed(){if(CallService.active!=null)collapse(true);else finish();}
    private void enableMic(){
        CallService s=CallService.active;
        if(!visible||s==null||isInPictureInPictureMode()||isFinishing())return;
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)s.microphone(true);
        else if(!asking){asking=true;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},723);}
    }
    @Override public void onRequestPermissionsResult(int req,String[] p,int[] result){
        super.onRequestPermissionsResult(req,p,result);if(req!=723)return;asking=false;
        if(result.length>0&&result[0]==PackageManager.PERMISSION_GRANTED){if(visible)enableMic();else grantAfterResume=true;}
        else Toast.makeText(this,"麦克风未授权，仍可打字",Toast.LENGTH_SHORT).show();
    }
    @Override protected void onDestroy(){
        if(window.get()==this){
            window.clear();
            if(isFinishing()&&CallService.active!=null)CallService.active.finishCall(null);
        }
        if(page!=null){page.removeJavascriptInterface("CallControl");page.destroy();page=null;}
        super.onDestroy();
    }
    private class Bridge{
        @JavascriptInterface public void cmd(String key){runOnUiThread(()->{
            if(isFinishing())return;
            CallService s=CallService.active;
            if("end".equals(key)){if(s!=null)s.finishCall(null);else finish();return;}
            if("mini".equals(key)){collapse(true);return;}
            if(!visible)return;
            if("retry".equals(key)&&s==null){start();return;}
            if(s==null)return;
            if("mic".equals(key))enableMic();else s.change(key);
        });}
        @JavascriptInterface public void say(String text,int id){runOnUiThread(()->{
            CallService s=CallService.active;
            if(visible&&s!=null&&text!=null)s.input(text.trim(),id);
        });}
    }
}
