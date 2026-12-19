# Android 4.2.1 GPS and notification reliability

The release retains the existing catch/trip/route storage schema, package ID, signing pipeline and manual recording opt-in. It does not request background location permission or automatically restart after a stop or force-stop.

## Automated regression in Android CI (API 35)

- Build and register the actual native FishingRoute bridge and service; verify debug and signed release version.
- Deny notification and precise-location permissions, then restore them; verify denied starts leave no active service or recording notification.
- Record distinct GPS positions while awake and while the display is asleep. Verify the locked-screen fix has a timestamp before wake and is persisted in the trip.
- Use the actual System UI notification Stop recording action; verify notification and recording clear.
- Disable GPS, verify recording stops and reopening GPS does not automatically restart. Explicitly start again.
- Attempt to dismiss the active notification in the shade. If Android permits the dismissal, require recording to stop; otherwise report that this scenario was not exercised.
- Force-stop the app during recording; verify GPS does not restart, prior route points and a buffered fix recover, and replay does not duplicate fixes.

## Remaining physical Galaxy checks

Run on an installed signed upgrade, with a disposable test trip rather than personal records. Keep an export backup if desired; do not clear app storage.

1. Outdoors, enable precise GPS and notifications. Start Standard mode; lock the phone, walk for 2–3 minutes, unlock. Check that the recorded route includes the locked interval. Repeat in Battery saver mode, allowing enough time and distance for its lower sample frequency.
2. While recording, open notification shade and tap Stop recording. Verify route stops, last points are retained and notification disappears. Try swiping away an ongoing notification if One UI allows it; verify it stops instead of silently tracking. If swipe is blocked, test disabling the Fishing route notification channel; it should stop recording.
3. Deny location or notification permission in Android settings, then attempt a route start. Check the app message and absence of background tracking. Restore both permissions and explicitly restart.
4. Turn GPS off during a walk, then on. Verify stopped state and no automatic restart; a new recording should create a separate route segment.
5. During a test route, force-stop the app in Android settings, reopen and view the trip. Previously saved and buffered points must remain; it must not start recording on its own.
6. Repeat a screen-off walk with Samsung battery optimization as normally configured. Record any failures with device model, Android/One UI version, battery setting and time of failure. Emulator coverage cannot certify real GPS quality, battery behavior, or Samsung system UI.
