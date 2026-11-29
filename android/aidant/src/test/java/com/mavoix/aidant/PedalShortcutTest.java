package com.mavoix.aidant;
import org.junit.Test;
import java.util.HashSet;
import java.util.Arrays;
import static org.junit.Assert.*;

public class PedalShortcutTest {
  @Test public void mapsAndroidKeysWithoutGuessingScanCodes() {
    assertEquals(1, PedalShortcut.functionKey(131)); assertEquals(2, PedalShortcut.functionKey(132));
    assertEquals(11, PedalShortcut.functionKey(141)); assertEquals(0, PedalShortcut.functionKey(142));
    assertEquals(13, PedalShortcut.functionKey(326)); assertEquals(24, PedalShortcut.functionKey(337));
    assertEquals(0, PedalShortcut.functionKey(0)); assertEquals(0, PedalShortcut.functionKey(183));
  }
  @Test public void preventsHeldAndBouncingInputsButAcceptsLaterPress() {
    PedalShortcut input = new PedalShortcut();
    assertTrue(input.down(1,0,0)); assertFalse(input.down(1,1,5000)); assertFalse(input.down(1,0,5000));
    assertTrue(input.up(1)); assertTrue(input.down(1,0,5000)); input.up(1);
    assertFalse(input.down(1,0,5100)); input.up(1); assertTrue(input.down(2,0,7000));
  }
  @Test public void neverReusesRemovedSlotsOrTheReservedWindowsKey() {
    HashSet<Integer> used = new HashSet<>(Arrays.asList(1,2,3,4,5,6,7,8,9,10,11));
    assertEquals(13, PedalShortcut.nextAvailable(used));
    for (int key=13;key<=24;key++) used.add(key);
    assertEquals(0, PedalShortcut.nextAvailable(used));
  }
}
