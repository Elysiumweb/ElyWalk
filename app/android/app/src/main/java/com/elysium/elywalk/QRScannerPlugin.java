package com.elysium.elywalk;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * A1.1 — Scan de codes QR (repli natif).
 *
 * Le WebView Android récents exposent `BarcodeDetector` (chemin web). Pour
 * les appareils sans support, ce plugin utilise ML Kit Barcode Scanning
 * (`com.google.mlkit:barcode-scanning`) avec une activité CameraX.
 *
 * Le plugin est **déclaré** au JS via `registerPlugin('QRScanner')`
 * (voir `lib/qrScanner.ts`) ; s'il est absent sur un appareil, le code JS
 * replie sur `BarcodeDetector` ou signale l'indisponibilité.
 */
@CapacitorPlugin(
    name = "QRScanner",
    permissions = {
        @Permission(
            alias = "camera",
            strings = { Manifest.permission.CAMERA }
        )
    }
)
public class QRScannerPlugin extends Plugin {

    @Override
    public void load() {
        // La détection se fait dans QRScannerActivity (CameraX + ML Kit).
        // Le plugin se contente de lancer l'activité et de relayer le résultat.
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        // ML Kit est embarqué dans l'APK ; la camera est la seule exigence.
        ret.put("supported", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void startScan(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33
            && getPermissionState("camera") != PermissionState.GRANTED) {
            requestNeededPermissions(call, "onScanPerms");
            return;
        }
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestNeededPermissions(call, "onScanPerms");
            return;
        }
        Intent intent = new Intent(getContext(), QRScannerActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    @PermissionCallback
    private void onScanPerms(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Permission caméra refusée");
            return;
        }
        Intent intent = new Intent(getContext(), QRScannerActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    @PluginMethod
    public void stopScan(PluginCall call) {
        // L'activité se termine elle-même après un résultat (ou abandon).
        call.resolve();
    }

    /** Résultat détecté par l'activité : relais vers le JS. */
    public void emitCode(String value) {
        JSObject data = new JSObject();
        data.put("value", value);
        notifyListeners("code-detected", data);
    }
}
