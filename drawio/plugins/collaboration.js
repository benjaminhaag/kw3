console.info('[Collaboration] Script executed');

Draw.loadPlugin(function(ui)
{
    console.info('[Collaboration] Plugin loaded');

    const collaborationEnabled = window['RT_COLLABORATION_ENABLED'];
    const originalCreateSocket = collaborationEnabled ? P2PCollab.createSocket : null;

    let currentUser = null;

    if (collaborationEnabled) P2PCollab.createSocket = function(url)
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

            authenticateSocket(accessToken);
        });

        socket.addEventListener('message', function(event) {
            const message = JSON.parse(event.data);
            if (message.action === 'authenticated') {
                currentUser = message.msg;
                console.info('[Auth] User authenticated', currentUser);
            }
        });

        async function authenticateSocket(accessToken) {
            try {
                const file = ui.getCurrentFile();
                if (!file || socket.readyState !== WebSocket.OPEN) return;
                const response = await fileApiFetch('/files/' + file.getId() + '/restore-epoch', {
                    signal: AbortSignal.timeout(3000)
                });
                const removed = response.status === 404;
                if (!response.ok && !removed) throw new Error('Cannot check the current document generation');
                if (removed || (await response.json()).epoch !== (file.getDescriptor().restoreEpoch || 'none')) {
                    file.kw3Invalidate(removed);
                    socket.close();
                } else if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ action: 'authenticate', msg: { accessToken } }));
                }
            } catch {
                socket.close();
            }
        }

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

            authenticateSocket(accessToken);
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
            const epoch = this.getDescriptor().restoreEpoch;
            return !epoch || epoch === 'none' ? this.getId() : this.getId() + ':' + epoch;
        };

        // Enable native synchronization
        file.isSyncSupported = function()
        {
            return Boolean(collaborationEnabled);
        };

        file.isRealtimeSupported = function()
        {
            return Boolean(collaborationEnabled);
        };

        file.setDescriptor(window.fileApiDescriptor);

        window.configureFileProvider(file);
        window.kw3ActiveFile = file;

        console.info('[Collaboration] File provider configured', {
            id: file.getId(),
            revision: file.getCurrentRevisionId(),
            descriptor: file.getDescriptor()
        });
        if (collaborationEnabled)
        {
            DrawioFile.SYNC = 'auto';
            file.startSync();
        }

        // Install native file change listeners
        file.installListeners();

        initialized = true;

        console.info('[Collaboration] Native FileSync initialized', {
            documentId: documentId,
        });
    }

    initCollaboration();
});
