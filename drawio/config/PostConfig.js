console.info('[PostConfig] Custom configuration loaded');

function loadThemePlugin()
{
    if (typeof Draw === 'undefined' ||
        typeof Draw.loadPlugin !== 'function')
    {
        window.setTimeout(loadThemePlugin, 100);
        return;
    }

    const themeScript = document.createElement('script');
    themeScript.src = 'plugins/theme.js';

    themeScript.onerror = function()
    {
        console.error('[PostConfig] Failed to load theme plugin');
    };

    document.head.appendChild(themeScript);
}

loadThemePlugin();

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
    if (
        event.origin !== window.KW3_FRONTEND_ORIGIN ||
        event.source !== window.parent
    )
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
                '[PostConfig] Descriptor received',
                window.fileApiDescriptor
            );
        }
    }
    catch (error)
    {
        console.error('[PostConfig] Invalid message', error);
    }
});