import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Configuration Capacitor de Manhunt.
 *
 * - L'application web est embarquée dans le binaire (webDir: dist) et servie depuis
 *   https://localhost (contexte sécurisé => getUserMedia, géolocalisation, service worker).
 * - Le serveur de jeu (API + Socket.IO) est configuré par l'utilisateur au premier lancement
 *   (champ « Serveur »). cleartext + allowMixedContent autorisent un serveur LAN en HTTP
 *   depuis la page https://localhost ; en production, privilégier HTTPS/WSS.
 */
const config: CapacitorConfig = {
  appId: 'app.manhunt.game',
  appName: 'Manhunt',
  webDir: 'dist',
  backgroundColor: '#090b0f',
  server: {
    androidScheme: 'https',
    // Autorise la configuration réseau cleartext (serveur LAN http://192.168.x.x:3000).
    cleartext: true,
  },
  android: {
    backgroundColor: '#090b0f',
    // La page est servie en https://localhost : sans cela, les requêtes XHR/WS vers un
    // serveur LAN en http:// seraient bloquées comme contenu mixte.
    allowMixedContent: true,
  },
  ios: {
    backgroundColor: '#090b0f',
    // Le contenu gère lui-même les zones sûres (encoches / barre d'accueil).
    contentInset: 'never',
  },
  plugins: {
    SplashScreen: {
      // Splash de lancement géré nativement : MainActivity (SplashScreen API Android 12+ via
      // core-splashscreen, retiré après le premier rendu de la WebView et 500 ms minimum) et
      // LaunchScreen.storyboard sur iOS. On neutralise le splash de lancement du plugin : sur
      // Android, son installSplashScreen() tardif + le retrait hors thread UI de son
      // OnPreDrawListener pouvaient bloquer définitivement le rendu de la WebView (splash figé/étiré).
      launchShowDuration: 0,
      launchAutoHide: true,
      backgroundColor: '#090b0f',
      showSpinner: false,
    },
    StatusBar: {
      // « DARK » = texte/icônes clairs sur fond sombre.
      style: 'DARK',
      backgroundColor: '#090b0f',
      overlaysWebView: false,
    },
  },
};

export default config;
