package com.mavoix.aidant;

import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class PedalPairingClient {
  static final String ENDPOINT="https://kahpboskcxwzcrviqwix.supabase.co/functions/v1/pedal-pairing";
  private static final String ID="pedalPairingId", OWNER="pedalPairingOwner";
  interface Callback { void complete(String code, String message); }
  private final SharedPreferences prefs;
  private final Handler main=new Handler(Looper.getMainLooper());
  private final ExecutorService worker=Executors.newSingleThreadExecutor();
  private String lastSent="";
  private volatile boolean closed;
  PedalPairingClient(SharedPreferences prefs) { this.prefs=prefs; }
  boolean linked() { return !prefs.getString(OWNER,"").isEmpty(); }
  static JSONObject snapshot(SharedPreferences prefs) throws Exception {
    PatientProfileStore.Profile profile=PatientProfileStore.readOrCreate(prefs);
    JSONArray entries=new JSONArray(), reserved=new JSONArray();
    for (PatientProfileStore.AidantLink link:PatientProfileStore.readOrCreateAidantLinks(prefs)) {
      if(!PedalShortcut.valid(link.pedalKey)) continue;
      entries.put(new JSONObject().put("id",link.id).put("name",limit(link.name,80)).put("channel",link.channel).put("accessKey",link.accessKey).put("functionKey",link.pedalKey).put("enabled",true));
    }
    for(String item:prefs.getString("patientPedalReservedKeys","").split(",")) {
      try { int key=Integer.parseInt(item); if(PedalShortcut.valid(key)) reserved.put(key); } catch(NumberFormatException ignored) { }
    }
    return new JSONObject().put("profileId",profile.id).put("profileName",limit(profile.displayName(),80)).put("entries",entries).put("reservedKeys",reserved);
  }
  private static String limit(String text,int max) { return text.length()>max ? text.substring(0,max) : text; }
  private static String random(int size) {
    byte[] bytes=new byte[size]; new SecureRandom().nextBytes(bytes); StringBuilder result=new StringBuilder();
    for(byte b:bytes) result.append(String.format(java.util.Locale.ROOT,"%02x",b & 255)); return result.toString();
  }
  private JSONObject request(String action, JSONObject snapshot) throws Exception {
    JSONObject data=new JSONObject().put("action",action).put("id",prefs.getString(ID,"")).put("ownerToken",prefs.getString(OWNER,""));
    if(snapshot!=null) data.put("snapshot",snapshot);
    HttpURLConnection connection=(HttpURLConnection)new URL(ENDPOINT).openConnection();
    connection.setConnectTimeout(12000); connection.setReadTimeout(12000); connection.setInstanceFollowRedirects(false);
    connection.setRequestMethod("POST"); connection.setRequestProperty("Content-Type","application/json"); connection.setDoOutput(true);
    try {
      try(java.io.OutputStream output=connection.getOutputStream()) { output.write(data.toString().getBytes(StandardCharsets.UTF_8)); }
      int status=connection.getResponseCode();
      if(status==429) throw new Exception("Trop de tentatives. Réessaie dans dix minutes.");
      if(status!=200) throw new Exception("Liaison indisponible. Vérifie Internet et réessaie.");
      try(InputStream input=connection.getInputStream();ByteArrayOutputStream output=new ByteArrayOutputStream()) {
        byte[] buffer=new byte[2048]; int count;
        while((count=input.read(buffer))!=-1) { output.write(buffer,0,count); if(output.size()>32000) throw new Exception("Réponse invalide."); }
        return new JSONObject(output.toString("UTF-8"));
      }
    } finally { connection.disconnect(); }
  }
  private void publish(JSONObject snapshot) throws Exception {
    String serialized=snapshot.toString(); if(serialized.equals(lastSent)) return;
    request("publish",snapshot); lastSent=serialized;
  }
  void update(boolean createCode,Callback callback) {
    if(closed || (!createCode && !linked())) return;
    final JSONObject value;
    try { value=snapshot(prefs); } catch(Exception error) { callback.complete("","Les auxiliaires ne sont pas encore disponibles."); return; }
    worker.execute(()->{
      try {
        if(!linked()) {
          if(!createCode) return;
          if(!prefs.edit().putString(ID,random(16)).putString(OWNER,random(32)).commit()) throw new Exception("Impossible d'enregistrer la liaison sur ce téléphone.");
        }
        publish(value);
        String code="";
        if(createCode) {
          code=request("code",null).getString("code");
          if(!code.matches("[2-9A-HJ-NP-Z]{10}")) throw new Exception("Code indisponible.");
          code=code.substring(0,5)+"-"+code.substring(5);
        }
        deliver(callback,code,createCode ? "Saisis ce code dans le programmateur. Valable 10 minutes pour une seule liaison." : "Auxiliaires synchronisés.");
      } catch(Exception error) { deliver(callback,"","Synchronisation impossible. Vérifie Internet et réessaie."); }
    });
  }
  void revoke(Callback callback) {
    if(closed) return;
    worker.execute(()->{
      try {
        if(linked()) request("revoke",null);
        if(!prefs.edit().remove(ID).remove(OWNER).commit()) throw new Exception();
        lastSent=""; deliver(callback,"","Les programmateurs sont déconnectés.");
      } catch(Exception error) { deliver(callback,"","Déconnexion impossible. Vérifie Internet et réessaie."); }
    });
  }
  private void deliver(Callback callback,String code,String message) { main.post(()->{if(!closed) callback.complete(code,message);}); }
  void close() { closed=true; worker.shutdownNow(); main.removeCallbacksAndMessages(null); }
}

