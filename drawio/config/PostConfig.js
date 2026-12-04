console.info('[PostConfig] Custom configuration loaded');

if (window.RT_COLLABORATION_ENABLED)
{
    function loadCollaborationPlugin()
    {
        if (typeof Draw === 'undefined' ||
            typeof Draw.loadPlugin !== 'function')
        {
            window.setTimeout(loadCollaborationPlugin, 100);
            return;
        }

        console.info('[PostConfig] Draw is ready');

        const providerScript = document.createElement('script');
        providerScript.src = 'plugins/fileProvider.js';

        providerScript.onload = function()
        {
            console.info('[PostConfig] File provider loaded');

            const collaborationScript = document.createElement('script');
            collaborationScript.src = 'plugins/collaboration.js';

            document.head.appendChild(collaborationScript);
        };

        providerScript.onerror = function()
        {
            console.error('[PostConfig] Failed to load file provider');
        };

        document.head.appendChild(providerScript);
    }

    loadCollaborationPlugin();
}

window.addEventListener('message', function(event)
{
    if (event.source !== window.parent)
    {
        return;
    }

    try
    {
        const message = JSON.parse(event.data);

        if (message.action === 'load' && message.fileApiDescriptor)
        {
            window.fileApiDescriptor = message.fileApiDescriptor;

            console.info(
                '[PreConfig] Descriptor received',
                window.fileApiDescriptor
            );
        }
    }
    catch (error)
    {
        console.error('[PreConfig] Invalid message', error);
    }
});