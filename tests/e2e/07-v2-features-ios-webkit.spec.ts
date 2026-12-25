import { registerV2Suite } from './v2-suite';

// Matches `/ios-webkit/` in playwright.config.ts so ALL v2 features also run on the `webkit-ios` project!
registerV2Suite({ engineTag: 'webkit', isWebKit: true });
