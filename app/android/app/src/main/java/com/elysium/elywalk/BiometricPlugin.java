package com.elysium.elywalk;

import android.Manifest;
import android.app.KeyguardManager;
import android.content.Context;
import android.hardware.biometrics.BiometricManager;
import android.os.Build;

import androidx.annotation.RequiresApi;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.util.concurrent.Executor;

/**
 * A1.6 — Verrouillage biometrique (empreinte / visage).
 *
 * Utilise BiometricPrompt (AndroidX) pour verifier l'identite de l'utilisateur
 * a l'ouverture de l'application. Le PIN est geré cote JS (stockage haché) ;
 * le biometrique est une alternative ou un repli.
 *
 * Le plugin expose :
 *  - `isAvailable()` : le biometrique est-il utilisable sur l'appareil ?
 *  - `authenticate()` : demande l'empreinte/visage ; resolve `true`/`false`.
 */
@CapacitorPlugin(
    name = "Biometric",
    permissions = {
        @Permission(
            alias = "biometric",
            strings = { Manifest.permission.USE_BIOMETRIC }
        )
    }
)
public class BiometricPlugin extends Plugin {

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", isBiometricAvailable());
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        if (!isBiometricAvailable()) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("reason", "unavailable");
            call.resolve(ret);
            return;
        }

        Executor executor = ContextCompat.getMainExecutor(getContext());
        BiometricPrompt biometricPrompt = new BiometricPrompt(getActivity(), executor,
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    JSObject ret = new JSObject();
                    ret.put("success", true);
                    call.resolve(ret);
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("reason", String.valueOf(errorCode));
                    call.resolve(ret);
                }

                @Override
                public void onAuthenticationFailed() {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("reason", "failed");
                    call.resolve(ret);
                }
            });

        BiometricPrompt.PromptDialog dialog = new BiometricPrompt.PromptDialog.Builder(getContext())
            .setTitle(getContext().getString(R.string.biometric_prompt_title))
            .setSubtitle(getContext().getString(R.string.biometric_prompt_subtitle))
            .setNegativeButtonText(getContext().getString(R.string.biometric_prompt_cancel))
            .build();
        biometricPrompt.authenticate(dialog);
    }

    @RequiresApi(api = Build.VERSION_CODES.R)
    private boolean isBiometricAvailableApi30() {
        BiometricManager bm = BiometricManager.from(getContext());
        return bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            == BiometricManager.BIOMETRIC_SUCCESS;
    }

    /** L'approche effective (gestion des anciennes versions). */
    private boolean isBiometricAvailable() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return isBiometricAvailableApi30();
        }
        // Avant Android 11 : repli sur KeyguardManager (empreinte/visage dispo).
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isKeyguardSecure();
    }
}
