package org.wattframe.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;

@CapacitorPlugin(name = "WattFrameFit")
public class WattFrameFitPlugin extends Plugin {
    private static final String MIME = "application/octet-stream";

    private File exportFile(PluginCall call) throws IOException {
        String folder = call.getString("folder", "");
        String name = call.getString("filename", "");
        if (!folder.matches("[0-9a-f-]{36}") || !name.matches("WattFrame-[0-9]{8}-[0-9]{6}(-[0-9]+)?\\.fit")) {
            throw new IOException("Invalid export path");
        }
        File file = new File(new File(getContext().getCacheDir(), "fit-exports/" + folder), name);
        if (!file.isFile()) throw new IOException("Export is missing");
        return file;
    }

    @PluginMethod
    public void open(PluginCall call) {
        getActivity().runOnUiThread(() -> openDestination(call));
    }

    private void openDestination(PluginCall call) {
        try {
            File file = exportFile(call);
            if ("save".equals(call.getString("destination"))) {
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(MIME)
                    .putExtra(Intent.EXTRA_TITLE, file.getName());
                startActivityForResult(call, save, "saveResult");
            } else {
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND).setType(MIME)
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(file.getName(), uri));
                startActivityForResult(call, Intent.createChooser(send, "Share FIT file"), "shareResult");
            }
        } catch (Exception e) {
            call.reject("Cannot open the file destination", e);
        }
    }

    /** Android does not say whether a file was shared, so closing its share sheet counts as done. */
    @ActivityCallback
    private void shareResult(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve(new JSObject().put("done", true));
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("done", false)); // the rider backed out
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (uri == null) {
            call.reject("No document selected");
            return;
        }
        getBridge().execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("Cannot open document");
                Files.copy(exportFile(call).toPath(), out);
            } catch (Exception e) {
                call.reject("Cannot write document", e);
                return;
            }
            call.resolve(new JSObject().put("done", true));
        });
    }
}
