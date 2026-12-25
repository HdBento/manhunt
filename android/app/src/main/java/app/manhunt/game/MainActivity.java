package app.manhunt.game;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Keep;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.WebViewListener;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Activité principale Manhunt.
 *
 * <p>Capacitor 9 gère déjà les demandes de permission WebView (getUserMedia, géolocalisation)
 * dans {@link BridgeWebChromeClient}. On installe ici une sous-classe « durcie » qui :
 * <ul>
 *   <li>demande explicitement les permissions d'exécution CAMERA, RECORD_AUDIO et
 *       ACCESS_FINE/COARSE_LOCATION avant d'accorder la demande à la WebView ;</li>
 *   <li>n'accorde ces capteurs qu'aux origines de confiance : l'origine locale de l'app
 *       (https://localhost) ou l'hôte de la page actuellement chargée (cas d'une WebView
 *       naviguant vers un serveur de jeu distant), ce qui bloque les iframes tierces ;</li>
 *   <li>accepte la localisation approximative seule (Android 12+ : « approximative »).</li>
 * </ul>
 * Les plugins @capacitor/geolocation et @capacitor/camera continuent d'utiliser le mécanisme
 * natif de Capacitor (alias de permissions) : les permissions doivent être déclarées dans
 * AndroidManifest.xml, ce qui est le cas.
 */
public class MainActivity extends BridgeActivity {

    /** Durée minimale du splash natif (courte pour un relais fluide vers StartupSplash React). */
    private static final long SPLASH_MIN_DURATION_MS = 220L;

    /** Durée maximale du splash natif si la WebView ne signale pas son premier rendu. */
    private static final long SPLASH_MAX_DURATION_MS = 1400L;

    private final AtomicBoolean pagePainted = new AtomicBoolean(false);
    private final AtomicBoolean splashReleased = new AtomicBoolean(false);
    private long splashMinEnd;

    private ActivityResultLauncher<String[]> webCapturePermissionLauncher;
    private ActivityResultLauncher<String[]> webGeoPermissionLauncher;

    private PermissionRequest pendingCaptureRequest;
    private String[] pendingCaptureResources;

    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;

