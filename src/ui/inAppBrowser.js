// Apps such as Threads (its user agent says "Barcelona") open links in their own web view, which often drops downloads.
const IN_APP = /; wv\)|Barcelona|Instagram|FBA[NV]|FB_IAB|BytedanceWebview|musical_ly|\bLine\//;

export const isInAppBrowser = (userAgent = navigator.userAgent) => IN_APP.test(userAgent);

/** Android link that leaves the web view for Chrome. iOS has no dependable equivalent. */
export const chromeIntentUrl = ({ host, pathname, search }) =>
  `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
