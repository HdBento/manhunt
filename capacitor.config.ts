import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Configuration Capacitor de Manhunt v2.
 *
 * - L'application web est embarquée dans le binaire (webDir: dist) et servie depuis
 *   https://localhost (contexte sécurisé => getUserMedia, géolocalisation, service worker).
 * - Couleur de fond #080b10 partagée entre Splash Android 12+, LaunchScreen iOS et StartupSplash React
 *   pour une transition sans flash ni saut visuel.
 */
const config: CapacitorConfig = {
  appId: 'app.manhunt.game',
  appName: 'Manhunt',
  webDir: 'dist',
  backgroundColor: '#080b10',
  server: {
    androidScheme: 'https',
    // Autorise la configuration réseau cleartext (serveur LAN http://192.168.x.x:3000).
    cleartext: true,
  },
  android: {
    backgroundColor: '#080b10',
    // La page est servie en https://localhost : sans cela, les requêtes XHR/WS vers un
    // serveur LAN en http:// seraient bloquées comme contenu mixte.
    allowMixedContent: true,
  },
  ios: {
    backgroundColor: '#080b10',
    // Le contenu gère lui-même les zones sûres (encoches / barre d'accueil).
    contentInset: 'never',
  },
  plugins: {
    SplashScreen: {
      // Splash natif géré par MainActivity (core-splashscreen 220ms + fade 180ms) et
      // LaunchScreen.storyboard iOS (emblème 144pt centré sur #080b10), relayé par StartupSplash React.
      launchShowDuration: 0,
      launchAutoHide: true,
      backgroundColor: '#080b10',
      showSpinner: false,
    },
    StatusBar: {
      // « DARK » = texte/icônes clairs sur fond sombre (mis à jour dynamiquement par usePrefs).
      style: 'DARK',
      backgroundColor: '#080b10',
      overlaysWebView: false,
    },
  },
};

export default config;
