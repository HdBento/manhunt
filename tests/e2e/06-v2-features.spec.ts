import { registerV2Suite } from './v2-suite';

// Runs on the `chromium` Playwright project (Desktop + Mobile viewports).
registerV2Suite({ engineTag: 'chromium', isWebKit: false });
