package com.mavoix.aidant;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;
import java.util.ArrayList;
import static org.junit.Assert.*;

public class PatientPedalStoreTest {
  private SharedPreferences prefs(final Map<String,Object> values) {
    return (SharedPreferences) Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{SharedPreferences.class}, (proxy, method, args) -> {
      if (method.getName().equals("getString")) return values.containsKey(args[0]) ? values.get(args[0]) : args[1];
      if (method.getName().equals("edit")) return Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{SharedPreferences.Editor.class}, (editor, op, arguments) -> {
        if (op.getName().equals("putString")) { values.put((String)arguments[0],arguments[1]); return editor; }
        if (op.getName().equals("apply")) return null;
        if (op.getName().equals("commit")) return true;
        throw new AssertionError(op.getName());
      });
      throw new AssertionError(method.getName());
    });
  }
  private JSONObject entry(String id) throws Exception {
    return new JSONObject().put("id",id).put("name",id).put("channel","test-channel-"+id).put("accessKey","abcdefghijklmnopqrstuv");
  }
  @Test public void migratesPersistsAndResolvesSpecificRecipients() throws Exception {
    Map<String,Object> data = new HashMap<>();
    data.put(AlertContract.KEY_PATIENT_AIDANT_LINKS,new JSONArray().put(entry("A")).put(entry("B")).toString());
    SharedPreferences preferences = prefs(data);
    ArrayList<PatientProfileStore.AidantLink> links = PatientProfileStore.readOrCreateAidantLinks(preferences);
    assertEquals(1,links.get(0).pedalKey); assertEquals(2,links.get(1).pedalKey);
    PatientProfileStore.selectAidant(preferences,"A");
    assertEquals("B",PatientProfileStore.aidantForPedal(preferences,2).id);
    assertEquals("A",PatientProfileStore.selectedAidantLink(preferences).id);
    PatientProfileStore.renameAidant(preferences,"B","Bob");
    assertEquals(2,PatientProfileStore.aidantForPedal(prefs(data),2).pedalKey);
    assertEquals("Bob",PatientProfileStore.aidantForPedal(prefs(data),2).name);
    PatientProfileStore.Profile profile = PatientProfileStore.profileForAidant(preferences,PatientProfileStore.aidantForPedal(preferences,2));
    assertTrue(PatientProfileStore.buildAlertLink(profile).endsWith("&pedalKey=2"));
    assertTrue(PatientProfileStore.buildAppLink(profile).endsWith("&pedalKey=2"));
    assertEquals("test-channel-B",profile.channel);
  }
  @Test public void deletionDoesNotRenumberOrRecycleAndAmbiguityFailsClosed() throws Exception {
    Map<String,Object> data = new HashMap<>();
    data.put(AlertContract.KEY_PATIENT_AIDANT_LINKS,new JSONArray().put(entry("A")).put(entry("B")).toString());
    SharedPreferences preferences = prefs(data);
    PatientProfileStore.readOrCreateAidantLinks(preferences);
    PatientProfileStore.deleteAidant(preferences,"A");
    assertNull(PatientProfileStore.aidantForPedal(preferences,1));
    assertEquals("B",PatientProfileStore.aidantForPedal(preferences,2).id);
    JSONArray saved = new JSONArray((String)data.get(AlertContract.KEY_PATIENT_AIDANT_LINKS));
    saved.put(entry("C")); data.put(AlertContract.KEY_PATIENT_AIDANT_LINKS,saved.toString());
    assertEquals("C",PatientProfileStore.aidantForPedal(prefs(data),3).id);
    saved = new JSONArray((String)data.get(AlertContract.KEY_PATIENT_AIDANT_LINKS));
    saved.getJSONObject(1).put("pedalKey",2); data.put(AlertContract.KEY_PATIENT_AIDANT_LINKS,saved.toString());
    assertNull(PatientProfileStore.aidantForPedal(preferences,2));
    assertNull(PatientProfileStore.aidantForPedal(preferences,12));
  }
  @Test public void pairingSnapshotRetainsNamesKeysAndDeletedReservations() throws Exception {
    Map<String,Object> data = new HashMap<>();
    data.put(AlertContract.KEY_PATIENT_AIDANT_LINKS,new JSONArray().put(entry("A")).put(entry("B")).toString());
    SharedPreferences preferences=prefs(data);
    PatientProfileStore.readOrCreateAidantLinks(preferences);
    PatientProfileStore.deleteAidant(preferences,"A");
    PatientProfileStore.renameAidant(preferences,"B","Bob");
    JSONObject snapshot=PedalPairingClient.snapshot(preferences);
    assertEquals(1,snapshot.getJSONArray("entries").length());
    assertEquals("Bob",snapshot.getJSONArray("entries").getJSONObject(0).getString("name"));
    assertEquals(2,snapshot.getJSONArray("entries").getJSONObject(0).getInt("functionKey"));
    assertEquals(2,snapshot.getJSONArray("reservedKeys").length());
    assertEquals(PedalPairingClient.snapshot(preferences).getString("profileId"),snapshot.getString("profileId"));
  }
}
