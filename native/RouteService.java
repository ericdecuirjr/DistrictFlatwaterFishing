package com.districtflatwater.fishing;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.database.Cursor;
import android.database.sqlite.*;
import android.location.*;
import android.os.*;
import android.net.Uri;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** User-started, single-trip recording. No automatic reboot or process restart. */
public final class RouteService extends Service implements LocationListener {
    static final String CHANNEL = "fishing_route";
    private static final int NOTICE = 1731;
    private static final String STOP = "com.districtflatwater.fishing.STOP_ROUTE";
    private static final String DISMISS = "com.districtflatwater.fishing.DISMISS_ROUTE";
    // Lifecycle and control transitions are serialized on the main looper.
    static volatile String active = "";
    static volatile String problem = "";
    static volatile boolean saver;
    private static RouteService running;
    private LocationManager gps;
    private Buffer buffer;
    private String trip, segment;
    private long since;
    private final Handler controls = new Handler(Looper.getMainLooper());
    private final Runnable checkNotice = new Runnable() {
        @Override public void run() {
            if (running != RouteService.this) return;
            try {
                NotificationManager nm = getSystemService(NotificationManager.class);
                boolean visible = false;
                for (android.service.notification.StatusBarNotification entry : nm.getActiveNotifications())
                    if (entry.getId() == NOTICE) visible = true;
                if (!notificationsAllowed(RouteService.this) || !visible) {
                    problem = "Route notification removed or disabled. Recording stopped.";
                    stopRecording(RouteService.this);
                    return;
                }
            } catch (RuntimeException ex) {
                problem = "Route notification unavailable. Recording stopped.";
                stopRecording(RouteService.this);
                return;
            }
            controls.postDelayed(this, 5000);
        }
    };

    // Check before requesting a foreground service, then again before collecting GPS.
    static boolean notificationsAllowed(Context context) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (!nm.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = nm.getNotificationChannel(CHANNEL);
            if (channel == null) {
                nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Fishing route",NotificationManager.IMPORTANCE_LOW));
                channel = nm.getNotificationChannel(CHANNEL);
            }
            return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        return true;
    }

    static boolean gpsAllowed(Context context) {
        LocationManager manager = context.getSystemService(LocationManager.class);
        return context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED &&
                manager != null && manager.isProviderEnabled(LocationManager.GPS_PROVIDER);
    }

    static final class Buffer extends SQLiteOpenHelper {
        Buffer(Context context) {
            super(context, new java.io.File(context.getNoBackupFilesDir(),"route-buffer.db").getPath(), null, 1);
        }
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE fixes (seq INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT, segment TEXT, stamp INTEGER, lat REAL, lon REAL, accuracy REAL)");
        }
        public void onUpgrade(SQLiteDatabase db,int before,int after) {}
        JSONArray read(String id) throws Exception {
            JSONArray points = new JSONArray();
            try (Cursor c = getReadableDatabase().rawQuery("SELECT seq,segment,stamp,lat,lon,accuracy FROM fixes WHERE trip=? ORDER BY seq LIMIT 1000",new String[]{id})) {
                while(c.moveToNext()) points.put(new JSONObject()
                    .put("seq",c.getLong(0)).put("segment",c.getString(1)).put("at",c.getLong(2))
                    .put("latitude",c.getDouble(3)).put("longitude",c.getDouble(4)).put("accuracy",c.getDouble(5)));
            }
            return points;
        }
    }

    static void stopRecording(Context context) {
        active = "";
        if (running != null) running.shutdown();
        context.stopService(new Intent(context,RouteService.class));
    }

    private void shutdown() {
        controls.removeCallbacks(checkNotice);
        if (gps != null) {
            try { gps.removeUpdates(this); } catch (RuntimeException ignored) {}
            gps = null;
        }
        if (buffer != null) { buffer.close(); buffer = null; }
        if (running == this) running = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null) {
            stopRecording(this);
            return START_NOT_STICKY;
        }
        if (STOP.equals(intent.getAction()) || DISMISS.equals(intent.getAction())) {
            // A delayed action from an old notification must never stop a new session.
            if (running == this && segment != null && segment.equals(intent.getStringExtra("session"))) {
                if (DISMISS.equals(intent.getAction())) problem = "Route notification dismissed. Recording stopped.";
                stopRecording(this);
            } else if (running == null && active.isEmpty()) stopSelf(startId);
            return START_NOT_STICKY;
        }
        trip = intent.getStringExtra("trip");
        if (active.isEmpty() || !active.equals(trip)) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (running == this) return START_NOT_STICKY;
        running = this;
        segment = UUID.randomUUID().toString();
        try {
            // Create the channel even if settings changed during the launch; enter foreground
            // before stopping on a late permission/channel change.
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 26)
                nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Fishing route",NotificationManager.IMPORTANCE_LOW));
            int pendingFlags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent open = PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP),pendingFlags);
            Uri sessionUri = Uri.parse("districtflatwater://route/"+segment);
            PendingIntent stop = PendingIntent.getService(this,1,new Intent(this,RouteService.class).setAction(STOP)
                .setData(sessionUri).putExtra("session",segment),pendingFlags);
            PendingIntent dismiss = PendingIntent.getService(this,2,new Intent(this,RouteService.class).setAction(DISMISS)
                .setData(sessionUri).putExtra("session",segment),pendingFlags);
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ?
                new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
            if (Build.VERSION.SDK_INT >= 31)
                builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
            Notification note = builder.setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Fishing route recording")
                .setContentText(saver ? "Battery saver · GPS active" : "Standard · GPS active")
                .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open).setDeleteIntent(dismiss)
                .addAction(android.R.drawable.ic_media_pause,"Stop recording",stop).build();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE,note,ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTICE,note);
            gps = getSystemService(LocationManager.class);
            if (!notificationsAllowed(this) || !gpsAllowed(this)) throw new SecurityException();
            buffer = new Buffer(this);
            since = SystemClock.elapsedRealtimeNanos();
            gps.requestLocationUpdates(LocationManager.GPS_PROVIDER,saver?30000L:5000L,saver?15f:5f,this,Looper.getMainLooper());
            controls.postDelayed(checkNotice, 5000);
        } catch (RuntimeException ex) {
            problem = "Recording stopped. Check precise GPS and route notifications.";
            stopRecording(this);
        }
        return START_NOT_STICKY;
    }

    @Override public void onLocationChanged(Location fix) {
        if (running!=this || !active.equals(trip) || fix.getElapsedRealtimeNanos()<since ||
            !fix.hasAccuracy() || fix.getAccuracy()>35 || fix.getAccuracy()<0) return;
        try {
            buffer.getWritableDatabase().execSQL("INSERT INTO fixes(trip,segment,stamp,lat,lon,accuracy) VALUES(?,?,?,?,?,?)",
                new Object[]{trip,segment,fix.getTime(),fix.getLatitude(),fix.getLongitude(),fix.getAccuracy()});
        } catch (RuntimeException ex) {
            problem = "Recording stopped. Check device storage.";
            stopRecording(this);
        }
    }
    @Override public void onProviderDisabled(String provider) {
        if (running==this) { problem="GPS turned off. Start recording again when ready."; stopRecording(this); }
    }
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onStatusChanged(String provider,int status,Bundle extras) {}
    @Override public void onDestroy() {
        if (running==this) { active=""; shutdown(); }
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