    /**
     * Retire le splash natif quand la WebView a peint sa première frame ET que la durée
     * minimale est écoulée (ou immédiatement au-delà de la durée max). L'invalidation force
     * une nouvelle passe de dessin pour que la condition de maintien soit ré-évaluée.
     */
    private void releaseSplash(boolean force) {
        if (splashReleased.get()) {
            return;
        }
        if (force) {
            pagePainted.set(true);
        }
        if (!pagePainted.get() || SystemClock.uptimeMillis() < splashMinEnd) {
            return;
        }
        if (splashReleased.compareAndSet(false, true)) {
            View decor = getWindow() != null ? getWindow().getDecorView() : null;
            if (decor != null) {
                decor.invalidate();
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Splash natif (Android 12+ et compatibilité < 12 via core-splashscreen).
        // installSplashScreen() doit impérativement être appelé AVANT super.onCreate().
        // Le plugin @capacitor/splash-screen est neutralisé (launchShowDuration: 0) : son
        // installSplashScreen() tardif + son OnPreDrawListener retiré hors thread UI pouvaient
        // figer définitivement le rendu de la WebView (splash étiré bloqué au démarrage).
        final SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashMinEnd = SystemClock.uptimeMillis() + SPLASH_MIN_DURATION_MS;
        final long splashMaxEnd = SystemClock.uptimeMillis() + SPLASH_MAX_DURATION_MS;
        splashScreen.setKeepOnScreenCondition(
            () -> !splashReleased.get() && SystemClock.uptimeMillis() < splashMaxEnd
        );

        final Handler mainHandler = new Handler(Looper.getMainLooper());
        // À la fin de la durée minimale : retire le splash si la page a déjà peint.
        mainHandler.postDelayed(() -> releaseSplash(false), SPLASH_MIN_DURATION_MS);
        // Filet de sécurité : si la WebView ne peint jamais, on libère le splash au délai max.
        mainHandler.postDelayed(() -> releaseSplash(true), SPLASH_MAX_DURATION_MS);

        // Dès que la page embarquée est prête à peindre, on retire le splash (après le minimum).
        bridgeBuilder.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    pagePainted.set(true);
                    releaseSplash(false);
                }
            }
        );

        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        webCapturePermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onWebCapturePermissionResult
        );
        webGeoPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onWebGeoPermissionResult
        );

        Bridge bridge = getBridge();
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setWebChromeClient(new ManhuntChromeClient(bridge));
            bridge.getWebView().addJavascriptInterface(new ManhuntChromeBridge(), "ManhuntChrome");
        }
    }

    /**
     * Synchronise le fond du decorView et la teinte des barres système (Android 15 edge-to-edge)
     * lors du changement de thème Clair / Sombre / Nuit.
     */
    @Keep
    private final class ManhuntChromeBridge {

        @Keep
        @JavascriptInterface
        public void setChromeColor(final String hex, final boolean lightBars) {
            if (hex == null || !hex.matches("^#[0-9a-fA-F]{6}$")) {
                return;
            }
            final int parsed;
            try {
                parsed = Color.parseColor(hex);
            } catch (IllegalArgumentException ignored) {
                return;
            }
            runOnUiThread(() -> {
                Window window = getWindow();
                if (window == null) {
                    return;
                }
                View decor = window.getDecorView();
                if (decor != null) {
                    decor.setBackgroundColor(parsed);
                    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(lightBars);
                        controller.setAppearanceLightNavigationBars(lightBars);
                    }
                }
            });
        }
    }

    /** Toutes les permissions demandées doivent être accordées. */
    private void onWebCapturePermissionResult(Map<String, Boolean> result) {
        PermissionRequest request = pendingCaptureRequest;
        String[] resources = pendingCaptureResources;
        pendingCaptureRequest = null;
        pendingCaptureResources = null;
        if (request == null) {
            return;
        }
        boolean granted = !result.isEmpty();
        for (Boolean value : result.values()) {
            if (value == null || !value) {
                granted = false;
                break;
            }
        }
        if (granted) {
            request.grant(resources);
        } else {
            request.deny();
        }
    }

    /** Localisation précise OU approximative suffit (comportement Android 12+). */
    private void onWebGeoPermissionResult(Map<String, Boolean> result) {
        GeolocationPermissions.Callback callback = pendingGeoCallback;
        String origin = pendingGeoOrigin;
        pendingGeoCallback = null;
        pendingGeoOrigin = null;
        if (callback == null) {
            return;
        }
        boolean granted = Boolean.TRUE.equals(result.get(Manifest.permission.ACCESS_FINE_LOCATION)) ||
            Boolean.TRUE.equals(result.get(Manifest.permission.ACCESS_COARSE_LOCATION));
        callback.invoke(origin, granted, false);
    }

    private boolean hasPermission(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Origines autorisées à demander caméra / micro / position :
     * localhost (contenu embarqué) ou l'hôte de la page courante de la WebView.
     */
    private boolean isTrustedOrigin(Uri origin) {
        if (origin == null || origin.getHost() == null) {
            return false;
        }
        String host = origin.getHost();
        if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) {
            return true;
        }
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        String currentUrl = webView != null ? webView.getUrl() : null;
        if (currentUrl == null) {
            return false;
        }
        String currentHost = Uri.parse(currentUrl).getHost();
        return currentHost != null && currentHost.equalsIgnoreCase(host);
    }

    private class ManhuntChromeClient extends BridgeWebChromeClient {

        ManhuntChromeClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(() -> {
                if (request == null) {
                    return;
                }
                if (!isTrustedOrigin(request.getOrigin())) {
                    request.deny();
                    return;
                }

                String[] resources = request.getResources();
                List<String> needed = new ArrayList<>();
                boolean needsCapture = false;
                for (String resource : resources) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                        needsCapture = true;
                        if (!needed.contains(Manifest.permission.CAMERA)) {
                            needed.add(Manifest.permission.CAMERA);
                        }
                    } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                        needsCapture = true;
                        if (!needed.contains(Manifest.permission.RECORD_AUDIO)) {
                            needed.add(Manifest.permission.RECORD_AUDIO);
                        }
                    }
                }

                // Ressources non sensibles (ex. lecture protégée) : accord direct.
                if (!needsCapture) {
                    request.grant(resources);
                    return;
                }

                List<String> missing = new ArrayList<>();
                for (String permission : needed) {
                    if (!hasPermission(permission)) {
                        missing.add(permission);
                    }
                }
                if (missing.isEmpty()) {
                    request.grant(resources);
                    return;
                }

                // Une seule demande en attente à la fois : la précédente est refusée proprement.
                if (pendingCaptureRequest != null) {
                    pendingCaptureRequest.deny();
                }
                pendingCaptureRequest = request;
                pendingCaptureResources = resources;
                webCapturePermissionLauncher.launch(missing.toArray(new String[0]));
            });
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (callback == null) {
                return;
            }
            if (!isTrustedOrigin(Uri.parse(origin))) {
                callback.invoke(origin, false, false);
                return;
            }
            if (
                hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
                hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
            ) {
                callback.invoke(origin, true, false);
                return;
            }
            if (pendingGeoCallback != null) {
                pendingGeoCallback.invoke(pendingGeoOrigin, false, false);
            }
            pendingGeoCallback = callback;
            pendingGeoOrigin = origin;
            webGeoPermissionLauncher.launch(
                new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }
            );
        }
    }
}
