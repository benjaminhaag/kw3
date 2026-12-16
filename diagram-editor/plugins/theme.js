Draw.loadPlugin(function(ui)
{
    window.addEventListener('message', function(event)
    {
        if (
            event.origin !== window.KW3_FRONTEND_ORIGIN ||
            event.source !== window.parent
        )
        {
            return;
        }

        if (typeof event.data !== 'string')
        {
            return;
        }

        let message;

        try
        {
            message = JSON.parse(event.data);
        }
        catch
        {
            return;
        }

        if (
            message?.action === 'updateTheme' &&
            (message.theme === 'light' || message.theme === 'dark')
        )
        {
            ui.setDarkMode(message.theme === 'dark');
        }
    });

    console.info('[Theme] Plugin loaded');
});
