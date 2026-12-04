console.info('[Collaboration] Script executed');

Draw.loadPlugin(function(ui)
{
    console.info('[Collaboration] Plugin loaded');

    if (!window['RT_COLLABORATION_ENABLED'])
    {
        console.info('[Collaboration] Disabled');
        return;
    }

    let initialized = false;

    function initCollaboration()
    {
        if (initialized)
        {
            return;
        }

        const file = ui.getCurrentFile();

        if (file === null || ui.pages === null || ui.pages.length === 0 || window.fileApiDescriptor === null)
        {
            window.setTimeout(initCollaboration, 100);
            return;
        }

        const params = new URLSearchParams(window.location.search);

        const userId = params.get('userId');
        const userName = params.get('userName');
        const documentId = window.fileApiDescriptor.id;

        if (!userId || !documentId)
        {
            console.warn('[Collaboration] Missing userId or documentId');
            return;
        }

        // User identity
        file.getCurrentUser = function()
        {
            return {
                id: userId,
                displayName: userName || userId
            };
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
            userId: userId
        });
    }

    initCollaboration();
});