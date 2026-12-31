"""Regression check for the Android chat composer during a stalled, stoppable reply.

On an emulator with an empty composer and a test server holding a reply open:
  adb shell uiautomator dump /sdcard/stop.xml
  adb exec-out cat /sdcard/stop.xml | python3 scripts/check_chat_stop.py

Read the accessibility tree, not screen coordinates. Do not log conversation text.
"""
import sys
import xml.etree.ElementTree as ET


def stop_button(root):
    for button in root.iter("node"):
        if button.get("clickable") != "true" or button.get("enabled") != "true":
            continue
        if button.get("class") == "android.widget.ProgressBar":
            continue
        if any(node.get("content-desc") == "停止" for node in button.iter("node")):
            return button
    raise AssertionError("No accessible Stop button; check whether a progress bar covers the action")


if __name__ == "__main__":
    stop_button(ET.parse(sys.stdin.buffer).getroot())
