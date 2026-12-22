package com.districtflatwater.fishing;

import android.content.ComponentCallbacks;
import android.content.res.Configuration;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Appearance")
public class AppearancePlugin extends Plugin implements ComponentCallbacks {
    @Override public void load() {
        getContext().getApplicationContext().registerComponentCallbacks(this);
    }
    private JSObject theme(Configuration config) {
        JSObject result = new JSObject();
        result.put("dark", (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        return result;
    }
    @PluginMethod public void current(PluginCall call) {
        call.resolve(theme(getContext().getApplicationContext().getResources().getConfiguration()));
    }
    @Override public void onConfigurationChanged(Configuration config) {
        notifyListeners("change", theme(config));
    }
    @Override public void onLowMemory() {}
    @Override protected void handleOnDestroy() {
        getContext().getApplicationContext().unregisterComponentCallbacks(this);
    }
}
