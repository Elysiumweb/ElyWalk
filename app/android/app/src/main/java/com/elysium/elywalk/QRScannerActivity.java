package com.elysium.elywalk;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleOwner;

import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.common.InputImage;

import java.util.concurrent.Executors;

/**
 * A1.1 — Activité de scan native (repli ML Kit).
 *
 * CameraX affiche le flux de la caméra et fournit des images à analyser via
 * `ImageAnalysis` ; ML Kit Barcode Scanning détecte les codes QR. Dès qu'un
 * code est trouvé, l'activité relaie le résultat vers `QRScannerPlugin`
 * (`emitCode`) et se termine, pour que le JS puisse arrêter le scan et
 * traiter la valeur comme un deep-link.
 */
public class QRScannerActivity extends AppCompatActivity implements LifecycleOwner {

    private static final int CAMERA_REQUEST = 2011;

    private ProcessCameraProvider cameraProvider;
    private BarcodeScanner scanner;
    private boolean analyzing = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Interface minimale : flux CameraX + cadre + état.
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);
        setContentView(root);

        TextView status = new TextView(this);
        status.setText(R.string.qr_scan_pointing);
        status.setTextColor(0xFFD8CA82);
        FrameLayout.LayoutParams slp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        );
        slp.gravity = Gravity.CENTER;
        root.addView(status);

        // Cadre de visée : carré centré, 70 % de la largeur.
        View frame = new View(this);
        frame.setBackgroundColor(0x00D8CA82);
        int size = (int) (getResources().getDisplayMetrics().widthPixels * 0.7);
        FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(size, size);
        flp.gravity = Gravity.CENTER;
        root.addView(frame, flp);

        // BarcodeScanner : format QR uniquement (plus léger).
        BarcodeScannerOptions options = new BarcodeScannerOptions.Builder()
            .setBarcodeFormats(BarcodeScannerOptions.BARCODE_FORMAT_QR_CODE)
            .build();
        scanner = BarcodeScanning.getClient(options);

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, CAMERA_REQUEST);
        } else {
            startCamera();
        }
    }

    private void startCamera() {
        FrameLayout root = (FrameLayout) getWindow().getDecorView();

        androidx.camera.view.PreviewView previewView = new androidx.camera.view.PreviewView(this);
        root.addView(previewView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        cameraProvider = ProcessCameraProvider.getInstance(this).get();
        cameraProvider.unbindAll();

        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        // Analyse : un seul résultat par frame (la plus récente), sans retenir
        // les images en mémoire.
        ImageAnalysis analysis = new ImageAnalysis.Builder()
            .setTargetResolution(android.util.Size.parseSize("1080x1080", android.util.Size.SIZE_IN_DPI))
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build();
        analysis.setAnalyzer(Executors.newSingleThreadExecutor(), this::analyze);

        cameraProvider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
    }

    private void analyze(@NonNull ImageAnalysis.Image image) {
        if (analyzing || isFinishing() || isDestroyed()) {
            image.close();
            return;
        }
        analyzing = true;
        try {
            InputImage input = InputImage.fromMediaImage(image.getImage(), image.getImageInfo().getRotationDegrees());
            scanner.process(input)
                .addOnSuccessListener(barcodes -> {
                    for (com.google.mlkit.vision.barcode.common.Barcode barcode : barcodes) {
                        String value = barcode.getRawValue();
                        if (value != null && !value.isEmpty()) {
                            QRScannerPlugin plugin = getPlugin(QRScannerPlugin.class);
                            if (plugin != null) {
                                plugin.emitCode(value);
                            }
                            finish();
                            return;
                        }
                    }
                    analyzing = false;
                })
                .addOnFailureListener(e -> {
                    analyzing = false;
                })
                .addOnCompleteListener(task -> image.close());
        } catch (Exception e) {
            analyzing = false;
            image.close();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_REQUEST
            && grantResults.length > 0
            && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startCamera();
        } else {
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (scanner != null) {
            scanner.close();
        }
        if (cameraProvider != null) {
            cameraProvider.unbindAll();
        }
    }
}
