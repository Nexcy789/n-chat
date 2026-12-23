package com.dsh.group;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.net.URL;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.SSLException;
import org.json.*;

public final class ConsoleActivity extends Activity {
    private static final int BG=0xff0e111c,PANEL=0xff191e30,INK=0xfff0f3ff,DIM=0xffa3adca,ACCENT=0xffaab4ff,MINT=0xff72e5c8,YELLOW=0xffffc58f,BLUE=0xff565dcd;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private LinearLayout body;
    private ScrollView scroll;
    private EditText address,code;
    private ConsoleLink link;
    private boolean paired,busy,active;
    private int epoch=0;
    private long expires;
    private String ticket="",notice="",savedNumber="";
    private JSONObject latest;
    private final Runnable poll=()->{if(active&&!busy&&link!=null)query();};
    private int px(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    private GradientDrawable round(int color,int radius){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(px(radius));return d;
    }
    private LinearLayout block(LinearLayout p,boolean horizontal,int pad,int top,int background){
        LinearLayout v=new LinearLayout(this);v.setOrientation(horizontal?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        v.setGravity(horizontal?Gravity.CENTER_VERTICAL:Gravity.START);
        if(background!=0)v.setBackground(round(background,18));
        v.setPadding(px(pad),px(pad),px(pad),px(pad));
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=px(top);p.addView(v,lp);return v;
    }
    private TextView text(LinearLayout p,String s,int size,int color,boolean bold,int top){
        TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setIncludeFontPadding(false);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(px(3),1);t.setPadding(0,px(top),0,0);p.addView(t,new LinearLayout.LayoutParams(-2,-2));return t;
    }
    private void expand(View v){LinearLayout.LayoutParams lp=(LinearLayout.LayoutParams)v.getLayoutParams();lp.weight=1;lp.width=0;v.setLayoutParams(lp);}
    private TextView button(LinearLayout p,String s,boolean primary,Runnable click){
        TextView b=text(p,s,14,primary?INK:ACCENT,true,0);
        b.setGravity(Gravity.CENTER);b.setPadding(px(14),0,px(14),0);b.setBackground(round(primary?BLUE:0xff272e47,13));
        LinearLayout.LayoutParams lp=(LinearLayout.LayoutParams)b.getLayoutParams();
        lp.height=px(46);
        if(p.getOrientation()==LinearLayout.VERTICAL){lp.width=-1;lp.topMargin=px(12);}
        else if(p.getChildCount()>1)lp.leftMargin=px(8);
        b.setLayoutParams(lp);b.setFocusable(true);b.setOnClickListener(v->click.run());return b;
    }
    private EditText field(LinearLayout p,String hint,String value){
        EditText e=new EditText(this);e.setHint(hint);e.setText(value);e.setTextColor(INK);e.setHintTextColor(0xff7682a2);e.setTextSize(16);
        e.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        e.setSingleLine();e.setBackground(round(BG,11));e.setPadding(px(12),0,px(12),0);
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,px(50));lp.topMargin=px(9);p.addView(e,lp);return e;
    }
    private void prompt(String title,String detail,String yes,Runnable task){
        new AlertDialog.Builder(this).setTitle(title).setMessage(detail).setNegativeButton("取消",null).setPositiveButton(yes,(d,w)->task.run()).show();
    }
    private void tip(String msg){Toast.makeText(this,msg,Toast.LENGTH_SHORT).show();}
    @Override public void onCreate(Bundle b){
        super.onCreate(b);getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(BG);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout shell=new LinearLayout(this);shell.setBackgroundColor(BG);shell.setOrientation(LinearLayout.VERTICAL);
        LinearLayout bar=block(shell,true,16,0,0);
        TextView back=button(bar,"‹  聊天",false,this::finish);
        back.setBackground(null);back.setPadding(0,0,px(10),0);
        TextView label=text(bar,"控制台",19,INK,true,0);label.setGravity(Gravity.CENTER);expand(label);
        TextView btn=button(bar,"刷新",false,()->{if(link!=null&&!busy)query();else if(busy)tip("正在连接…");else tip("请先配对电脑");});
        btn.setBackground(null);btn.setPadding(px(12),0,0,0);
        scroll=new ScrollView(this);scroll.setFillViewport(true);
        body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);body.setPadding(px(18),0,px(18),px(40));
        scroll.addView(body);shell.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));setContentView(shell);
        try{link=ConsoleLink.load(this);paired=link!=null;}catch(Exception e){notice="手机上的配对资料无法读取，请重新配对。";}
        if(paired)waiting("正在连接电脑…");else form("","");
    }
    @Override protected void onResume(){
        super.onResume();active=true;
        if(link!=null&&!busy)query();
    }
    @Override protected void onPause(){active=false;ui.removeCallbacks(poll);super.onPause();}
    @Override protected void onDestroy(){epoch++;ui.removeCallbacksAndMessages(null);worker.shutdownNow();super.onDestroy();}
    private void later(int ms){ui.removeCallbacks(poll);if(active)ui.postDelayed(poll,ms);}
    private void intro(String title,String sub){
        LinearLayout hero=block(body,false,20,0,0xff272d51);
        LinearLayout main=block(hero,true,0,0,0);
        ImageView img=new ImageView(this);img.setImageResource(R.mipmap.ic_launcher);
        main.addView(img,new LinearLayout.LayoutParams(px(48),px(48)));
        TextView head=text(main,title,20,INK,true,0);head.setPadding(px(14),0,0,0);expand(head);
        text(hero,sub,14,0xffc7cdee,false,14);
    }
    private String guess(){
        try{
            String host=new URL(getSharedPreferences("nchat",MODE_PRIVATE).getString("server","")).getHost();
            if(ConsoleLink.allowed(host+":4243"))return host+":4243";
        }catch(Exception ignored){}
        return "";
    }
    private void form(String addr,String pin){
        body.removeAllViews();scroll.scrollTo(0,0);
        intro("连接你的电脑","电脑端打开「手机」→ 开启连接 → 配对新手机");
        if(!notice.isEmpty())text(body,notice,14,YELLOW,false,15);
        button(body,"扫码配对",true,this::scan);
        LinearLayout card=block(body,false,17,18,PANEL);
        text(card,"手动配对",17,INK,true,0);
        text(card,"主机地址",13,DIM,false,15);
        address=field(card,"电脑显示的地址和端口",addr.isEmpty()?guess():addr);
        text(card,"主机校验码",13,DIM,false,14);
        code=field(card,"输入电脑显示的 16 位校验码",pin);
        button(card,"发送配对请求",false,()->enroll(address.getText().toString(),code.getText().toString()));
        text(body,"首次配对只可查看服务状态。聊天连接和聊天记录不会随配对更改。",13,DIM,false,17);
    }
    private void scan(){
        if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.CAMERA},16);return;
        }
        startActivityForResult(new Intent(this,ScanActivity.class),17);
    }
    @Override public void onRequestPermissionsResult(int request,String[] perms,int[] results){
        super.onRequestPermissionsResult(request,perms,results);
        if(request==16&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)scan();
        else tip("未开启相机，可手动配对。");
    }
    @Override protected void onActivityResult(int req,int result,Intent data){
        super.onActivityResult(req,result,data);
        if(req!=17||result!=RESULT_OK||data==null)return;
        String[] parts=data.getStringExtra("data").split("\\|");
        if(parts.length!=3||!parts[0].equals("NCHAT2")||!ConsoleLink.allowed(parts[1])||!parts[2].matches("[0-9a-f]{64}")){tip("请扫描电脑端的配对二维码");return;}
        prompt("连接这台电脑？",parts[1]+"\n仅连接你信任的主机。","连接",()->enroll(parts[1],parts[2]));
    }
    private void enroll(String addr,String trust){
        try{link=new ConsoleLink(addr,trust,null);}
        catch(Exception bad){tip("请核对主机地址和校验码");return;}
        epoch++;paired=false;expires=SystemClock.elapsedRealtime()+120000;notice="";savedNumber="";
        waiting("正在核对主机身份…");send("pair",new JSONObject(),Build.MODEL);
    }
    private void reset(String info){
        epoch++;ui.removeCallbacks(poll);busy=false;String old=link==null?"":link.endpoint;
        link=null;paired=false;ticket="";latest=null;notice=info;ConsoleLink.clear(this);form(old,"");
    }
    private void waiting(String message){
        body.removeAllViews();intro("手机配对",message);
        if(!savedNumber.isEmpty()){
            String label=savedNumber.substring(0,3)+"  "+savedNumber.substring(3);
            TextView n=text(body,label,40,MINT,true,36);n.setLetterSpacing(.08f);
            text(body,"请在电脑上确认两边的数字一致。",15,INK,false,12);
        }
        if(!paired)button(body,"取消",false,()->reset(""));
    }
    private void query(){
        if(!ticket.isEmpty()){
            try{send("result",new JSONObject().put("ticket",ticket),null);}catch(Exception ignored){}
        }else send("status",new JSONObject(),null);
    }
    private void send(String method,JSONObject args,String name){
        if(busy||link==null||isFinishing())return;
        ui.removeCallbacks(poll);busy=true;
        int version=epoch;ConsoleLink target=link;
        worker.execute(()->{
            try{
                if(name!=null)args.put("name",name);
                ConsoleLink.Result r=target.post(method,args);
                ui.post(()->{if(version==epoch&&!isFinishing()){busy=false;response(method,r);}});
            }catch(Exception ex){
                boolean identity=ex instanceof SSLException||ex instanceof java.security.cert.CertificateException;
                ui.post(()->{if(version==epoch&&!isFinishing()){busy=false;failure(identity?"无法核对电脑身份。请检查校验码、主机地址和日期。":"连接失败。请检查电脑端是否已开启手机连接，以及两端网络是否互通。");}});
            }
        });
    }
    private void failure(String why){
        if(!paired){reset(why);return;}
        body.removeAllViews();intro("暂时连不上电脑",why);
        if(!ticket.isEmpty())text(body,"操作结果尚未确认，恢复连接后只查询结果，不会重复执行。",14,YELLOW,false,16);
        button(body,"重新连接",true,this::query);
        button(body,"在本机清除配对",false,()->prompt("清除手机配对？","手机将丢弃凭据。电脑离线时，请稍后也在电脑端移除此设备。","清除",()->reset("已清除手机上的配对资料。")));
        later(12000);
    }
    private void response(String method,ConsoleLink.Result r){
        if(method.equals("forget")&&(r.status==200||r.status==403)){reset("已解除配对。");return;}
        if(r.status==202&&!paired){
            savedNumber=r.data.optString("number");
            if(!savedNumber.matches("[0-9]{6}")||SystemClock.elapsedRealtime()>=expires){reset("配对已超时，请重新申请。");return;}
            waiting("等待电脑确认");later(2000);return;
        }
        if(r.status!=200&&r.status!=202){
            if(!paired){reset(r.status==409?"另一台手机正在配对，请稍后再试。":r.status==429?"操作频繁，请稍后再试。":"配对窗口已关闭或请求被拒绝。请在电脑上重新发起。");return;}
            if(method.equals("action")||method.equals("result")){ticket="";notice="操作没有通过，请核实权限与最新状态。";later(800);return;}
            if(r.status==403||r.status==401){reset("电脑已取消授权，请重新配对。");return;}
            failure("状态暂时不可用，将自动重试。");return;
        }
        if(method.equals("action")||method.equals("result")){
            String status=r.data.optString("progress");
            if(status.equals("pending")){later(2200);return;}
            notice=status.equals("ok")?"已确认服务状态。":r.data.optString("reason","未能确认操作结果。");
            ticket="";later(180);return;
        }
        if(!r.data.has("rows")){failure("电脑返回的状态不完整。");return;}
        if(!paired){
            try{link.save(this);paired=true;notice="配对完成。";}
            catch(Exception bad){reset("无法保存配对凭据，请在电脑移除本次配对后重试。");return;}
        }
        if(latest!=null&&latest.optBoolean("control")!=r.data.optBoolean("control")){
            notice=r.data.optBoolean("control")?"电脑已允许管理语音和绘图。":"电脑已将本机改为只读。";
        }
        latest=r.data;render();later(7500);
    }
    private String verb(String op){
        return op.equals("stop")?"停止":op.equals("restart")?"重启":"启动";
    }
    private void act(String id,String name,String op){
        if(!ticket.isEmpty()||busy){tip("正在处理，请稍候");return;}
        if(!(id.equals("voice")||id.equals("paint"))||!op.matches("start|stop|restart"))return;
        prompt("确认"+verb(op)+name+"？",op.equals("start")?"将在电脑上启动服务。":"进行中的语音或绘图任务可能中断，聊天核心不受影响。","确认",()->{
            if(busy||!ticket.isEmpty()||!paired){tip("请等待状态刷新后重试");return;}
            try{
                ticket=UUID.randomUUID().toString().replace("-","").substring(0,24);
                notice="正在"+verb(op)+name+"，等待电脑确认…";
                render();
                send("action",new JSONObject().put("id",id).put("op",op).put("ticket",ticket),null);
            }catch(Exception bad){ticket="";failure("请求未发出。");}
        });
    }
    private String time(long at){return new java.text.SimpleDateFormat("HH:mm:ss",Locale.CHINA).format(new Date(at));}
    private void render(){
        int y=scroll.getScrollY();body.removeAllViews();
        boolean control=latest.optBoolean("control");
        intro("电脑已连接",link.endpoint+"   ·   "+(control?"有限控制":"只读访问")+"   ·   "+time(latest.optLong("sampled"))+" 更新");
        if(!notice.isEmpty())text(body,notice,14,MINT,false,14);
        text(body,"服务状态",18,INK,true,22);
        JSONArray rows=latest.optJSONArray("rows");
        for(int i=0;rows!=null&&i<rows.length();i++){
            JSONObject r=rows.optJSONObject(i);if(r==null)continue;
            String id=r.optString("id"),name=r.optString("name"),s=r.optString("status");
            boolean running=s.equals("up");
            String state=running?"运行中":s.equals("off")?"未启动":s.equals("partial")?"未就绪":s.equals("conflict")?"端口冲突":"检测失败";
            boolean job=!r.isNull("job");
            if(job)state="正在"+verb(r.optString("job"));
            LinearLayout card=block(body,false,17,12,PANEL),title=block(card,true,0,0,0);
            expand(text(title,name,16,INK,true,0));
            text(title,"●  "+state,13,job?YELLOW:running?MINT:s.equals("off")?DIM:YELLOW,true,0);
            long minutes=r.optLong("uptime")/60;
            String up=minutes<1?"不足 1 分钟":minutes<60?minutes+" 分钟":minutes/60+" 时 "+minutes%60+" 分";
            String hint=r.optBoolean("external")?"外部启动，仅查看":id.equals("core")?"聊天与会话":"电脑端管理";
            if(r.optLong("uptime")>0)hint+="   ·   "+up;
            text(card,hint,13,DIM,false,6);
            JSONArray ops=r.optJSONArray("ops");
            if(control&&!job&&ticket.isEmpty()&&ops!=null&&ops.length()>0){
                LinearLayout row=block(card,true,0,14,0);
                for(int j=0;j<ops.length();j++){
                    String op=ops.optString(j);
                    expand(button(row,verb(op),op.equals("start"),()->act(id,name,op)));
                }
            }
        }
        JSONArray events=latest.optJSONArray("events");
        if(events!=null&&events.length()>0){
            text(body,"近期提醒",16,INK,true,22);
            for(int i=0;i<events.length();i++){
                JSONObject event=events.optJSONObject(i);
                if(event!=null)text(body,time(event.optLong("at"))+"　"+event.optString("name")+" · "+event.optString("reason"),13,DIM,false,8);
            }
        }
        if(!control)text(body,"如需启停语音和绘图，请在电脑端的「手机」中单独授权。",13,DIM,false,18);
        if(ticket.isEmpty())button(body,"解除配对",false,()->prompt("解除配对？","电脑会撤销这台手机的控制台权限，聊天记录不变。","解除",()->send("forget",new JSONObject(),null)));
        if(ticket.isEmpty()&&active)notice="";
        scroll.post(()->scroll.scrollTo(0,y));
    }
}
