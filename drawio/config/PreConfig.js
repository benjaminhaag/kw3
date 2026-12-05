// Original draw.io configuration
window.DRAWIO_PUBLIC_BUILD = true;
window.EXPORT_URL = null;
window.DRAWIO_BASE_URL = null;
window.DRAWIO_VIEWER_URL = null;
window.DRAWIO_LIGHTBOX_URL = null;
window.DRAW_MATH_URL = 'math4/es5';
window.DRAWIO_CONFIG = {
    defaultPageVisible: false,
};

urlParams['sync'] = 'manual';
urlParams['pages'] = '0';

// Realtime collaboration
window.RT_COLLABORATION_ENABLED = true;
window.RT_WEBSOCKET_URL = 'ws://localhost:3000/rt';

// Realtime performance
window.RT_CURSOR_SEND_INTERVAL = 33;
window.RT_CURSOR_TRANSITION_DURATION = 50;
window.RT_CURSOR_TRANSITION_TIMING = 'linear';
window.RT_SELECTION_SEND_INTERVAL = 300;

window.FILE_API_URL = 'http://localhost:3001';

window.KW3_FRONTEND_ORIGIN = 'http://localhost:5173';
window.KW3_ACCESS_TOKEN = null;

urlParams['no-p2p'] = '1';

window.addEventListener('message', function(event) {
    if (
        event.origin !== window.KW3_FRONTEND_ORIGIN ||
        event.source !== window.parent
    ) {
        return;
    }

    try {
        const message = JSON.parse(event.data);

        if (message.action === 'updateAccessToken') {
            event.stopImmediatePropagation();
        }

        if (
            (message.action === 'load' ||
             message.action === 'updateAccessToken') &&
            typeof message.accessToken === 'string' &&
            message.accessToken.length > 0
        ) {
            window.KW3_ACCESS_TOKEN = message.accessToken;

            if (message.action === 'updateAccessToken') {
                window.dispatchEvent(new Event('kw3:tokenRefreshed'));
            }

            console.info('[Auth] Access token received');
        }
    } catch (error) {
        console.error('[Auth] Invalid message', error);
    }
}, true);

console.info('[PreConfig] Custom configuration loaded');