package com.districtflatwater.fishing;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import androidx.lifecycle.Lifecycle;

@CapacitorPlugin(name="FishingRoute", permissions={
    @Permission(alias="gps",strings={Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION}),
    @Permission(alias="notice",strings={Manifest.permission.POST_NOTIFICATIONS})
})
public class RoutePlugin extends Plugin {
    private boolean granted(String permission) {
        return getContext().checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED;
    }
    @PluginMethod public void begin(PluginCall call) {
        if (Build.VERSION.SDK_INT>=33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notice",call,"afterNotice");
        } else afterNotice(call);
    }
    @PermissionCallback private void afterNotice(PluginCall call) {
        if (Build.VERSION.SDK_INT>=33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            call.reject("Allow route notifications so you can stop recording outside the app.");
        } else if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestPermissionForAlias("gps",call,"afterGps");
        } else afterGps(call);
    }
    @PermissionCallback private void afterGps(PluginCall call) {
        String id=call.getString("trip","");
        if (id.isEmpty() || !granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            call.reject("Allow precise location while using the app to record a route.");
            return;
        }
        getActivity().runOnUiThread(()->{
            if (!RouteService.active.isEmpty()) {call.reject("A route is already recording.");return;}
            if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {call.reject("Open the app to start recording.");return;}
            try {
                if (!RouteService.notificationsAllowed(getContext())) {call.reject("Enable Fishing route notifications in Android settings before recording.");return;}
                if (!RouteService.gpsAllowed(getContext())) {call.reject("Turn on precise GPS before recording.");return;}
            } catch (RuntimeException ex) {call.reject("Check GPS and notification settings before recording.");return;}
            RouteService.active=id;
            RouteService.problem="";
            RouteService.saver=Boolean.TRUE.equals(call.getBoolean("saver"));
            Intent start=new Intent(getContext(),RouteService.class).putExtra("trip",id);
            try {
                if (Build.VERSION.SDK_INT>=26) getContext().startForegroundService(start);
                else getContext().startService(start);
                call.resolve();
            } catch (RuntimeException ex) {
                RouteService.active="";
                call.reject("Open the app and enable precise location before recording.");
            }
        });
    }
    @PluginMethod public void finish(PluginCall call) {
        getActivity().runOnUiThread(()->{
            if (RouteService.active.equals(call.getString("trip",""))) RouteService.stopRecording(getContext());
            call.resolve();
        });
    }
    @PluginMethod public void readFixes(PluginCall call) {
        try (RouteService.Buffer db=new RouteService.Buffer(getContext())) {
            JSObject out=new JSObject();
            out.put("active",RouteService.active);
            out.put("problem",RouteService.problem);
            out.put("saver",RouteService.saver);
            out.put("points",db.read(call.getString("trip","")));
            call.resolve(out);
        } catch(Exception e){call.reject("Cannot read route storage.");}
    }
    @PluginMethod public void acknowledge(PluginCall call) {
        try (RouteService.Buffer db=new RouteService.Buffer(getContext())) {
            long upto=Long.parseLong(call.getString("upto","0"));
            db.getWritableDatabase().delete("fixes","trip=? AND seq<=?",new String[]{call.getString("trip",""),Long.toString(upto)});
            call.resolve();
        } catch(Exception e){call.reject("Route data could not be cleared.");}
    }
}
