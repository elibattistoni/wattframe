package org.wattframe.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.wattframe.engine.android.WattFrameAlertsPlugin;
import org.wattframe.engine.android.WattFrameDevicesPlugin;
import org.wattframe.engine.android.WattFrameEnginePlugin;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins are registered before the bridge starts.
        registerPlugin(WattFrameEnginePlugin.class);
        registerPlugin(WattFrameFitPlugin.class);
        registerPlugin(WattFrameAlertsPlugin.class);
        registerPlugin(WattFrameDevicesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
