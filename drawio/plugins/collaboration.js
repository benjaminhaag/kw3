console.info('[Collaboration] Script executed');

Draw.loadPlugin(function(ui)
{
    console.info('[Collaboration] Plugin loaded');

    if (!window['RT_COLLABORATION_ENABLED'])
    {
        console.info('[Collaboration] Disabled');
        return;
    }

    const originalCreateSocket = P2PCollab.createSocket;

    let currentUser = null;

    P2PCollab.createSocket = function(url)
    {
        const socket = originalCreateSocket.call(this, url);

        socket.addEventListener('open', function()
        {
            const accessToken = window.KW3_ACCESS_TOKEN;

            if (!accessToken)
            {
                console.warn('[Auth] Missing access token');
                return;
            }

            socket.send(JSON.stringify({
                action: 'authenticate',
                msg: {
                    accessToken: accessToken
                }
            }));
        });

        socket.addEventListener('message', function(event) {
            const message = JSON.parse(event.data);
            if (message.action === 'authenticated') {
                currentUser = message.msg;
                console.info('[Auth] User authenticated', currentUser);
            }
        });

        const handleTokenRefresh = function() {
            const accessToken = window.KW3_ACCESS_TOKEN;

            console.info('[RT] Token refresh received', {
                readyState: socket.readyState
            });

            if (
                socket.readyState !== WebSocket.OPEN ||
                !accessToken
            ) {
                return;
            }

            console.info('[RT] Sending reauthentication');

            socket.send(JSON.stringify({
                action: 'authenticate',
                msg: {
                    accessToken
                }
            }));
        }

        window.addEventListener('kw3:tokenRefreshed',handleTokenRefresh);

        socket.addEventListener('close', function() {
            window.removeEventListener('kw3:tokenRefreshed',handleTokenRefresh);
        });

        return socket;
    };

    let initialized = false;

    function initCollaboration()
    {
        if (initialized)
        {
            return;
        }

        const file = ui.getCurrentFile();

        if (
            !file ||
            !ui.pages ||
            ui.pages.length === 0 ||
            !window.fileApiDescriptor
        )
        {
            window.setTimeout(initCollaboration, 100);
            return;
        }

        const documentId = window.fileApiDescriptor.id;

        if (!documentId)
        {
            console.warn('[Collaboration] Missing userId or documentId');
            return;
        }

        // User identity
        file.getCurrentUser = function()
        {
            return currentUser;
        };

        // Document identity
        file.getChannelId = function()
        {
            return this.getId();
        };

        // Enable native synchronization
        file.isSyncSupported = function()
        {
            return true;
        };

        file.isRealtimeSupported = function()
        {
            return true;
        };

        file.setDescriptor(window.fileApiDescriptor);

        window.configureFileProvider(file);
        window.testFile = file;

        console.info('[Collaboration] File provider configured', {
            id: file.getId(),
            revision: file.getCurrentRevisionId(),
            descriptor: file.getDescriptor()
        });
        DrawioFile.SYNC = 'auto';

        // Start native FileSync
        file.startSync();

        // Install native file change listeners
        file.installListeners();

        initialized = true;

        console.info('[Collaboration] Native FileSync initialized', {
            documentId: documentId,
        });
    }

    initCollaboration();
});