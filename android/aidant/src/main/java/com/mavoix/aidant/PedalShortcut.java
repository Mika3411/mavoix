package com.mavoix.aidant;

import java.util.HashSet;
import java.util.Set;

final class PedalShortcut {
  private final Set<Integer> held = new HashSet<>();
  private long lastPress = Long.MIN_VALUE;
  static boolean valid(int key) { return key >= 1 && key <= 24 && key != 12; }
  static int functionKey(int androidKeyCode) {
    // Android F1..F12: API 11; F13..F24: API 36. Do not guess device scan codes.
    int key = androidKeyCode >= 131 && androidKeyCode <= 142 ? androidKeyCode - 130 :
        androidKeyCode >= 326 && androidKeyCode <= 337 ? androidKeyCode - 313 : 0;
    return valid(key) ? key : 0;
  }
  static int nextAvailable(Set<Integer> reserved) {
    for (int key = 1; key <= 24; key++) if (valid(key) && !reserved.contains(key)) return key;
    return 0;
  }
  boolean down(int key, int repeat, long now) {
    if (!valid(key) || repeat != 0 || !held.add(key)) return false;
    if (lastPress != Long.MIN_VALUE && now - lastPress < 1000) return false;
    lastPress = now; return true;
  }
  boolean up(int key) { return held.remove(key); }
  void clear() { held.clear(); }
}
