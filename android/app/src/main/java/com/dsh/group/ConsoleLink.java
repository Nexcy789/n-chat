package com.dsh.group;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.*;
import org.json.JSONObject;

/** No keys, URLs, server results or service actions cross into WebView. */
final class ConsoleLink {
    private static final String ALIAS="nchat.console.v1";
    private static final String PREFS="console_v1";
    final String endpoint;
    private final String bearer;
    private volatile String pin;
    static final class Result {
        final int status;
        final JSONObject data;
        Result(int status, JSONObject data){this.status=status; this.data=data;}
    }
    static String cleanPin(String s) {
        return s.replaceAll("[\\s-]","").toLowerCase(Locale.ROOT);
    }
    static boolean allowed(String address) {
        if(!address.matches("[0-9.]+:[0-9]{1,5}"))return false;
        String[] parts=address.split(":");
        int port=Integer.parseInt(parts[1]);
        if(port<1024||port>65535)return false;
        String[] octets=parts[0].split("\\.",-1);
        if(octets.length!=4)return false;
        for(String s:octets)if(!s.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(s)>255)return false;
        int a=Integer.parseInt(octets[0]),b=Integer.parseInt(octets[1]);
        return a==10||(a==192&&b==168)||(a==172&&b>=16&&b<=31)||(a==100&&b>=64&&b<=127);
    }
    ConsoleLink(String address,String trust,String secret) {
        endpoint=address.trim();pin=cleanPin(trust);
        if(!allowed(endpoint)||!pin.matches("[0-9a-f]{16}|[0-9a-f]{64}"))throw new IllegalArgumentException();
        if(secret==null){byte[] random=new byte[32];new SecureRandom().nextBytes(random);bearer=hex(random);}
        else if(!secret.matches("[0-9a-f]{64}"))throw new IllegalArgumentException();
        else bearer=secret;
    }
    private static String hex(byte[] src){
        final String digits="0123456789abcdef";
        StringBuilder buffer=new StringBuilder(src.length*2);
        for(byte value:src)buffer.append(digits.charAt((value&255)>>>4)).append(digits.charAt(value&15));
        return buffer.toString();
    }
    private static SecretKey key(boolean create)throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(!store.containsAlias(ALIAS)){
            if(!create)throw new KeyStoreException();
            KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            return generator.generateKey();
        }
        return (SecretKey)store.getKey(ALIAS,null);
    }
    void save(Context ctx)throws Exception{
        if(pin.length()!=64)throw new KeyStoreException();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key(true));
        byte[] sealed=cipher.doFinal((endpoint+"\n"+pin+"\n"+bearer).getBytes(StandardCharsets.UTF_8));
        if(!ctx.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit()
            .putString("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP))
            .putString("blob",Base64.encodeToString(sealed,Base64.NO_WRAP)).commit())throw new IOException();
    }
    static ConsoleLink load(Context ctx)throws Exception{
        SharedPreferences p=ctx.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
        if(!p.contains("blob"))return null;
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(p.getString("iv",""),Base64.DEFAULT)));
        String[] a=new String(cipher.doFinal(Base64.decode(p.getString("blob",""),Base64.DEFAULT)),StandardCharsets.UTF_8).split("\n");
        if(a.length!=3||a[1].length()!=64)throw new KeyStoreException();
        return new ConsoleLink(a[0],a[1],a[2]);
    }
    static void clear(Context ctx){
        ctx.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit().clear().commit();
    }
    private void verify(X509Certificate[] chain)throws CertificateException{
        if(chain==null||chain.length!=1)throw new CertificateException();
        try{
            X509Certificate cert=chain[0];
            cert.checkValidity();
            if(cert.getBasicConstraints()!=-1||!cert.getSubjectX500Principal().getName().equals("CN=nchat-console.local"))throw new CertificateException();
            cert.verify(cert.getPublicKey());
            String actual=hex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
            if(!actual.startsWith(pin))throw new CertificateException();
            pin=actual; // expand the manually compared ID before any request is sent
        }catch(GeneralSecurityException bad){throw new CertificateException("Unexpected console identity",bad);}
    }
    Result post(String path,JSONObject args)throws Exception{
        if(!path.matches("pair|status|action|result|forget"))throw new IllegalArgumentException();
        if(!path.equals("pair")&&pin.length()!=64)throw new CertificateException();
        SSLContext ssl=SSLContext.getInstance("TLS");
        ssl.init(null,new TrustManager[]{new X509TrustManager(){
            @Override public void checkClientTrusted(X509Certificate[] chain,String alg)throws CertificateException{throw new CertificateException();}
            @Override public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            @Override public void checkServerTrusted(X509Certificate[] chain,String alg)throws CertificateException{verify(chain);}
        }},null);
        URL url=new URL("https://"+endpoint+"/v1/"+path);
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(ssl.getSocketFactory());
            c.setHostnameVerifier((host,session)->{
                try{
                    if(!host.equals(url.getHost())||pin.length()!=64)return false;
                    verify(new X509Certificate[]{(X509Certificate)session.getPeerCertificates()[0]});
                    return true;
                }catch(Exception bad){return false;}
            });
            c.setConnectTimeout(4500);c.setReadTimeout(13000);c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");
            c.setRequestProperty("Authorization","Bearer "+bearer);
            byte[] bytes=args.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status!=200&&status!=202)return new Result(status,new JSONObject());
            ByteArrayOutputStream body=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()){
                byte[] buf=new byte[4096];int n;
                while((n=in.read(buf))!=-1){if(body.size()+n>32768)throw new IOException();body.write(buf,0,n);}
            }
            return new Result(status,new JSONObject(body.toString("UTF-8")));
        }finally{c.disconnect();}
    }
}
